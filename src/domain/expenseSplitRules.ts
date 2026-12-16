import {
  SYSTEM_EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseSplitRuleType,
  type HouseholdExpenseSplitRules,
  type HouseholdIncomeConfig,
  type HouseholdSettings,
  type RecurringExpense,
  type RecurringSplitRule,
} from '../types/nido';
import { clampSplitPct } from './finance';
import { resolveEffectiveMonthlyIncomes } from './incomeProfile';

/** ID estable de la categoría Alquiler (nunca identificar por etiqueta visible). */
export const RENT_CATEGORY_ID = 'alquiler' as const;

export const MAX_EXPENSE_SPLIT_RULE_CATEGORIES = 80;

const SYSTEM_EXPENSE_CAT_SET = new Set<string>(SYSTEM_EXPENSE_CATEGORIES);
const CUSTOM_CAT_ID_RE = /^cat_[a-z0-9_]{2,48}$/;

export function isValidExpenseSplitRuleCategoryId(categoryId: string): boolean {
  return SYSTEM_EXPENSE_CAT_SET.has(categoryId) || CUSTOM_CAT_ID_RE.test(categoryId);
}

export function sanitizeExpenseSplitRuleType(raw: unknown): ExpenseSplitRuleType | null {
  if (raw === 'equal' || raw === 'income') return raw;
  return null;
}

export function sanitizeRecurringSplitRule(raw: unknown): RecurringSplitRule | null {
  if (raw === 'category' || raw === 'equal' || raw === 'income') return raw;
  return null;
}

export function sanitizeHouseholdExpenseSplitRules(
  raw: unknown
): HouseholdExpenseSplitRules | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const defaultRule = sanitizeExpenseSplitRuleType(r.defaultRule);
  if (!defaultRule) return null;

  const byCategory: Record<string, ExpenseSplitRuleType> = {};
  if (r.byCategory && typeof r.byCategory === 'object' && !Array.isArray(r.byCategory)) {
    const entries = Object.entries(r.byCategory as Record<string, unknown>);
    for (const [catId, ruleRaw] of entries) {
      if (Object.keys(byCategory).length >= MAX_EXPENSE_SPLIT_RULE_CATEGORIES) break;
      const cleanCat = catId.trim();
      if (!isValidExpenseSplitRuleCategoryId(cleanCat)) continue;
      const cleanRule = sanitizeExpenseSplitRuleType(ruleRaw);
      if (!cleanRule) continue;
      byCategory[cleanCat] = cleanRule;
    }
  }

  return {
    defaultRule,
    byCategory,
    updatedBy: typeof r.updatedBy === 'string' ? r.updatedBy.slice(0, 128) : '',
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt.slice(0, 64) : '',
  };
}

export interface SalarySplitInfo {
  incomeA: number;
  incomeB: number;
  totalIncome: number;
  hasValidSalaries: boolean;
  pctA: number | null;
  pctB: number | null;
}

/**
 * Calcula el porcentaje «Según salarios» estrictamente a partir de los ingresos mensuales
 * equivalentes efectivos (Rápido o Detallado), nunca desde `settings.presetA`.
 * Si no hay ingresos configurados (suma <= 0), devuelve `hasValidSalaries: false` y `pctA: null`
 * para que la UI avise explícitamente en lugar de fingir un 50/50 silencioso.
 */
export function computeSalarySplitInfo(
  settings: Pick<HouseholdSettings, 'incomeA' | 'incomeB'> | null | undefined,
  incomeConfig?: HouseholdIncomeConfig | null
): SalarySplitInfo {
  const safeSettings = {
    incomeA: Number(settings?.incomeA) || 0,
    incomeB: Number(settings?.incomeB) || 0,
  };
  const { incomeA, incomeB } = resolveEffectiveMonthlyIncomes(safeSettings, incomeConfig);
  const totalIncome = Math.round((incomeA + incomeB) * 100) / 100;
  if (totalIncome <= 0) {
    return {
      incomeA,
      incomeB,
      totalIncome: 0,
      hasValidSalaries: false,
      pctA: null,
      pctB: null,
    };
  }
  const pctA = clampSplitPct(Math.round((incomeA / totalIncome) * 1000) / 10, 50);
  const pctB = Math.round((100 - pctA) * 10) / 10;
  return {
    incomeA,
    incomeB,
    totalIncome,
    hasValidSalaries: true,
    pctA,
    pctB,
  };
}

export function formatSplitPair(pctA: number): string {
  const a = clampSplitPct(pctA, 50);
  const b = Math.round((100 - a) * 10) / 10;
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
  return `${fmt(a)}/${fmt(b)}`;
}

export type ResolvedExpenseSplitSource =
  | 'explicit'
  | 'template_override'
  | 'template_rule'
  | 'category_rule'
  | 'default_rule'
  | 'legacy_household_default';

export interface ResolvedExpenseSplit {
  splitPctA: number;
  splitPctB: number;
  source: ResolvedExpenseSplitSource;
  appliedRule: ExpenseSplitRuleType | null;
  missingSalaryData: boolean;
  /** Etiqueta breve para mostrar junto al importe o partida (ej. "Según salarios (60/40)"). */
  shortLabel: string;
  /** Explicación completa del origen de la regla. */
  detailLabel: string;
}

export function resolveExpenseSplit(params: {
  categoryId: ExpenseCategory;
  explicitSplitPctA?: number | null;
  recurring?: Pick<RecurringExpense, 'splitRule' | 'splitOverride'> | null;
  expenseSplitRules?: HouseholdExpenseSplitRules | null;
  settings?: Pick<HouseholdSettings, 'incomeA' | 'incomeB'> | null;
  incomeConfig?: HouseholdIncomeConfig | null;
  /** Porcentaje de respaldo para hogares que aún no han configurado `expenseSplitRules`. */
  fallbackHouseholdSplitPctA?: number;
}): ResolvedExpenseSplit {
  const fallbackPct = clampSplitPct(params.fallbackHouseholdSplitPctA ?? 50, 50);
  const salaryInfo = computeSalarySplitInfo(params.settings, params.incomeConfig);

  const buildFromRule = (
    rule: ExpenseSplitRuleType,
    source: 'template_rule' | 'category_rule' | 'default_rule'
  ): ResolvedExpenseSplit => {
    const originSuffix =
      source === 'template_rule'
        ? 'excepción de plantilla'
        : source === 'category_rule'
          ? 'regla de categoría'
          : 'regla general de gastos';

    if (rule === 'equal') {
      return {
        splitPctA: 50,
        splitPctB: 50,
        source,
        appliedRule: 'equal',
        missingSalaryData: false,
        shortLabel: 'A medias (50/50)',
        detailLabel: `A medias (50/50) · ${originSuffix}`,
      };
    }

    if (salaryInfo.hasValidSalaries && salaryInfo.pctA !== null && salaryInfo.pctB !== null) {
      const pair = formatSplitPair(salaryInfo.pctA);
      return {
        splitPctA: salaryInfo.pctA,
        splitPctB: salaryInfo.pctB,
        source,
        appliedRule: 'income',
        missingSalaryData: false,
        shortLabel: `Según salarios (${pair})`,
        detailLabel: `Según salarios (${pair}) · ${originSuffix}`,
      };
    }

    // Sin ingresos configurados: nunca fingir silenciosamente que 50/50 es el reparto por salarios.
    return {
      splitPctA: 50,
      splitPctB: 50,
      source,
      appliedRule: 'income',
      missingSalaryData: true,
      shortLabel: 'Según salarios (sin ingresos)',
      detailLabel: `Según salarios pendiente de configurar ingresos · ${originSuffix}`,
    };
  };

  // 1. Reparto explícito elegido en el gasto concreto
  if (
    typeof params.explicitSplitPctA === 'number' &&
    Number.isFinite(params.explicitSplitPctA)
  ) {
    const pctA = clampSplitPct(params.explicitSplitPctA, 50);
    const pctB = Math.round((100 - pctA) * 10) / 10;
    const pair = formatSplitPair(pctA);
    return {
      splitPctA: pctA,
      splitPctB: pctB,
      source: 'explicit',
      appliedRule: null,
      missingSalaryData: false,
      shortLabel: `Personalizado (${pair})`,
      detailLabel: `Reparto elegido en este gasto (${pair})`,
    };
  }

  // 2. Excepción guardada en la plantilla recurrente
  if (params.recurring) {
    // 2a. Reparto numérico legado (respetando 0 como valor válido)
    if (
      typeof params.recurring.splitOverride === 'number' &&
      Number.isFinite(params.recurring.splitOverride)
    ) {
      const pctA = clampSplitPct(params.recurring.splitOverride, 50);
      const pctB = Math.round((100 - pctA) * 10) / 10;
      const pair = formatSplitPair(pctA);
      return {
        splitPctA: pctA,
        splitPctB: pctB,
        source: 'template_override',
        appliedRule: null,
        missingSalaryData: false,
        shortLabel: `Plantilla (${pair})`,
        detailLabel: `Reparto personalizado de la plantilla (${pair})`,
      };
    }

    // 2b. Regla explícita de plantilla ('equal' | 'income'); 'category' o null sigue a categoría
    const recRule = sanitizeRecurringSplitRule(params.recurring.splitRule);
    if (recRule === 'equal' || recRule === 'income') {
      return buildFromRule(recRule, 'template_rule');
    }
  }

  // 3. Regla de categoría (si existen reglas de gasto configuradas)
  const rules = params.expenseSplitRules ?? null;
  if (rules) {
    const catRule = sanitizeExpenseSplitRuleType(rules.byCategory?.[params.categoryId]);
    if (catRule) {
      return buildFromRule(catRule, 'category_rule');
    }
    // 4. Regla general de gastos
    const defRule = sanitizeExpenseSplitRuleType(rules.defaultRule);
    if (defRule) {
      return buildFromRule(defRule, 'default_rule');
    }
  }

  // Compatibilidad retroactiva: hogar sin `expenseSplitRules` configuradas
  const pctA = fallbackPct;
  const pctB = Math.round((100 - pctA) * 10) / 10;
  const pair = formatSplitPair(pctA);
  return {
    splitPctA: pctA,
    splitPctB: pctB,
    source: 'legacy_household_default',
    appliedRule: null,
    missingSalaryData: false,
    shortLabel: `Reparto del hogar (${pair})`,
    detailLabel: `Reparto actual del hogar (${pair})`,
  };
}

export interface RentPresetPreview {
  proposedDefaultRule: ExpenseSplitRuleType;
  proposedByCategory: Record<string, ExpenseSplitRuleType>;
  willChangeDefault: boolean;
  willChangeRent: boolean;
  preservedExceptions: Array<{ categoryId: string; rule: ExpenseSplitRuleType }>;
  missingSalaryData: boolean;
  summaryLines: string[];
}

/**
 * Construye una previsualización segura para la configuración rápida
 * «Alquiler según salarios y resto a medias»:
 * - Fija `defaultRule = 'equal'` y `byCategory['alquiler'] = 'income'` (por ID estable).
 * - Conserva cualquier otra excepción de categoría que la pareja ya tuviera guardada.
 * - Nunca escribe ni muta nada automáticamente; requiere confirmación explícita del usuario.
 */
export function buildRentByIncomePresetPreview(
  currentRules: HouseholdExpenseSplitRules | null | undefined,
  salaryInfo: SalarySplitInfo
): RentPresetPreview {
  const existingByCat = currentRules?.byCategory ?? {};
  const proposedByCategory: Record<string, ExpenseSplitRuleType> = {};
  const preservedExceptions: Array<{ categoryId: string; rule: ExpenseSplitRuleType }> = [];

  for (const [catId, rule] of Object.entries(existingByCat)) {
    const cleanRule = sanitizeExpenseSplitRuleType(rule);
    if (!cleanRule || !isValidExpenseSplitRuleCategoryId(catId)) continue;
    if (catId === RENT_CATEGORY_ID) continue;
    proposedByCategory[catId] = cleanRule;
    preservedExceptions.push({ categoryId: catId, rule: cleanRule });
  }

  proposedByCategory[RENT_CATEGORY_ID] = 'income';

  const willChangeDefault = currentRules?.defaultRule !== 'equal';
  const willChangeRent = currentRules?.byCategory?.[RENT_CATEGORY_ID] !== 'income';

  const salaryLabel =
    salaryInfo.hasValidSalaries && salaryInfo.pctA !== null
      ? `Según salarios (${formatSplitPair(salaryInfo.pctA)})`
      : 'Según salarios (pendiente de configurar ingresos)';

  const summaryLines = [
    `Regla general de gastos: A medias (50/50).`,
    `Excepción para Alquiler: ${salaryLabel}.`,
    'El ahorro mantiene su reparto habitual según ingresos y no cambia.',
    'Solo afecta a gastos nuevos y previsiones; los movimientos ya registrados no cambian.',
  ];

  if (preservedExceptions.length > 0) {
    summaryLines.push(
      `Se conservarán ${preservedExceptions.length} ${preservedExceptions.length === 1 ? 'excepción de categoría que ya teníais' : 'excepciones de categorías que ya teníais'}.`
    );
  }

  return {
    proposedDefaultRule: 'equal',
    proposedByCategory,
    willChangeDefault,
    willChangeRent,
    preservedExceptions,
    missingSalaryData: !salaryInfo.hasValidSalaries,
    summaryLines,
  };
}

export type SimpleExpenseSplitOverride = 'category' | 'equal' | 'income';

export interface SimpleSharedSplitPresentation {
  heading: string;
  secondaryText: string | null;
}

/**
 * Resuelve el texto visible de la tarjeta «Compartido» en el asistente de «Añadir gasto» (Modo Sencillo).
 * - Con «Regla de categoría»: solo muestra «Compartido» y oculta la línea secundaria de nombres y porcentajes
 *   (sin revelar 50/50 ni la proporción salarial).
 * - Con elección explícita («A medias» o «Según salarios»): indica la elección hecha solo para este gasto.
 * No altera el cálculo ni el porcentaje guardado.
 */
export function resolveSimpleSharedSplitPresentation(input: {
  overrideRule: SimpleExpenseSplitOverride;
  effectiveSplitPctA: number;
  shortNameA: string;
  shortNameB: string;
  missingSalaryData: boolean;
}): SimpleSharedSplitPresentation {
  if (input.overrideRule === 'category') {
    return {
      heading: 'Compartido',
      secondaryText: null,
    };
  }
  const pctA = clampSplitPct(input.effectiveSplitPctA, 50);
  const pctB = Math.round((100 - pctA) * 10) / 10;
  if (input.overrideRule === 'equal') {
    return {
      heading: 'Compartido · A medias',
      secondaryText: `Ajustado solo para este gasto (${input.shortNameA} 50% · ${input.shortNameB} 50%).`,
    };
  }
  return {
    heading: 'Compartido · Según salarios',
    secondaryText: input.missingSalaryData
      ? 'Ajustado solo para este gasto (sin ingresos guardados, se aplica 50/50).'
      : `Ajustado solo para este gasto (${input.shortNameA} ${pctA}% · ${input.shortNameB} ${pctB}%).`,
  };
}

