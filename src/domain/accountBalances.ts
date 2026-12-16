import {
  COMMON_ACCOUNT_ID,
  type AccountMovement,
  type AccountMovementAccount,
  type AccountMovementOrigin,
  type AccountOpeningBalance,
  type AccountSameDayPolicy,
  type GoalMovement,
  type HabitualSavingsPlan,
  type MonthlySavingsPlan,
  type SavingsGoal,
  type Transaction,
} from '../types/nido';
import type { CommonAccountRadarResult } from './commonAccountRadar';
import {
  clampSplitPct,
  computeGoalProgress,
  formatEUR,
  fromCents,
  getTodayLocalISO,
  roundCents,
  toCents,
} from './finance';
import { isValidLocalDateISO } from './monthlyPlanning';
import {
  sortGoalsByHabitualPriority,
  type MonthlySavingsPlanEvaluation,
} from './savingsPlan';

const ACCOUNT_MOVEMENT_ID_REGEX = /^amv_[a-zA-Z0-9_]{6,40}$/;

export function isValidAccountMovementId(id: string): boolean {
  return ACCOUNT_MOVEMENT_ID_REGEX.test(id);
}

export function generateAccountMovementId(): string {
  const ts = Date.now().toString(36);
  let rand = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(6);
      crypto.getRandomValues(bytes);
      rand = Array.from(bytes, (b) => b.toString(36).padStart(2, '0'))
        .join('')
        .slice(0, 10);
    }
  } catch {
    // Fallback below
  }
  if (!rand) {
    rand = Math.random().toString(36).slice(2, 12);
  }
  const cleanRand = rand.replace(/[^a-zA-Z0-9]/g, '').padEnd(6, '0').slice(0, 10);
  return `amv_${ts}_${cleanRand}`;
}

export function sanitizeAccountSameDayPolicy(raw: unknown): AccountSameDayPolicy {
  return raw === 'count_after_opening' ? 'count_after_opening' : 'included_in_opening';
}

export function sanitizeAccountOpeningBalance(raw: unknown): AccountOpeningBalance | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const amountNum = Number(r.amount);
  const referenceDate = typeof r.referenceDate === 'string' ? r.referenceDate.trim() : '';
  if (!Number.isFinite(amountNum) || amountNum < 0 || !isValidLocalDateISO(referenceDate)) {
    return null;
  }
  const configuredBy =
    typeof r.configuredBy === 'string' ? r.configuredBy.trim().slice(0, 128) : '';
  const configuredAt =
    typeof r.configuredAt === 'string' ? r.configuredAt.trim().slice(0, 64) : '';
  return {
    amount: roundCents(amountNum),
    referenceDate,
    sameDayPolicy: sanitizeAccountSameDayPolicy(r.sameDayPolicy),
    configuredBy,
    configuredAt,
  };
}

/**
 * Determina si una operación con fecha `dateISO` (YYYY-MM-DD) debe contabilizarse
 * a partir del saldo de partida configurado:
 * - `included_in_opening`: las operaciones del mismo día ya estaban reflejadas en el saldo
 *   inicial, por lo que solo cuentan las fechas estrictamente posteriores (`dateISO > referenceDate`).
 * - `count_after_opening`: el saldo inicial es a inicio del día de referencia, por lo que
 *   cuentan las operaciones desde ese mismo día inclusive (`dateISO >= referenceDate`).
 */
export function isDateIncludedAfterOpening(
  dateISO: string,
  opening: Pick<AccountOpeningBalance, 'referenceDate' | 'sameDayPolicy'>
): boolean {
  if (!isValidLocalDateISO(dateISO) || !isValidLocalDateISO(opening.referenceDate)) {
    return false;
  }
  if (opening.sameDayPolicy === 'count_after_opening') {
    return dateISO >= opening.referenceDate;
  }
  return dateISO > opening.referenceDate;
}

export function resolveAccountMovementOrigin(
  movement: Pick<AccountMovement, 'contributorOrigin'>
): AccountMovementOrigin {
  return movement.contributorOrigin === 'other' ? 'other' : 'member';
}

/**
 * Un gasto solo requiere confirmación explícita de cargo si fue generado como recibo programado
 * (`recurringId` no nulo) y tiene `chargeConfirmed === false`.
 * Compras manuales, cierres de Compra y movimientos históricos (sin el campo) se consideran cargados.
 */
export function isTransactionPendingChargeConfirmation(
  tx: Pick<Transaction, 'recurringId' | 'chargeConfirmed'>
): boolean {
  return Boolean(tx.recurringId) && tx.chargeConfirmed === false;
}

export interface CommonAccountLedgerItem {
  id: string;
  source: 'account_movement' | 'transaction';
  kind: 'aportacion' | 'retirada' | 'gasto';
  date: string;
  monthKey: string;
  concept: string;
  signedAmount: number; // + aportación, - gasto/retirada
  amount: number; // valor absoluto > 0
  contributorOrigin?: AccountMovementOrigin;
  contributorUid: string;
  recordedByUid: string;
  updatedByUid?: string;
  note: string;
  category?: string;
}

export interface CommonAccountBalanceResult {
  isConfigured: boolean;
  openingBalance: AccountOpeningBalance | null;
  registeredBalance: number | null;
  confirmedInflowsTotal: number;
  confirmedWithdrawalsTotal: number;
  chargedOutflowsTotal: number;
  chargedOutflowsCount: number;
  futureRegisteredOutflowsTotal: number;
  futureRegisteredOutflows: Transaction[];
  unconfirmedRecurringOutflowsTotal: number;
  unconfirmedRecurringOutflows: Transaction[];
  dueUnconfirmedRecurringOutflows: Transaction[];
  /** Suma de aportaciones personales (miembro A + miembro B) en el mes; excluye «Otros». */
  monthlyContributedTotal: number;
  monthlyContributedA: number;
  monthlyContributedB: number;
  /** Ingresos de «Otros» en Cuenta común en el mes (separados de aportaciones personales). */
  monthlyOtherInflowsTotal: number;
  monthlyWithdrawnTotal: number;
  ledgerItems: CommonAccountLedgerItem[];
}

/**
 * Calcula el saldo registrado de la Cuenta común en céntimos exactos:
 *   saldo registrado = saldo de partida + aportaciones confirmadas − retiradas − gastos cargados desde referencia
 * - Reutiliza los gastos existentes (`paidBy === 'cuenta_comun'`) como única fuente de salidas.
 * - Excluye siempre gastos privados, liquidaciones, gastos individuales y recibos futuros (`date > todayISO`).
 * - Las aportaciones del mes se calculan siempre (esté o no configurado el saldo inicial).
 */
export function computeCommonAccountBalance(params: {
  openingBalance: AccountOpeningBalance | null | undefined;
  transactions: readonly Transaction[];
  accountMovements: readonly AccountMovement[];
  monthKey: string;
  todayISO?: string;
  memberAUid: string;
  memberBUid: string;
}): CommonAccountBalanceResult {
  const todayISO = params.todayISO ?? getTodayLocalISO();
  const opening = sanitizeAccountOpeningBalance(params.openingBalance);

  let monthlyContributedTotalCents = 0;
  let monthlyContributedACents = 0;
  let monthlyContributedBCents = 0;
  let monthlyOtherInflowsTotalCents = 0;
  let monthlyWithdrawnTotalCents = 0;

  let inflowsSinceRefCents = 0;
  let withdrawalsSinceRefCents = 0;
  let chargedOutflowsCents = 0;
  let chargedOutflowsCount = 0;
  let futureOutflowsCents = 0;
  const futureRegisteredOutflows: Transaction[] = [];
  let unconfirmedRecurringOutflowsCents = 0;
  const unconfirmedRecurringOutflows: Transaction[] = [];
  const dueUnconfirmedRecurringOutflows: Transaction[] = [];
  const ledgerItems: CommonAccountLedgerItem[] = [];

  for (const m of params.accountMovements) {
    if (m.account !== COMMON_ACCOUNT_ID) continue;
    const cents = Math.max(0, toCents(Number(m.amount) || 0));
    if (cents <= 0) continue;
    const origin = resolveAccountMovementOrigin(m);

    if (m.monthKey === params.monthKey) {
      if (m.kind === 'aportacion') {
        if (origin === 'other') {
          monthlyOtherInflowsTotalCents += cents;
        } else {
          monthlyContributedTotalCents += cents;
          if (params.memberAUid && m.contributorUid === params.memberAUid) {
            monthlyContributedACents += cents;
          } else if (params.memberBUid && m.contributorUid === params.memberBUid) {
            monthlyContributedBCents += cents;
          }
        }
      } else if (m.kind === 'retirada') {
        monthlyWithdrawnTotalCents += cents;
      }
    }

    if (opening && isDateIncludedAfterOpening(m.date, opening)) {
      if (m.kind === 'aportacion') {
        inflowsSinceRefCents += cents;
        ledgerItems.push({
          id: m.id,
          source: 'account_movement',
          kind: 'aportacion',
          date: m.date,
          monthKey: m.monthKey,
          concept: origin === 'other' ? 'Ingreso de otros' : 'Aportación a Cuenta común',
          signedAmount: fromCents(cents),
          amount: fromCents(cents),
          contributorOrigin: origin,
          contributorUid: origin === 'other' ? '' : m.contributorUid,
          recordedByUid: m.recordedByUid,
          ...(m.updatedByUid ? { updatedByUid: m.updatedByUid } : {}),
          note: m.note || '',
        });
      } else if (m.kind === 'retirada') {
        withdrawalsSinceRefCents += cents;
        ledgerItems.push({
          id: m.id,
          source: 'account_movement',
          kind: 'retirada',
          date: m.date,
          monthKey: m.monthKey,
          concept: 'Retirada de Cuenta común',
          signedAmount: -fromCents(cents),
          amount: fromCents(cents),
          contributorOrigin: 'member',
          contributorUid: m.contributorUid,
          recordedByUid: m.recordedByUid,
          ...(m.updatedByUid ? { updatedByUid: m.updatedByUid } : {}),
          note: m.note || '',
        });
      }
    }
  }

  for (const tx of params.transactions) {
    if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
    if (tx.paidBy !== COMMON_ACCOUNT_ID) continue;
    const cents = Math.max(0, toCents(Number(tx.amount) || 0));
    if (cents <= 0) continue;

    // Los recibos programados sin confirmar cargo nunca restan del saldo automáticamente al llegar su fecha.
    if (isTransactionPendingChargeConfirmation(tx)) {
      if (!opening || isDateIncludedAfterOpening(tx.date, opening)) {
        unconfirmedRecurringOutflowsCents += cents;
        unconfirmedRecurringOutflows.push(tx);
        if (tx.date <= todayISO) {
          dueUnconfirmedRecurringOutflows.push(tx);
        }
      }
      continue;
    }

    if (!opening || !isDateIncludedAfterOpening(tx.date, opening)) continue;

    if (tx.date > todayISO) {
      futureOutflowsCents += cents;
      futureRegisteredOutflows.push(tx);
      continue;
    }

    chargedOutflowsCents += cents;
    chargedOutflowsCount += 1;
    ledgerItems.push({
      id: tx.id,
      source: 'transaction',
      kind: 'gasto',
      date: tx.date,
      monthKey: tx.monthKey,
      concept: tx.concept,
      signedAmount: -fromCents(cents),
      amount: fromCents(cents),
      contributorUid: COMMON_ACCOUNT_ID,
      recordedByUid: tx.createdBy,
      note: tx.notes || '',
      category: tx.category,
    });
  }

  futureRegisteredOutflows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.concept.localeCompare(b.concept, 'es')
  );
  unconfirmedRecurringOutflows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.concept.localeCompare(b.concept, 'es')
  );
  dueUnconfirmedRecurringOutflows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.concept.localeCompare(b.concept, 'es')
  );
  ledgerItems.sort((a, b) => b.date.localeCompare(a.date) || a.concept.localeCompare(b.concept, 'es'));

  const registeredBalance = opening
    ? fromCents(
        toCents(opening.amount) +
          inflowsSinceRefCents -
          withdrawalsSinceRefCents -
          chargedOutflowsCents
      )
    : null;

  return {
    isConfigured: opening !== null,
    openingBalance: opening,
    registeredBalance,
    confirmedInflowsTotal: fromCents(inflowsSinceRefCents),
    confirmedWithdrawalsTotal: fromCents(withdrawalsSinceRefCents),
    chargedOutflowsTotal: fromCents(chargedOutflowsCents),
    chargedOutflowsCount,
    futureRegisteredOutflowsTotal: fromCents(futureOutflowsCents),
    futureRegisteredOutflows,
    unconfirmedRecurringOutflowsTotal: fromCents(unconfirmedRecurringOutflowsCents),
    unconfirmedRecurringOutflows,
    dueUnconfirmedRecurringOutflows,
    monthlyContributedTotal: fromCents(monthlyContributedTotalCents),
    monthlyContributedA: fromCents(monthlyContributedACents),
    monthlyContributedB: fromCents(monthlyContributedBCents),
    monthlyOtherInflowsTotal: fromCents(monthlyOtherInflowsTotalCents),
    monthlyWithdrawnTotal: fromCents(monthlyWithdrawnTotalCents),
    ledgerItems,
  };
}

export interface SavingsGoalAllocationItem {
  goal: SavingsGoal;
  priority: number;
  targetAmount: number;
  allocatedAmount: number;
  remainingToTarget: number;
  pct: number;
  isCompleted: boolean;
  hasTargetAmount: boolean;
}

export interface SavingsAccountStateResult {
  isConfigured: boolean;
  openingBalance: AccountOpeningBalance | null;
  registeredBalance: number | null;
  confirmedInflowsTotal: number;
  confirmedWithdrawalsTotal: number;
  /** Suma de aportaciones personales (A + B) en el mes; excluye «Otros». */
  monthlyContributedTotal: number;
  monthlyContributedA: number;
  monthlyContributedB: number;
  /** Ingresos de «Otros» en Cuenta de ahorro en el mes (separados de aportaciones personales). */
  monthlyOtherInflowsTotal: number;
  monthlyWithdrawnTotal: number;
  monthlyWithdrawnA: number;
  monthlyWithdrawnB: number;
  goalAllocations: SavingsGoalAllocationItem[];
  goalAllocationsById: ReadonlyMap<string, SavingsGoalAllocationItem>;
  totalAllocatedToGoals: number;
  unassignedSavings: number;
  movementsSinceReference: AccountMovement[];
  legacyActiveGoalsTotal: number;
  legacyAllGoalsTotal: number;
}

export function allocateSavingsBalanceByPriority(params: {
  availableBalance: number;
  goals: readonly SavingsGoal[];
  habitualPlan?: HabitualSavingsPlan | null;
  latestPlan?: MonthlySavingsPlan | null;
}): {
  goalAllocations: SavingsGoalAllocationItem[];
  goalAllocationsById: ReadonlyMap<string, SavingsGoalAllocationItem>;
  totalAllocatedToGoals: number;
  unassignedSavings: number;
} {
  const activeGoals = params.goals.filter((g) => !g.archived);
  const ordered = sortGoalsByHabitualPriority(
    activeGoals,
    params.habitualPlan?.priorityGoalIds,
    params.latestPlan ?? null
  );

  let remainingCents = Math.max(0, toCents(Number(params.availableBalance) || 0));
  let totalAllocatedCents = 0;
  const goalAllocations: SavingsGoalAllocationItem[] = [];
  const goalAllocationsById = new Map<string, SavingsGoalAllocationItem>();

  ordered.forEach((goal, idx) => {
    const targetCents = Math.max(0, toCents(Number(goal.targetAmount) || 0));
    const hasTargetAmount = targetCents > 0;
    const allocatedCents = hasTargetAmount ? Math.min(targetCents, remainingCents) : 0;
    remainingCents -= allocatedCents;
    totalAllocatedCents += allocatedCents;

    const remainingToTargetCents = hasTargetAmount ? Math.max(0, targetCents - allocatedCents) : 0;
    const pct = hasTargetAmount
      ? Math.min(100, Math.round((allocatedCents / targetCents) * 1000) / 10)
      : 0;
    const isCompleted = hasTargetAmount && allocatedCents >= targetCents;

    const item: SavingsGoalAllocationItem = {
      goal,
      priority: idx,
      targetAmount: fromCents(targetCents),
      allocatedAmount: fromCents(allocatedCents),
      remainingToTarget: fromCents(remainingToTargetCents),
      pct,
      isCompleted,
      hasTargetAmount,
    };
    goalAllocations.push(item);
    goalAllocationsById.set(goal.id, item);
  });

  return {
    goalAllocations,
    goalAllocationsById,
    totalAllocatedToGoals: fromCents(totalAllocatedCents),
    unassignedSavings: fromCents(remainingCents),
  };
}

/**
 * Calcula el estado completo de la Cuenta de ahorro única compartida y el reparto
 * por prioridad sobre las metas activas.
 * - El saldo de la cuenta es siempre `saldo inicial + aportaciones - retiradas` desde la referencia.
 * - La suma `totalAllocatedToGoals + unassignedSavings === max(0, registeredBalance)` al céntimo.
 * - Reordenar prioridades redistribuye únicamente esta asignación interna sin crear movimientos.
 */
export function computeSavingsAccountState(params: {
  openingBalance: AccountOpeningBalance | null | undefined;
  accountMovements: readonly AccountMovement[];
  goals: readonly SavingsGoal[];
  goalMovements: readonly GoalMovement[];
  habitualPlan?: HabitualSavingsPlan | null;
  savingsPlans?: readonly MonthlySavingsPlan[];
  monthKey: string;
  todayISO?: string;
  memberAUid: string;
  memberBUid: string;
}): SavingsAccountStateResult {
  const todayISO = params.todayISO ?? getTodayLocalISO();
  const opening = sanitizeAccountOpeningBalance(params.openingBalance);
  const movArr = params.goalMovements as GoalMovement[];

  let legacyActiveGoalsCents = 0;
  let legacyAllGoalsCents = 0;
  for (const goal of params.goals) {
    const progress = computeGoalProgress(goal, movArr, todayISO);
    const savedCents = toCents(progress.savedAmount);
    legacyAllGoalsCents += savedCents;
    if (!goal.archived) {
      legacyActiveGoalsCents += savedCents;
    }
  }

  let monthlyContributedTotalCents = 0;
  let monthlyContributedACents = 0;
  let monthlyContributedBCents = 0;
  let monthlyOtherInflowsTotalCents = 0;
  let monthlyWithdrawnTotalCents = 0;
  let monthlyWithdrawnACents = 0;
  let monthlyWithdrawnBCents = 0;

  let inflowsSinceRefCents = 0;
  let withdrawalsSinceRefCents = 0;
  const movementsSinceReference: AccountMovement[] = [];

  for (const m of params.accountMovements) {
    if (m.account !== 'ahorro') continue;
    const cents = Math.max(0, toCents(Number(m.amount) || 0));
    if (cents <= 0) continue;
    const origin = resolveAccountMovementOrigin(m);

    if (m.monthKey === params.monthKey) {
      if (m.kind === 'aportacion') {
        if (origin === 'other') {
          monthlyOtherInflowsTotalCents += cents;
        } else {
          monthlyContributedTotalCents += cents;
          if (params.memberAUid && m.contributorUid === params.memberAUid) {
            monthlyContributedACents += cents;
          } else if (params.memberBUid && m.contributorUid === params.memberBUid) {
            monthlyContributedBCents += cents;
          }
        }
      } else if (m.kind === 'retirada') {
        monthlyWithdrawnTotalCents += cents;
        if (params.memberAUid && m.contributorUid === params.memberAUid) {
          monthlyWithdrawnACents += cents;
        } else if (params.memberBUid && m.contributorUid === params.memberBUid) {
          monthlyWithdrawnBCents += cents;
        }
      }
    }

    if (opening && isDateIncludedAfterOpening(m.date, opening)) {
      movementsSinceReference.push(m);
      if (m.kind === 'aportacion') {
        inflowsSinceRefCents += cents;
      } else if (m.kind === 'retirada') {
        withdrawalsSinceRefCents += cents;
      }
    }
  }

  movementsSinceReference.sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  );

  const registeredBalance = opening
    ? fromCents(toCents(opening.amount) + inflowsSinceRefCents - withdrawalsSinceRefCents)
    : null;

  const latestPlan =
    params.savingsPlans && params.savingsPlans.length > 0
      ? [...params.savingsPlans].sort((a, b) => b.monthKey.localeCompare(a.monthKey))[0]
      : null;

  const allocation = allocateSavingsBalanceByPriority({
    availableBalance: registeredBalance ?? 0,
    goals: params.goals,
    habitualPlan: params.habitualPlan,
    latestPlan,
  });

  return {
    isConfigured: opening !== null,
    openingBalance: opening,
    registeredBalance,
    confirmedInflowsTotal: fromCents(inflowsSinceRefCents),
    confirmedWithdrawalsTotal: fromCents(withdrawalsSinceRefCents),
    monthlyContributedTotal: fromCents(monthlyContributedTotalCents),
    monthlyContributedA: fromCents(monthlyContributedACents),
    monthlyContributedB: fromCents(monthlyContributedBCents),
    monthlyOtherInflowsTotal: fromCents(monthlyOtherInflowsTotalCents),
    monthlyWithdrawnTotal: fromCents(monthlyWithdrawnTotalCents),
    monthlyWithdrawnA: fromCents(monthlyWithdrawnACents),
    monthlyWithdrawnB: fromCents(monthlyWithdrawnBCents),
    goalAllocations: allocation.goalAllocations,
    goalAllocationsById: allocation.goalAllocationsById,
    totalAllocatedToGoals: allocation.totalAllocatedToGoals,
    unassignedSavings: allocation.unassignedSavings,
    movementsSinceReference,
    legacyActiveGoalsTotal: fromCents(legacyActiveGoalsCents),
    legacyAllGoalsTotal: fromCents(legacyAllGoalsCents),
  };
}

export interface SavingsAccountTransitionPreview {
  openingAmount: number;
  projectedBalance: number;
  legacyActiveGoalsTotal: number;
  differenceVsLegacy: number;
  hasDiscrepancy: boolean;
  discrepancyExplanation: string | null;
  goalAllocations: SavingsGoalAllocationItem[];
  unassignedSavings: number;
  movementsIncludedAfterOpeningCount: number;
}

/**
 * Genera la vista previa de transición antes de activar la Cuenta de ahorro única.
 * Nunca suma automáticamente `goalMovements` al saldo inicial ni inventa movimientos de ajuste.
 */
export function computeSavingsAccountTransitionPreview(params: {
  candidateOpening: Pick<AccountOpeningBalance, 'amount' | 'referenceDate' | 'sameDayPolicy'>;
  goals: readonly SavingsGoal[];
  goalMovements: readonly GoalMovement[];
  accountMovements: readonly AccountMovement[];
  habitualPlan?: HabitualSavingsPlan | null;
  savingsPlans?: readonly MonthlySavingsPlan[];
  todayISO?: string;
}): SavingsAccountTransitionPreview {
  const todayISO = params.todayISO ?? getTodayLocalISO();
  const openingAmount = roundCents(Math.max(0, Number(params.candidateOpening.amount) || 0));
  const syntheticOpening: AccountOpeningBalance = {
    amount: openingAmount,
    referenceDate: params.candidateOpening.referenceDate,
    sameDayPolicy: params.candidateOpening.sameDayPolicy,
    configuredBy: '',
    configuredAt: '',
  };

  const state = computeSavingsAccountState({
    openingBalance: syntheticOpening,
    accountMovements: params.accountMovements,
    goals: params.goals,
    goalMovements: params.goalMovements,
    habitualPlan: params.habitualPlan,
    savingsPlans: params.savingsPlans,
    monthKey: todayISO.slice(0, 7),
    todayISO,
    memberAUid: '',
    memberBUid: '',
  });

  const projectedBalance = state.registeredBalance ?? openingAmount;
  const differenceVsLegacy = fromCents(toCents(openingAmount) - toCents(state.legacyActiveGoalsTotal));
  const hasDiscrepancy =
    Math.abs(toCents(openingAmount) - toCents(state.legacyActiveGoalsTotal)) > 0;

  let discrepancyExplanation: string | null = null;
  if (state.legacyActiveGoalsTotal > 0 && hasDiscrepancy) {
    if (differenceVsLegacy > 0) {
      discrepancyExplanation = `El saldo inicial indicado (${formatEUR(openingAmount)}) es ${formatEUR(differenceVsLegacy)} mayor que el histórico previo de metas (${formatEUR(state.legacyActiveGoalsTotal)}). Nido no sumará el histórico ni inventará movimientos: conservará tus movimientos antiguos como referencia y usará tu saldo real como punto de partida.`;
    } else {
      discrepancyExplanation = `El saldo inicial indicado (${formatEUR(openingAmount)}) es ${formatEUR(Math.abs(differenceVsLegacy))} menor que el histórico previo de metas (${formatEUR(state.legacyActiveGoalsTotal)}). Nido no ajustará la diferencia con retiradas inventadas: conservará el histórico anterior intacto y repartirá tu saldo real según el orden de prioridad.`;
    }
  } else if (state.legacyActiveGoalsTotal > 0) {
    discrepancyExplanation = `Coincide con el histórico previo de metas (${formatEUR(state.legacyActiveGoalsTotal)}). El histórico se conservará intacto sin sumarse dos veces.`;
  }

  return {
    openingAmount,
    projectedBalance,
    legacyActiveGoalsTotal: state.legacyActiveGoalsTotal,
    differenceVsLegacy,
    hasDiscrepancy,
    discrepancyExplanation,
    goalAllocations: state.goalAllocations,
    unassignedSavings: state.unassignedSavings,
    movementsIncludedAfterOpeningCount: state.movementsSinceReference.length,
  };
}

export interface ContributionSuggestionResult {
  destination: AccountMovementAccount;
  monthKey: string;
  contributorUid: string;
  hasForecast: boolean;
  plannedForContributor: number;
  alreadyContributedByContributor: number;
  /** Importe sugerido restante (>= 0), o null si no hay previsión configurada para este mes. */
  suggestedAmount: number | null;
  explanation: string;
}

/**
 * Calcula la sugerencia de aportación para una persona concreta en un mes dado:
 * - Cuenta común · Gastos: reutiliza `commonAccountRadar.monthlyShareA/B` (reglas mixtas por
 *   categoría/plantilla, nunca un único porcentaje plano).
 * - Cuenta de ahorro: reutiliza `savingsEvaluation.targetAmount` con el reparto vigente del hogar.
 * - Descuenta lo ya aportado por esa persona ese mes (nunca negativo).
 * - Si no hay previsión (> 0 €), devuelve `suggestedAmount: null` para dejar el campo vacío.
 */
export function computeContributionSuggestion(params: {
  destination: AccountMovementAccount;
  contributorUid: string;
  contributorOrigin?: AccountMovementOrigin;
  monthKey: string;
  commonAccountRadar: CommonAccountRadarResult | null;
  savingsEvaluation: MonthlySavingsPlanEvaluation | null;
  effectiveSplitPctA: number;
  accountMovements: readonly AccountMovement[];
  goalMovements: readonly GoalMovement[];
  isSavingsAccountActive: boolean;
  memberAUid: string;
  memberBUid: string;
  hasPartner: boolean;
}): ContributionSuggestionResult {
  const {
    destination,
    contributorUid,
    contributorOrigin = 'member',
    monthKey,
    commonAccountRadar,
    savingsEvaluation,
    effectiveSplitPctA,
    accountMovements,
    goalMovements,
    isSavingsAccountActive,
    memberAUid,
    memberBUid,
    hasPartner,
  } = params;

  if (contributorOrigin === 'other') {
    return {
      destination,
      monthKey,
      contributorUid: '',
      hasForecast: false,
      plannedForContributor: 0,
      alreadyContributedByContributor: 0,
      suggestedAmount: null,
      explanation:
        destination === COMMON_ACCOUNT_ID
          ? 'Ingreso de otros: suma al saldo de Cuenta común sin contar como aportación personal ni reducir lo pendiente de ninguno.'
          : 'Ingreso de otros: suma al saldo de Cuenta de ahorro y queda disponible para las metas según prioridad, sin contar como aportación personal.',
    };
  }

  const isMemberA = Boolean(memberAUid) && contributorUid === memberAUid;
  const isMemberB = Boolean(memberBUid) && contributorUid === memberBUid;

  let plannedCents = 0;
  let alreadyCents = 0;

  if (destination === COMMON_ACCOUNT_ID) {
    if (commonAccountRadar && commonAccountRadar.totalMonthlyNeed > 0) {
      if (!hasPartner && isMemberA) {
        plannedCents = toCents(commonAccountRadar.totalMonthlyNeed);
      } else if (isMemberA) {
        plannedCents = toCents(commonAccountRadar.monthlyShareA);
      } else if (isMemberB) {
        plannedCents = toCents(commonAccountRadar.monthlyShareB);
      }
    }

    for (const m of accountMovements) {
      if (
        m.account === COMMON_ACCOUNT_ID &&
        m.kind === 'aportacion' &&
        resolveAccountMovementOrigin(m) === 'member' &&
        m.monthKey === monthKey &&
        m.contributorUid === contributorUid
      ) {
        alreadyCents += Math.max(0, toCents(Number(m.amount) || 0));
      }
    }
  } else {
    const targetCents =
      savingsEvaluation && savingsEvaluation.targetAmount > 0
        ? toCents(savingsEvaluation.targetAmount)
        : 0;

    if (targetCents > 0) {
      if (!hasPartner && isMemberA) {
        plannedCents = targetCents;
      } else {
        const splitPctA = clampSplitPct(effectiveSplitPctA, 50);
        const shareACents = Math.round((targetCents * splitPctA) / 100);
        const shareBCents = targetCents - shareACents;
        if (isMemberA) plannedCents = shareACents;
        else if (isMemberB) plannedCents = shareBCents;
      }
    }

    let accountAhorroCents = 0;
    for (const m of accountMovements) {
      if (
        m.account === 'ahorro' &&
        m.kind === 'aportacion' &&
        resolveAccountMovementOrigin(m) === 'member' &&
        m.monthKey === monthKey &&
        m.contributorUid === contributorUid
      ) {
        accountAhorroCents += Math.max(0, toCents(Number(m.amount) || 0));
      }
    }
    alreadyCents = accountAhorroCents;

    // Si aún no está activada la Cuenta de ahorro única, evitamos sugerir de nuevo
    // lo que ya se aportó ese mes en el histórico clásico por metas.
    if (!isSavingsAccountActive) {
      for (const gm of goalMovements) {
        if (gm.date && gm.date.slice(0, 7) === monthKey && gm.by === contributorUid) {
          const c = toCents(Number(gm.amount) || 0);
          if (c > 0) alreadyCents += c;
        }
      }
    }
  }

  const hasForecast = plannedCents > 0;
  const remainingCents = hasForecast ? Math.max(0, plannedCents - alreadyCents) : 0;
  const suggestedAmount = hasForecast ? fromCents(remainingCents) : null;

  let explanation = '';
  if (!hasForecast) {
    explanation =
      destination === COMMON_ACCOUNT_ID
        ? 'No hay previsión de Cuenta común calculada para este mes. Introduce el importe transferido manualmente.'
        : 'No hay plan de ahorro configurado para este mes. Introduce el importe transferido manualmente.';
  } else if (alreadyCents === 0) {
    explanation =
      destination === COMMON_ACCOUNT_ID
        ? `Previsión de este mes según tus reglas por categoría y recibos: ${formatEUR(fromCents(plannedCents))}.`
        : `Previsión de este mes según tu plan de ahorro activo: ${formatEUR(fromCents(plannedCents))}.`;
  } else if (remainingCents === 0) {
    explanation = `Ya se han aportado ${formatEUR(fromCents(alreadyCents))} de ${formatEUR(fromCents(plannedCents))} previstos este mes. Puedes anotar una aportación adicional si lo necesitas.`;
  } else {
    explanation = `Previsión ${formatEUR(fromCents(plannedCents))} − aportado este mes ${formatEUR(fromCents(alreadyCents))} = pendiente ${formatEUR(fromCents(remainingCents))}.`;
  }

  return {
    destination,
    monthKey,
    contributorUid,
    hasForecast,
    plannedForContributor: fromCents(plannedCents),
    alreadyContributedByContributor: fromCents(alreadyCents),
    suggestedAmount,
    explanation,
  };
}

export type BalanceCheckSameDayMode = 'include_same_day' | 'exclude_same_day';

export type AccountBalanceCheckStatus =
  | 'no_opening_balance'
  | 'invalid_date'
  | 'before_opening'
  | 'match'
  | 'bank_higher'
  | 'bank_lower';

export interface AccountBalanceCheckResult {
  status: AccountBalanceCheckStatus;
  canCompare: boolean;
  account: AccountMovementAccount;
  referenceDate: string;
  sameDayMode: BalanceCheckSameDayMode;
  bankBalance: number | null;
  nidoBalance: number | null;
  /** `bankBalance - nidoBalance` (> 0: hay más en el banco; < 0: hay menos en el banco). */
  difference: number | null;
  absDifference: number;
  headline: string;
  detail: string;
  includedMovementsCount: number;
}

/**
 * Compara en modo solo lectura el saldo visto en el banco con el saldo registrado en Nido
 * para una fecha de referencia y política de movimientos del mismo día.
 * Nunca modifica saldos iniciales, movimientos ni metas, ni sustituye por 0 € cuando falta configuración.
 */
export function computeAccountBalanceCheck(params: {
  account: AccountMovementAccount;
  openingBalance: AccountOpeningBalance | null | undefined;
  bankBalance: number;
  referenceDate: string;
  sameDayMode: BalanceCheckSameDayMode;
  accountMovements: readonly AccountMovement[];
  transactions?: readonly Transaction[];
}): AccountBalanceCheckResult {
  const { account, referenceDate, sameDayMode } = params;
  const opening = sanitizeAccountOpeningBalance(params.openingBalance);
  const accountLabel = account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';

  if (!opening) {
    return {
      status: 'no_opening_balance',
      canCompare: false,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: null,
      nidoBalance: null,
      difference: null,
      absDifference: 0,
      headline: 'No se puede comprobar el saldo todavía',
      detail: `Falta configurar el saldo de partida y su fecha de referencia en ${accountLabel}. Nido no usa 0 € como sustituto.`,
      includedMovementsCount: 0,
    };
  }

  if (!isValidLocalDateISO(referenceDate)) {
    return {
      status: 'invalid_date',
      canCompare: false,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: null,
      nidoBalance: null,
      difference: null,
      absDifference: 0,
      headline: 'Fecha de referencia no válida',
      detail: 'Selecciona una fecha de referencia válida (AAAA-MM-DD) para comparar el saldo.',
      includedMovementsCount: 0,
    };
  }

  if (referenceDate < opening.referenceDate) {
    return {
      status: 'before_opening',
      canCompare: false,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: null,
      nidoBalance: null,
      difference: null,
      absDifference: 0,
      headline: 'Fecha anterior al saldo de partida',
      detail: `El saldo de partida de ${accountLabel} empieza el ${opening.referenceDate}. Elige esa fecha o una posterior para poder comparar.`,
      includedMovementsCount: 0,
    };
  }

  if (
    referenceDate === opening.referenceDate &&
    opening.sameDayPolicy === 'included_in_opening' &&
    sameDayMode === 'exclude_same_day'
  ) {
    return {
      status: 'before_opening',
      canCompare: false,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: null,
      nidoBalance: null,
      difference: null,
      absDifference: 0,
      headline: 'No se puede comparar antes de los movimientos de ese día',
      detail: `El saldo inicial del ${opening.referenceDate} ya incluye las operaciones de ese día. Selecciona «Incluye los movimientos de ese día» o una fecha posterior.`,
      includedMovementsCount: 0,
    };
  }

  const bankBalanceClean = roundCents(Number(params.bankBalance));
  if (!Number.isFinite(bankBalanceClean)) {
    return {
      status: 'invalid_date',
      canCompare: false,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: null,
      nidoBalance: null,
      difference: null,
      absDifference: 0,
      headline: 'Importe no válido',
      detail: 'Introduce el saldo numérico que ves en el banco.',
      includedMovementsCount: 0,
    };
  }

  const isWithinUpperBound = (dateISO: string): boolean => {
    if (!isValidLocalDateISO(dateISO)) return false;
    return sameDayMode === 'include_same_day' ? dateISO <= referenceDate : dateISO < referenceDate;
  };

  let nidoCents = toCents(opening.amount);
  let includedMovementsCount = 0;

  for (const m of params.accountMovements) {
    if (m.account !== account) continue;
    const cents = Math.max(0, toCents(Number(m.amount) || 0));
    if (cents <= 0) continue;
    if (!isDateIncludedAfterOpening(m.date, opening)) continue;
    if (!isWithinUpperBound(m.date)) continue;

    if (m.kind === 'aportacion') {
      nidoCents += cents;
      includedMovementsCount += 1;
    } else if (m.kind === 'retirada') {
      nidoCents -= cents;
      includedMovementsCount += 1;
    }
  }

  if (account === COMMON_ACCOUNT_ID && params.transactions) {
    for (const tx of params.transactions) {
      if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
      if (tx.paidBy !== COMMON_ACCOUNT_ID) continue;
      if (isTransactionPendingChargeConfirmation(tx)) continue;
      const cents = Math.max(0, toCents(Number(tx.amount) || 0));
      if (cents <= 0) continue;
      if (!isDateIncludedAfterOpening(tx.date, opening)) continue;
      if (!isWithinUpperBound(tx.date)) continue;

      nidoCents -= cents;
      includedMovementsCount += 1;
    }
  }

  const bankCents = toCents(bankBalanceClean);
  const diffCents = bankCents - nidoCents;
  const nidoBalance = fromCents(nidoCents);
  const difference = fromCents(diffCents);
  const absDifference = fromCents(Math.abs(diffCents));
  const sameDayPhrase =
    sameDayMode === 'include_same_day'
      ? `incluyendo los movimientos del ${referenceDate}`
      : `antes de los movimientos del ${referenceDate}`;

  if (diffCents === 0) {
    return {
      status: 'match',
      canCompare: true,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: bankBalanceClean,
      nidoBalance,
      difference: 0,
      absDifference: 0,
      headline: 'Coincide',
      detail: `El saldo del banco (${formatEUR(bankBalanceClean)}) coincide con el registrado en Nido (${formatEUR(nidoBalance)}) ${sameDayPhrase}.`,
      includedMovementsCount,
    };
  }

  if (diffCents > 0) {
    return {
      status: 'bank_higher',
      canCompare: true,
      account,
      referenceDate,
      sameDayMode,
      bankBalance: bankBalanceClean,
      nidoBalance,
      difference,
      absDifference,
      headline: `En el banco hay ${formatEUR(absDifference)} más que en Nido`,
      detail: `Banco: ${formatEUR(bankBalanceClean)} · Nido (${sameDayPhrase}): ${formatEUR(nidoBalance)}. Revisa si falta anotar una aportación, un ingreso de otros o si hay un cargo aún no cobrado en el banco.`,
      includedMovementsCount,
    };
  }

  return {
    status: 'bank_lower',
    canCompare: true,
    account,
    referenceDate,
    sameDayMode,
    bankBalance: bankBalanceClean,
    nidoBalance,
    difference,
    absDifference,
    headline: `En el banco hay ${formatEUR(absDifference)} menos que en Nido`,
    detail: `Banco: ${formatEUR(bankBalanceClean)} · Nido (${sameDayPhrase}): ${formatEUR(nidoBalance)}. Revisa si falta registrar un gasto, una retirada o confirmar algún recibo cobrado.`,
    includedMovementsCount,
  };
}

export type MyMonthlyContributionStatus =
  | 'pendiente'
  | 'completado'
  | 'excedido'
  | 'sin_prevision'
  | 'pendiente_sincronizacion';

export interface MyMonthlyAccountContributionRow {
  account: AccountMovementAccount;
  label: string;
  hasForecast: boolean;
  /** Previsión para este miembro en el mes actual, o null si no hay previsión. 0 € es válido. */
  plannedAmount: number | null;
  /** Aportaciones registradas para este miembro en esta cuenta y mes (excluye Otros y retiradas). */
  contributedAmount: number;
  /** Parte confirmada en servidor. */
  confirmedContributedAmount: number;
  /** Parte pendiente de sincronización con el servidor. */
  pendingSyncAmount: number;
  hasPendingSync: boolean;
  /** Importe pendiente positivo respecto a la previsión (nunca negativo). */
  pendingAmount: number;
  /** Importe aportado por encima de la previsión (nunca negativo). */
  excessAmount: number;
  status: MyMonthlyContributionStatus;
  statusLabel: string;
}

export interface MyMonthlyContributionsSummary {
  monthKey: string;
  todayISO: string;
  memberUid: string;
  expenses: MyMonthlyAccountContributionRow;
  savings: MyMonthlyAccountContributionRow;
  rows: [MyMonthlyAccountContributionRow, MyMonthlyAccountContributionRow];
  isEarlyMonth: boolean;
  earlyMonthNotice: string | null;
}

/**
 * Calcula «Mis aportaciones del mes» para la persona autenticada en el mes actual (hora local).
 * - Cuenta común · Gastos: reutiliza `commonAccountRadar` (reglas mixtas por categoría y plantilla).
 * - Cuenta de ahorro: reutiliza `savingsEvaluation` (plan efectivo del mes y reparto vigente).
 * - «Aportado»: suma únicamente movimientos `accountMovements` con `kind === 'aportacion'`,
 *   origen `'member'`, misma cuenta, mismo `monthKey` y `contributorUid === memberUid`
 *   (si la pareja lo anotó a mi nombre, cuenta para mí; nunca incluye «Otros», retiradas,
 *   saldo disponible ni asignación a metas).
 * - Distingue «Sin previsión» de una previsión explícita de 0 €.
 * - Respeta movimientos pendientes de sincronización sin mostrarlos como confirmados.
 */
export function computeMyMonthlyContributions(params: {
  todayISO: string;
  monthKey: string;
  memberUid: string;
  memberAUid: string;
  memberBUid: string;
  hasPartner: boolean;
  effectiveSplitPctA: number;
  commonAccountRadar: CommonAccountRadarResult | null;
  savingsEvaluation: MonthlySavingsPlanEvaluation | null;
  accountMovements: readonly AccountMovement[];
}): MyMonthlyContributionsSummary {
  const {
    todayISO,
    monthKey,
    memberUid,
    memberAUid,
    memberBUid,
    hasPartner,
    effectiveSplitPctA,
    commonAccountRadar,
    savingsEvaluation,
    accountMovements,
  } = params;

  const isMemberA = Boolean(memberAUid) && memberUid === memberAUid;
  const isMemberB = Boolean(memberBUid) && memberUid === memberBUid;

  const buildRow = (
    account: AccountMovementAccount,
    label: string,
    hasForecast: boolean,
    plannedCents: number
  ): MyMonthlyAccountContributionRow => {
    let confirmedCents = 0;
    let pendingSyncCents = 0;

    if (memberUid) {
      for (const m of accountMovements) {
        if (
          m.account !== account ||
          m.kind !== 'aportacion' ||
          resolveAccountMovementOrigin(m) !== 'member' ||
          m.monthKey !== monthKey ||
          m.contributorUid !== memberUid
        ) {
          continue;
        }
        const cents = Math.max(0, toCents(Number(m.amount) || 0));
        if (cents <= 0) continue;
        if (m.pendingSync) {
          pendingSyncCents += cents;
        } else {
          confirmedCents += cents;
        }
      }
    }

    const contributedCents = confirmedCents + pendingSyncCents;
    const hasPendingSync = pendingSyncCents > 0;
    const safePlannedCents = hasForecast ? Math.max(0, plannedCents) : 0;
    const pendingCents = hasForecast ? Math.max(0, safePlannedCents - contributedCents) : 0;
    const excessCents = hasForecast ? Math.max(0, contributedCents - safePlannedCents) : 0;

    let status: MyMonthlyContributionStatus;
    let statusLabel: string;

    if (hasPendingSync) {
      status = 'pendiente_sincronizacion';
      statusLabel =
        hasForecast && pendingCents > 0
          ? `Pendiente de sincronización · te quedarían ${formatEUR(fromCents(pendingCents))}`
          : 'Pendiente de sincronización';
    } else if (!hasForecast) {
      status = 'sin_prevision';
      statusLabel = 'Sin previsión';
    } else if (excessCents > 0) {
      status = 'excedido';
      statusLabel = `Completado · ${formatEUR(fromCents(excessCents))} por encima de lo previsto`;
    } else if (pendingCents === 0) {
      status = 'completado';
      statusLabel = 'Completado';
    } else {
      status = 'pendiente';
      statusLabel = `Te quedan ${formatEUR(fromCents(pendingCents))}`;
    }

    return {
      account,
      label,
      hasForecast,
      plannedAmount: hasForecast ? fromCents(safePlannedCents) : null,
      contributedAmount: fromCents(contributedCents),
      confirmedContributedAmount: fromCents(confirmedCents),
      pendingSyncAmount: fromCents(pendingSyncCents),
      hasPendingSync,
      pendingAmount: fromCents(pendingCents),
      excessAmount: fromCents(excessCents),
      status,
      statusLabel,
    };
  };

  // 1) Cuenta común · Gastos
  const hasExpensesForecast = Boolean(
    commonAccountRadar &&
      (commonAccountRadar.totalMonthlyNeed > 0 ||
        commonAccountRadar.registeredCommonCount > 0 ||
        commonAccountRadar.pendingCommonRecurringItems.length > 0 ||
        commonAccountRadar.plannedVariableRows.some((r) => r.hasExplicitBudget))
  );

  let expensesPlannedCents = 0;
  if (hasExpensesForecast && commonAccountRadar) {
    if (!hasPartner && isMemberA) {
      expensesPlannedCents = toCents(commonAccountRadar.totalMonthlyNeed);
    } else if (isMemberA) {
      expensesPlannedCents = toCents(commonAccountRadar.monthlyShareA);
    } else if (isMemberB) {
      expensesPlannedCents = toCents(commonAccountRadar.monthlyShareB);
    }
  }

  const expenses = buildRow(
    COMMON_ACCOUNT_ID,
    'Cuenta común · Gastos',
    hasExpensesForecast,
    expensesPlannedCents
  );

  // 2) Cuenta de ahorro
  const hasSavingsForecast = Boolean(savingsEvaluation && savingsEvaluation.hasPlan);
  let savingsPlannedCents = 0;
  if (hasSavingsForecast && savingsEvaluation) {
    const targetCents = Math.max(0, toCents(Number(savingsEvaluation.targetAmount) || 0));
    if (!hasPartner && isMemberA) {
      savingsPlannedCents = targetCents;
    } else {
      const splitPctA = clampSplitPct(effectiveSplitPctA, 50);
      const shareACents = Math.round((targetCents * splitPctA) / 100);
      const shareBCents = targetCents - shareACents;
      if (isMemberA) savingsPlannedCents = shareACents;
      else if (isMemberB) savingsPlannedCents = shareBCents;
    }
  }

  const savings = buildRow(
    'ahorro',
    'Cuenta de ahorro',
    hasSavingsForecast,
    savingsPlannedCents
  );

  // 3) Aviso discreto a principio de mes (días 1 a 7 en hora local)
  const dayOfMonth = isValidLocalDateISO(todayISO) ? Number(todayISO.slice(8, 10)) : 0;
  const isEarlyMonth =
    isValidLocalDateISO(todayISO) &&
    todayISO.slice(0, 7) === monthKey &&
    dayOfMonth >= 1 &&
    dayOfMonth <= 7;

  let earlyMonthNotice: string | null = null;
  if (isEarlyMonth) {
    const parts: string[] = [];
    if (expenses.hasForecast && expenses.pendingAmount > 0 && !expenses.hasPendingSync) {
      parts.push(`${formatEUR(expenses.pendingAmount)} para gastos`);
    }
    if (savings.hasForecast && savings.pendingAmount > 0 && !savings.hasPendingSync) {
      parts.push(`${formatEUR(savings.pendingAmount)} para ahorro`);
    }
    if (parts.length === 2) {
      earlyMonthNotice = `Te quedan ${parts[0]} y ${parts[1]}`;
    } else if (parts.length === 1) {
      earlyMonthNotice = `Te quedan ${parts[0]}`;
    }
  }

  return {
    monthKey,
    todayISO,
    memberUid,
    expenses,
    savings,
    rows: [expenses, savings],
    isEarlyMonth,
    earlyMonthNotice,
  };
}

export interface ContributionEditOpeningImpact {
  /** True si la edición cambia si el movimiento queda antes o después del saldo de partida de alguna cuenta. */
  crossesOpeningBoundary: boolean;
  /** True si cambia de cuenta (Cuenta común <-> Cuenta de ahorro). */
  changesAccount: boolean;
  severity: 'none' | 'info' | 'warning';
  message: string | null;
}

/**
 * Evalúa antes de confirmar una edición de aportación si el cambio de fecha o de cuenta
 * hace que el movimiento pase a quedar antes o después del saldo de partida configurado.
 * Nunca modifica ningún saldo de partida para compensarlo.
 */
export function evaluateContributionEditOpeningImpact(params: {
  original: Pick<AccountMovement, 'account' | 'date' | 'amount'>;
  next: { account: AccountMovementAccount; date: string; amount: number };
  commonOpeningBalance: AccountOpeningBalance | null | undefined;
  savingsOpeningBalance: AccountOpeningBalance | null | undefined;
}): ContributionEditOpeningImpact {
  const { original, next } = params;
  const commonOpening = sanitizeAccountOpeningBalance(params.commonOpeningBalance);
  const savingsOpening = sanitizeAccountOpeningBalance(params.savingsOpeningBalance);

  if (!isValidLocalDateISO(original.date) || !isValidLocalDateISO(next.date)) {
    return {
      crossesOpeningBoundary: false,
      changesAccount: original.account !== next.account,
      severity: 'none',
      message: null,
    };
  }

  const labelFor = (acc: AccountMovementAccount) =>
    acc === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
  const openingFor = (acc: AccountMovementAccount) =>
    acc === COMMON_ACCOUNT_ID ? commonOpening : savingsOpening;

  const origOpening = openingFor(original.account);
  const nextOpening = openingFor(next.account);
  const wasIncludedInOrig = Boolean(
    origOpening && isDateIncludedAfterOpening(original.date, origOpening)
  );
  const willBeIncludedInNext = Boolean(
    nextOpening && isDateIncludedAfterOpening(next.date, nextOpening)
  );
  const nextAmt = Number.isFinite(next.amount) && next.amount > 0 ? roundCents(next.amount) : original.amount;

  // Caso 1: misma cuenta, cambia si queda antes o después del saldo de partida
  if (original.account === next.account) {
    if (!origOpening) {
      return { crossesOpeningBoundary: false, changesAccount: false, severity: 'none', message: null };
    }
    const accLabel = labelFor(original.account);
    if (wasIncludedInOrig && !willBeIncludedInNext) {
      return {
        crossesOpeningBoundary: true,
        changesAccount: false,
        severity: 'warning',
        message: `Con la nueva fecha (${next.date}), esta aportación queda antes del saldo de partida de ${accLabel} (${origOpening.referenceDate}): dejará de sumarse al saldo calculado (−${formatEUR(original.amount)}). Nido no modificará el saldo de partida.`,
      };
    }
    if (!wasIncludedInOrig && willBeIncludedInNext) {
      return {
        crossesOpeningBoundary: true,
        changesAccount: false,
        severity: 'warning',
        message: `Antes esta aportación quedaba fuera del saldo calculado de ${accLabel} (referencia ${origOpening.referenceDate}). Con la fecha ${next.date} pasará a sumarse al saldo calculado (+${formatEUR(nextAmt)}). Nido no modificará el saldo de partida.`,
      };
    }
    return { crossesOpeningBoundary: false, changesAccount: false, severity: 'none', message: null };
  }

  // Caso 2: cambio de cuenta destino (Cuenta común <-> Cuenta de ahorro)
  const origLabel = labelFor(original.account);
  const nextLabel = labelFor(next.account);

  if (wasIncludedInOrig && !willBeIncludedInNext) {
    const destReason = nextOpening
      ? `queda antes del saldo de partida de ${nextLabel} (${nextOpening.referenceDate}) y no se sumará a su saldo calculado`
      : `${nextLabel} no tiene saldo de partida configurado todavía`;
    return {
      crossesOpeningBoundary: Boolean(nextOpening),
      changesAccount: true,
      severity: 'warning',
      message: `Al moverla de ${origLabel} a ${nextLabel}, dejará de contar en el saldo calculado de ${origLabel} (−${formatEUR(original.amount)}) y ${destReason}. Nido no modificará ningún saldo de partida.`,
    };
  }

  if (!wasIncludedInOrig && willBeIncludedInNext) {
    const origReason = origOpening
      ? `antes quedaba fuera del saldo calculado de ${origLabel} (referencia ${origOpening.referenceDate})`
      : `${origLabel} no tenía saldo de partida configurado`;
    return {
      crossesOpeningBoundary: Boolean(origOpening),
      changesAccount: true,
      severity: 'warning',
      message: `Esta aportación ${origReason}, pero al moverla a ${nextLabel} con fecha ${next.date} pasará a sumarse a su saldo calculado (+${formatEUR(nextAmt)}). Nido no modificará ningún saldo de partida.`,
    };
  }

  if (wasIncludedInOrig && willBeIncludedInNext) {
    return {
      crossesOpeningBoundary: false,
      changesAccount: true,
      severity: 'info',
      message: `Dejará de contar en ${origLabel} (−${formatEUR(original.amount)}) y contará una sola vez en ${nextLabel} (+${formatEUR(nextAmt)}).`,
    };
  }

  return {
    crossesOpeningBoundary: false,
    changesAccount: true,
    severity: 'info',
    message: `Se moverá de ${origLabel} a ${nextLabel} manteniendo su mismo registro (no se duplicará).`,
  };
}


