import type { CategoryRegistry } from './categories';
import {
  computeCommonAccountRadar,
  type CommonAccountPlannedVariableRow,
  type CommonAccountRadarResult,
  type CommonAccountScheduledItem,
} from './commonAccountRadar';
import { clampSplitPct, roundCents } from './finance';
import {
  computeMonthlyHouseholdContributions,
  evaluateMonthlySavingsPlan,
  resolveEffectiveMonthSavingsPlan,
  type EffectiveSavingsPlanSource,
  type MonthlyHouseholdContributionsResult,
} from './savingsPlan';
import type {
  CommonAccountManualBalance,
  HouseholdExpenseSplitRules,
  HouseholdIncomeConfig,
  HouseholdSettings,
  HabitualSavingsPlan,
  MonthlyBudget,
  MonthlySavingsPlan,
  RecurringExpense,
  Transaction,
} from '../types/nido';

export interface MonthSimulationOverrides {
  /**
   * Importes simulados para recibos pendientes de Cuenta común (clave = recurringId).
   * Solo se aplican a plantillas que estén actualmente pendientes en el mes seleccionado.
   * Si una clave no existe o su valor es null/undefined, se conserva el importe actual.
   */
  recurringAmountsById?: Record<string, number | null | undefined>;
  /**
   * Límites de presupuesto simulados para categorías variables ya configuradas en Cuenta común
   * (clave = categoryId). Distingue explícitamente 0 (límite 0 €) de undefined/null (sin cambio).
   */
  variableBudgetLimitsByCategory?: Record<string, number | null | undefined>;
  /**
   * Ahorro total mensual simulado. `null` o `undefined` mantiene el plan efectivo actual.
   * `0` simula un objetivo de ahorro de 0 €.
   */
  savingsTargetOverride?: number | null;
}

export type ParsedOptionalAmount =
  | { kind: 'empty' }
  | { kind: 'valid'; value: number }
  | { kind: 'invalid' };

/**
 * Parsea un campo numérico opcional en formato es-ES o estándar.
 * Distingue explícitamente vacío (`''`) de `0` (`'0'`, `'0,00'`), respetando 0 como límite válido.
 */
export function parseOptionalNonNegativeAmount(raw: string): ParsedOptionalAmount {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  const normalized = trimmed.replace(/\s+/g, '').replace('€', '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return { kind: 'invalid' };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
    return { kind: 'invalid' };
  }
  return { kind: 'valid', value: roundCents(parsed) };
}

export interface MonthSimulationDelta {
  total: number;
  shareA: number;
  shareB: number;
}

export interface SimulatedPendingRecurringItem {
  recurringId: string;
  concept: string;
  category: string;
  dueDate: string;
  currentAmount: number;
  simulatedAmount: number;
  isOverridden: boolean;
  splitPctA: number;
  ruleLabel: string;
}

export interface SimulatedVariableCategoryItem {
  categoryId: string;
  label: string;
  color: string;
  hasCurrentExplicitBudget: boolean;
  currentBudgetLimit: number | null;
  simulatedBudgetLimit: number | null;
  isOverridden: boolean;
  registeredAll: number;
  pendingAll: number;
  currentMargin: number;
  simulatedMargin: number;
  splitPctA: number;
  ruleLabel: string;
}

export interface MonthSimulationInput {
  monthKey: string;
  transactions: readonly Transaction[];
  recurring: readonly RecurringExpense[];
  budget: MonthlyBudget | null;
  effectiveSplitPctA: number;
  plannedCommonCategoryIds: readonly string[];
  manualBalance?: CommonAccountManualBalance | null;
  categoryRegistry?: CategoryRegistry;
  expenseSplitRules?: HouseholdExpenseSplitRules | null;
  settings?: HouseholdSettings | null;
  incomeConfig?: HouseholdIncomeConfig | null;
  savedSavingsPlan: MonthlySavingsPlan | null;
  habitualSavingsPlan?: HabitualSavingsPlan | null;
  todayISO?: string;
  memberAUid?: string;
  memberBUid?: string;
  overrides?: MonthSimulationOverrides;
}

export interface MonthSimulationResult {
  monthKey: string;
  savingsSplitPctA: number;
  savingsSplitPctB: number;
  effectiveSavingsSource: EffectiveSavingsPlanSource;
  hasCurrentSavingsPlan: boolean;
  hasAnyOverride: boolean;
  hasAnyNumericChange: boolean;
  currentRadar: CommonAccountRadarResult;
  simulatedRadar: CommonAccountRadarResult;
  current: MonthlyHouseholdContributionsResult;
  simulated: MonthlyHouseholdContributionsResult;
  deltas: {
    expenses: MonthSimulationDelta;
    savings: MonthSimulationDelta;
  };
  editablePendingRecurring: SimulatedPendingRecurringItem[];
  editableVariableCategories: SimulatedVariableCategoryItem[];
  activeOverridesCount: number;
}

function toCents(amount: number): number {
  return Math.round(roundCents(Number(amount) || 0) * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function diffCents(simAmount: number, currentAmount: number): number {
  return fromCents(toCents(simAmount) - toCents(currentAmount));
}

function sanitizeOverrideAmount(val: number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return roundCents(val);
}

/**
 * Simulador en memoria de un mes abierto («Simular un mes»).
 *
 * Reutiliza estrictamente las funciones de dominio existentes:
 * - `computeCommonAccountRadar` para gastos de Cuenta común (registrados intactos,
 *   pendientes sustituidos en memoria con su regla de reparto, margen variable sin doble conteo).
 * - `resolveEffectiveMonthSavingsPlan`, `evaluateMonthlySavingsPlan` y
 *   `computeMonthlyHouseholdContributions` para el ahorro mensual con su reparto salarial vigente.
 *
 * Garantías:
 * - Cero escrituras y cero mutación de los objetos o arrays de entrada.
 * - Gastos de Cuenta común y Ahorro se devuelven siempre separados, reconciliando al céntimo exacto.
 * - Nunca proyecta recibos ya registrados ni omitidos (`skippedMonths`), ni modifica gastos ya guardados.
 */
export function computeMonthSimulation(input: MonthSimulationInput): MonthSimulationResult {
  const safeSplitPctA = clampSplitPct(input.effectiveSplitPctA, 50);
  const memberAUid = input.memberAUid ?? '';
  const memberBUid = input.memberBUid ?? '';

  const radarBaseOptions = {
    todayISO: input.todayISO,
    manualBalance: input.manualBalance ?? null,
    budget: input.budget,
    plannedCommonCategoryIds: input.plannedCommonCategoryIds,
    categoryRegistry: input.categoryRegistry,
    expenseSplitRules: input.expenseSplitRules ?? null,
    settings: input.settings ?? null,
    incomeConfig: input.incomeConfig ?? null,
  };

  // 1. Situación actual (reutilizando exactamente computeCommonAccountRadar)
  const txList = input.transactions as Transaction[];
  const recList = input.recurring as RecurringExpense[];
  const currentRadar = computeCommonAccountRadar(
    input.monthKey,
    txList,
    recList,
    safeSplitPctA,
    radarBaseOptions
  );

  // Plan efectivo actual de ahorro (plan guardado del mes -> plan habitual -> sin plan)
  const resolvedSavings = resolveEffectiveMonthSavingsPlan({
    monthKey: input.monthKey,
    savedPlan: input.savedSavingsPlan,
    habitualPlan: input.habitualSavingsPlan ?? null,
    goals: [],
    movements: [],
    refDateISO: input.todayISO,
  });

  const currentSavingsEvaluation = evaluateMonthlySavingsPlan({
    monthKey: input.monthKey,
    plan: resolvedSavings.plan,
    planSource: resolvedSavings.source,
    goals: [],
    movements: [],
    refDateISO: input.todayISO,
  });

  const currentContributions = computeMonthlyHouseholdContributions({
    monthKey: input.monthKey,
    commonAccountRadar: currentRadar,
    savingsEvaluation: currentSavingsEvaluation,
    effectiveSplitPctA: safeSplitPctA,
    goalMovements: [],
    memberAUid,
    memberBUid,
  });

  // 2. Filtrar overrides válidos solo sobre partidas elegibles (pendientes / variables elegidas)
  const pendingRecurringById = new Map<string, CommonAccountScheduledItem>();
  for (const item of currentRadar.pendingCommonRecurringItems) {
    if (item.recurringId) {
      pendingRecurringById.set(item.recurringId, item);
    }
  }

  const plannedVarByCat = new Map<string, CommonAccountPlannedVariableRow>();
  for (const row of currentRadar.plannedVariableRows) {
    plannedVarByCat.set(row.categoryId, row);
  }

  const rawRecOverrides = input.overrides?.recurringAmountsById ?? {};
  const validRecOverrides = new Map<string, number>();
  for (const [recId, rawVal] of Object.entries(rawRecOverrides)) {
    if (!pendingRecurringById.has(recId)) continue;
    const clean = sanitizeOverrideAmount(rawVal);
    if (clean !== null) {
      validRecOverrides.set(recId, clean);
    }
  }

  const rawVarOverrides = input.overrides?.variableBudgetLimitsByCategory ?? {};
  const validVarOverrides = new Map<string, number>();
  for (const [catId, rawVal] of Object.entries(rawVarOverrides)) {
    if (!plannedVarByCat.has(catId)) continue;
    const clean = sanitizeOverrideAmount(rawVal);
    if (clean !== null) {
      validVarOverrides.set(catId, clean);
    }
  }

  const validSavingsOverride = sanitizeOverrideAmount(input.overrides?.savingsTargetOverride);

  // 3. Construir copias inmutables para simular en memoria
  const simRecurring: RecurringExpense[] =
    validRecOverrides.size > 0
      ? input.recurring.map((rec) => {
          const overrideAmount = validRecOverrides.get(rec.id);
          if (overrideAmount === undefined) return rec;
          return {
            ...rec,
            amount: overrideAmount,
          };
        })
      : (input.recurring as RecurringExpense[]);

  let simBudget: MonthlyBudget | null = input.budget;
  if (validVarOverrides.size > 0) {
    const nextLimits: MonthlyBudget['limits'] = {
      ...(input.budget?.limits ?? {}),
    };
    for (const [catId, limit] of validVarOverrides.entries()) {
      nextLimits[catId] = limit;
    }
    simBudget = {
      monthKey: input.budget?.monthKey ?? input.monthKey,
      limits: nextLimits,
      updatedAt: input.budget?.updatedAt ?? '',
    };
  }

  const simulatedRadar = computeCommonAccountRadar(
    input.monthKey,
    txList,
    simRecurring,
    safeSplitPctA,
    {
      ...radarBaseOptions,
      budget: simBudget,
    }
  );

  // Plan simulado de ahorro (mantiene las reglas de reparto del ahorro, sin crear plan real)
  const simSavingsPlan: MonthlySavingsPlan | null =
    validSavingsOverride !== null
      ? {
          monthKey: input.monthKey,
          targetAmount: validSavingsOverride,
          allocations: [],
          updatedBy: '',
          updatedAt: '',
        }
      : resolvedSavings.plan;

  const simSavingsEvaluation = evaluateMonthlySavingsPlan({
    monthKey: input.monthKey,
    plan: simSavingsPlan,
    planSource: validSavingsOverride !== null ? 'saved' : resolvedSavings.source,
    goals: [],
    movements: [],
    refDateISO: input.todayISO,
  });

  const simulatedContributions = computeMonthlyHouseholdContributions({
    monthKey: input.monthKey,
    commonAccountRadar: simulatedRadar,
    savingsEvaluation: simSavingsEvaluation,
    effectiveSplitPctA: safeSplitPctA,
    goalMovements: [],
    memberAUid,
    memberBUid,
  });

  // 4. Diferencias exactas al céntimo
  const expensesDelta: MonthSimulationDelta = {
    total: diffCents(simulatedContributions.expenses.total, currentContributions.expenses.total),
    shareA: diffCents(simulatedContributions.expenses.shareA, currentContributions.expenses.shareA),
    shareB: diffCents(simulatedContributions.expenses.shareB, currentContributions.expenses.shareB),
  };

  const savingsDelta: MonthSimulationDelta = {
    total: diffCents(
      simulatedContributions.savings.totalPlanned,
      currentContributions.savings.totalPlanned
    ),
    shareA: diffCents(simulatedContributions.savings.shareA, currentContributions.savings.shareA),
    shareB: diffCents(simulatedContributions.savings.shareB, currentContributions.savings.shareB),
  };

  // 5. Construir listas estructuradas para los controles del simulador
  const simPendingById = new Map<string, CommonAccountScheduledItem>();
  for (const item of simulatedRadar.pendingCommonRecurringItems) {
    if (item.recurringId) simPendingById.set(item.recurringId, item);
  }

  const editablePendingRecurring: SimulatedPendingRecurringItem[] =
    currentRadar.pendingCommonRecurringItems
      .filter((item): item is CommonAccountScheduledItem & { recurringId: string } =>
        Boolean(item.recurringId)
      )
      .map((item) => {
        const simItem = simPendingById.get(item.recurringId);
        const isOverridden = validRecOverrides.has(item.recurringId);
        return {
          recurringId: item.recurringId,
          concept: item.concept,
          category: item.category,
          dueDate: item.dueDate,
          currentAmount: item.amount,
          simulatedAmount: simItem ? simItem.amount : item.amount,
          isOverridden,
          splitPctA: item.splitPctA,
          ruleLabel: item.ruleLabel,
        };
      });

  const simVarByCat = new Map<string, CommonAccountPlannedVariableRow>();
  for (const row of simulatedRadar.plannedVariableRows) {
    simVarByCat.set(row.categoryId, row);
  }

  const editableVariableCategories: SimulatedVariableCategoryItem[] =
    currentRadar.plannedVariableRows.map((row) => {
      const simRow = simVarByCat.get(row.categoryId) ?? row;
      const isOverridden = validVarOverrides.has(row.categoryId);
      return {
        categoryId: row.categoryId,
        label: row.label,
        color: row.color,
        hasCurrentExplicitBudget: row.hasExplicitBudget,
        currentBudgetLimit: row.budgetLimit,
        simulatedBudgetLimit: simRow.budgetLimit,
        isOverridden,
        registeredAll: roundCents(row.registeredCommon + row.registeredIndividual),
        pendingAll: roundCents(simRow.pendingCommon + simRow.pendingIndividual),
        currentMargin: row.unconsumedVariableMargin,
        simulatedMargin: simRow.unconsumedVariableMargin,
        splitPctA: row.splitPctA,
        ruleLabel: row.ruleLabel,
      };
    });

  const activeOverridesCount =
    validRecOverrides.size + validVarOverrides.size + (validSavingsOverride !== null ? 1 : 0);

  const hasAnyNumericChange =
    expensesDelta.total !== 0 ||
    expensesDelta.shareA !== 0 ||
    expensesDelta.shareB !== 0 ||
    savingsDelta.total !== 0 ||
    savingsDelta.shareA !== 0 ||
    savingsDelta.shareB !== 0;

  return {
    monthKey: input.monthKey,
    savingsSplitPctA: currentContributions.splitPctA,
    savingsSplitPctB: currentContributions.splitPctB,
    effectiveSavingsSource: resolvedSavings.source,
    hasCurrentSavingsPlan: resolvedSavings.source !== 'none',
    hasAnyOverride: activeOverridesCount > 0,
    hasAnyNumericChange,
    currentRadar,
    simulatedRadar,
    current: currentContributions,
    simulated: simulatedContributions,
    deltas: {
      expenses: expensesDelta,
      savings: savingsDelta,
    },
    editablePendingRecurring,
    editableVariableCategories,
    activeOverridesCount,
  };
}
