import type { CategoryRegistry } from './categories';
import { computeCommonAccountRadar } from './commonAccountRadar';
import {
  clampSplitPct,
  computeGoalProgress,
  formatDateES,
  formatEUR,
  formatMonthLabelES,
  roundCents,
  shiftMonthKey,
} from './finance';
import { computeMonthlyInsights, formatEURCompact } from './monthlyInsights';
import { computeMonthlyPlanSummary } from './monthlyPlanning';
import {
  computeMonthlyHouseholdContributions,
  evaluateMonthlySavingsPlan,
  resolveEffectiveMonthSavingsPlan,
} from './savingsPlan';
import {
  COMMON_ACCOUNT_ID,
  type CommonAccountManualBalance,
  type ExpenseCategory,
  type GoalMovement,
  type HabitualSavingsPlan,
  type HouseholdExpenseSplitRules,
  type HouseholdIncomeConfig,
  type HouseholdSettings,
  type MonthlyBudget,
  type MonthlySavingsPlan,
  type RecurringExpense,
  type SavingsGoal,
  type Transaction,
} from '../types/nido';

// ─── INTENCIONES PERMITIDAS (SOLO LECTURA · MODO RÁPIDO) ─────────────────────

export type AskNidoIntentId =
  | 'monthly_contributions'
  | 'top_category_increase'
  | 'savings_goal_status'
  | 'category_spend_and_budget'
  | 'category_budget_remaining'
  | 'category_vs_prev_month'
  | 'person_paid'
  | 'person_share'
  | 'pending_recurring_bills'
  | 'month_summary'
  | 'unknown';

export type AskNidoEngineMode = 'fast';
export type AskNidoPersonTarget = 'self' | 'partner' | 'common';
export type AskNidoResponseKind = 'answer' | 'clarification' | 'no_data' | 'unsupported';

export type AskNidoAction =
  | { type: 'scroll_common_account'; monthKey?: string; label: string }
  | { type: 'open_ahorros'; label: string }
  | { type: 'filter_category'; categoryId: string; monthKey: string; label: string }
  | {
      type: 'filter_transactions';
      monthKey: string;
      categoryId?: string;
      payerId?: string;
      label: string;
    }
  | { type: 'open_budget'; monthKey: string; label: string }
  | { type: 'scroll_templates'; monthKey?: string; label: string }
  | { type: 'jump_to_month'; monthKey: string; label: string };

export interface AskNidoQueryOverride {
  intent?: AskNidoIntentId;
  categoryId?: string;
  goalId?: string;
  monthKey?: string;
  personTarget?: AskNidoPersonTarget;
}

export interface AskNidoClarificationOption {
  label: string;
  override: AskNidoQueryOverride;
}

export interface AskNidoMetricBadge {
  label: string;
  value: string;
  kind: 'registrado' | 'previsto' | 'aportado' | 'pendiente' | 'info';
}

export interface AskNidoResponse {
  kind: AskNidoResponseKind;
  intent: AskNidoIntentId;
  engineUsed: AskNidoEngineMode;
  periodMonthKey: string;
  periodLabel: string;
  headline: string;
  lines: string[];
  badges: AskNidoMetricBadge[];
  actions: AskNidoAction[];
  clarificationOptions?: AskNidoClarificationOption[];
}

export interface AskNidoPeriodParam {
  monthKey: string;
  label: string;
  source: 'explicit' | 'selected_default';
}

export interface AskNidoCategoryResolution {
  status: 'matched' | 'ambiguous' | 'none';
  categoryId?: string;
  categoryLabel?: string;
  candidates?: Array<{ id: string; label: string }>;
}

export interface AskNidoGoalResolution {
  status: 'matched' | 'ambiguous' | 'not_found' | 'none';
  goalId?: string;
  goalName?: string;
  candidates?: Array<{ id: string; name: string }>;
}

export interface AskNidoSelectableCategory {
  id: string;
  label: string;
  isCustom: boolean;
  archived: boolean;
}

export interface AskNidoExecutionContext {
  question: string;
  selectedMonthKey: string;
  todayISO: string;
  viewerIsMemberA: boolean;
  memberAUid: string;
  memberBUid: string;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  effectiveSplitPctA: number;
  /** Solo movimientos compartidos (gastos privados se filtran defensivamente aquí también). */
  sharedTransactionsByMonth: ReadonlyMap<string, readonly Transaction[]>;
  hasSharedHistoryLoaded: boolean;
  closedMonthKeys: ReadonlySet<string>;
  recurring: readonly RecurringExpense[];
  budgetForMonth: (monthKey: string) => MonthlyBudget | null;
  plannedCommonCategoryIds: readonly string[];
  manualBalance: CommonAccountManualBalance | null;
  categoryRegistry: CategoryRegistry;
  expenseSplitRules: HouseholdExpenseSplitRules | null;
  settings: HouseholdSettings | null;
  incomeConfig: HouseholdIncomeConfig | null;
  goals: readonly SavingsGoal[];
  goalMovements: readonly GoalMovement[];
  savingsPlanForMonth: (monthKey: string) => MonthlySavingsPlan | null;
  habitualSavingsPlan: HabitualSavingsPlan | null;
  explicitOverride?: AskNidoQueryOverride | null;
}

export const ASK_NIDO_EXAMPLE_QUESTIONS: readonly string[] = [
  '¿Cuánto tengo previsto aportar para gastos y para ahorro este mes?',
  '¿Qué categoría explica la mayor subida respecto al mes anterior?',
  '¿Cómo va el colchón y qué queda por aportar este mes?',
];

export const GEMINI_WEB_URL = 'https://gemini.google.com/app';

// ─── RETIRADA SEGURA DEL MODELO LOCAL EXPERIMENTAL ───────────────────────────

const RETIRED_LOCAL_MODEL_PREF_KEYS: readonly string[] = [
  'nido_ask_engine_mode',
  'nido_ask_nido_engine',
  'nido_local_model_mode',
  'nido_local_model_enabled',
];

/**
 * Identifica exclusivamente cachés propias del modelo local experimental retirado
 * (Transformers.js / ONNX Runtime). Nunca coincide con Workbox, el catálogo ni datos de Nido.
 */
export function isRetiredLocalModelCacheName(cacheName: string): boolean {
  const normalized = cacheName.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === 'transformers-cache' || normalized === 'transformers-meta') return true;
  if (/^transformers[-_]/.test(normalized)) return true;
  if (/^onnx[-_]?runtime/.test(normalized)) return true;
  return false;
}

/**
 * Limpia de forma segura preferencias obsoletas y cachés del modelo local retirado
 * sin tocar la caché offline de Nido, el catálogo de Mercadona ni los datos del hogar.
 */
export async function cleanupRetiredLocalModelArtifacts(): Promise<{
  removedPrefs: string[];
  removedCaches: string[];
}> {
  const removedPrefs: string[] = [];
  const removedCaches: string[] = [];

  if (typeof window !== 'undefined') {
    try {
      for (const key of RETIRED_LOCAL_MODEL_PREF_KEYS) {
        if (window.localStorage.getItem(key) !== null) {
          window.localStorage.removeItem(key);
          removedPrefs.push(key);
        }
      }
    } catch {
      // Ignorar errores de almacenamiento restringido
    }

    if (typeof window.caches !== 'undefined' && typeof window.caches.keys === 'function') {
      try {
        const names = await window.caches.keys();
        for (const name of names) {
          if (isRetiredLocalModelCacheName(name)) {
            const deleted = await window.caches.delete(name);
            if (deleted) removedCaches.push(name);
          }
        }
      } catch {
        // Ignorar si Cache Storage no está disponible
      }
    }
  }

  return { removedPrefs, removedCaches };
}

// ─── NORMALIZACIÓN Y EXTRACCIÓN DETERMINISTA DE PARÁMETROS ───────────────────

export function normalizeSpanishText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()«»"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SPANISH_MONTHS: ReadonlyArray<{ names: string[]; monthNum: number }> = [
  { names: ['enero', 'ene'], monthNum: 1 },
  { names: ['febrero', 'feb'], monthNum: 2 },
  { names: ['marzo', 'mar'], monthNum: 3 },
  { names: ['abril', 'abr'], monthNum: 4 },
  { names: ['mayo', 'may'], monthNum: 5 },
  { names: ['junio', 'jun'], monthNum: 6 },
  { names: ['julio', 'jul'], monthNum: 7 },
  { names: ['agosto', 'ago'], monthNum: 8 },
  { names: ['septiembre', 'setiembre', 'sep', 'sept'], monthNum: 9 },
  { names: ['octubre', 'oct'], monthNum: 10 },
  { names: ['noviembre', 'nov'], monthNum: 11 },
  { names: ['diciembre', 'dic'], monthNum: 12 },
];

export function extractPeriodFromQuestion(
  question: string,
  selectedMonthKey: string,
  todayISO: string
): AskNidoPeriodParam {
  const norm = normalizeSpanishText(question);
  const currentMonthKey = todayISO.slice(0, 7);

  // 1) Formato explícito YYYY-MM
  const isoMatch = norm.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (isoMatch) {
    const mk = `${isoMatch[1]}-${isoMatch[2]}`;
    return { monthKey: mk, label: formatMonthLabelES(mk), source: 'explicit' };
  }

  // 2) Expresiones relativas (evitando disparar "mes pasado/anterior" cuando compara "frente al / comparado con el mes pasado")
  const isComparisonRefOnly =
    /\b(respecto|frente|comparad[oa]|vs|contra)\s+(?:con\s+el\s+|al?\s+|el\s+)?mes\s+(anterior|pasado)\b/.test(
      norm
    );

  if (/\b(este\s+mes|mes\s+actual|mes\s+en\s+curso)\b/.test(norm)) {
    return {
      monthKey: selectedMonthKey,
      label: formatMonthLabelES(selectedMonthKey),
      source: 'selected_default',
    };
  }

  if (!isComparisonRefOnly && /\b(mes\s+pasado|mes\s+anterior|ultimo\s+mes)\b/.test(norm)) {
    const mk = shiftMonthKey(selectedMonthKey, -1);
    return { monthKey: mk, label: formatMonthLabelES(mk), source: 'explicit' };
  }

  if (/\b(proximo\s+mes|mes\s+que\s+viene|mes\s+siguiente)\b/.test(norm)) {
    const mk = shiftMonthKey(selectedMonthKey, 1);
    return { monthKey: mk, label: formatMonthLabelES(mk), source: 'explicit' };
  }

  // 3) Nombre de mes en español (con o sin año explícito)
  for (const m of SPANISH_MONTHS) {
    for (const name of m.names) {
      const re = new RegExp(`\\b${name}(?:\\s+(?:de\\s+)?(20\\d{2}))?\\b`);
      const match = norm.match(re);
      if (match) {
        const year = match[1] ? Number(match[1]) : Number(currentMonthKey.slice(0, 4));
        const mk = `${year}-${String(m.monthNum).padStart(2, '0')}`;
        return { monthKey: mk, label: formatMonthLabelES(mk), source: 'explicit' };
      }
    }
  }

  return {
    monthKey: selectedMonthKey,
    label: formatMonthLabelES(selectedMonthKey),
    source: 'selected_default',
  };
}

const SYSTEM_CATEGORY_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  alquiler: ['alquiler', 'hipoteca', 'renta', 'piso'],
  supermercado: ['supermercado', 'super', 'mercadona', 'compra', 'comida', 'alimentacion'],
  luz: ['luz', 'electricidad', 'factura de la luz'],
  agua: ['agua'],
  gas: ['gas', 'calefaccion'],
  internet: ['internet', 'fibra', 'wifi'],
  movil: ['movil', 'telefono'],
  suscripciones: ['suscripcion', 'suscripciones', 'netflix', 'spotify'],
  comunidad: ['comunidad', 'escalera'],
  seguros: ['seguro', 'seguros'],
  transporte: ['transporte', 'gasolina', 'coche', 'metro', 'bus', 'peaje', 'parking'],
  ocio: ['ocio', 'salidas', 'restaurante', 'restaurantes', 'cenar', 'cenas', 'bares', 'cine'],
  otros: ['otros'],
};

const STOP_WORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'en', 'y', 'o', 'a', 'al', 'por', 'para',
  'con', 'sin', 'sobre', 'este', 'esta', 'ese', 'esa', 'mes', 'ano', 'cuanto', 'cuanta', 'como',
  'que', 'cual', 'cuales', 'va', 'van', 'llevamos', 'llevo', 'gastado', 'gasto', 'gastos',
  'pagado', 'pago', 'pagos', 'corresponde', 'asumir', 'presupuesto', 'previsto', 'aportar',
  'ahorro', 'queda', 'quedan', 'subida', 'categoria', 'meta', 'metas', 'respecto', 'anterior',
  'pasado', 'actual', 'mi', 'mis', 'nuestro', 'nuestra', 'mas', 'menos', 'hemos', 'tenemos',
  'tengo', 'hay', 'pendiente', 'pendientes', 'recibo', 'recibos', 'cambiado', 'cambio',
]);

function extractMeaningfulTokens(text: string): string[] {
  return normalizeSpanishText(text)
    .split(' ')
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok));
}

/**
 * Devuelve las categorías seleccionables en los accesos compactos:
 * - Todas las categorías activas del sistema y personalizadas (sin liquidación).
 * - Las categorías archivadas que tengan movimientos compartidos en el periodo o historial disponible.
 */
export function getAskNidoSelectableCategories(
  categoryRegistry: CategoryRegistry,
  transactionsInContext: readonly Transaction[]
): AskNidoSelectableCategory[] {
  const usedCatIds = new Set<string>();
  for (const tx of transactionsInContext) {
    if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
    usedCatIds.add(tx.category);
  }

  const list: AskNidoSelectableCategory[] = [];
  const seen = new Set<string>();

  for (const cat of categoryRegistry.allKnownCategories) {
    if (cat.id === 'liquidacion') continue;
    if (cat.archived && !usedCatIds.has(cat.id)) continue;
    seen.add(cat.id);
    list.push({
      id: cat.id,
      label: cat.label,
      isCustom: !cat.isSystem,
      archived: cat.archived,
    });
  }

  // Categorías heredadas o archivadas presentes en movimientos que no estuvieran ya en la lista
  for (const catId of usedCatIds) {
    if (seen.has(catId)) continue;
    const meta = categoryRegistry.getMeta(catId);
    if (meta.isSettlement) continue;
    seen.add(catId);
    list.push({
      id: meta.id,
      label: meta.label,
      isCustom: !meta.isSystem,
      archived: meta.archived || meta.isUnknown,
    });
  }

  return list;
}

export function extractCategoryFromQuestion(
  question: string,
  categoryRegistry: CategoryRegistry,
  explicitCategoryId?: string
): AskNidoCategoryResolution {
  if (explicitCategoryId) {
    const meta = categoryRegistry.getMeta(explicitCategoryId);
    return {
      status: 'matched',
      categoryId: meta.id,
      categoryLabel: meta.label,
    };
  }

  const norm = normalizeSpanishText(question);
  const allCats = categoryRegistry.allKnownCategories.filter((c) => c.id !== 'liquidacion');

  const exactMatches: Array<{ id: string; label: string; score: number }> = [];
  const partialMatches: Array<{ id: string; label: string; score: number }> = [];

  for (const cat of allCats) {
    const normLabel = normalizeSpanishText(cat.label);
    const labelRe = new RegExp(`\\b${escapeRegExp(normLabel)}\\b`);
    if (normLabel.length >= 3 && labelRe.test(norm)) {
      exactMatches.push({ id: cat.id, label: cat.label, score: 100 + normLabel.length });
      continue;
    }

    const synonyms = SYSTEM_CATEGORY_SYNONYMS[cat.id] ?? [];
    let matchedSyn = false;
    for (const syn of synonyms) {
      const synRe = new RegExp(`\\b${escapeRegExp(syn)}\\b`);
      if (synRe.test(norm)) {
        exactMatches.push({ id: cat.id, label: cat.label, score: 85 + syn.length });
        matchedSyn = true;
        break;
      }
    }
    if (matchedSyn) continue;

    // Solo flexión plural (-s/-es) para evitar falsos positivos como "gas" -> "gastado".
    const catTokens = extractMeaningfulTokens(cat.label);
    if (catTokens.length > 0) {
      const matchedTokens = catTokens.filter((tok) =>
        new RegExp(`\\b${escapeRegExp(tok)}(?:e?s)?\\b`).test(norm)
      );
      if (matchedTokens.length > 0) {
        partialMatches.push({
          id: cat.id,
          label: cat.label,
          score: 50 + matchedTokens.length * 15,
        });
      }
    }
  }

  const combinedMap = new Map<string, { id: string; label: string; score: number }>();
  for (const m of [...exactMatches, ...partialMatches]) {
    const prev = combinedMap.get(m.id);
    if (!prev || m.score > prev.score) combinedMap.set(m.id, m);
  }
  const combined = Array.from(combinedMap.values()).sort((a, b) => b.score - a.score);

  if (combined.length === 0) {
    return { status: 'none' };
  }

  if (combined.length === 1) {
    return {
      status: 'matched',
      categoryId: combined[0].id,
      categoryLabel: combined[0].label,
    };
  }

  const normTop = normalizeSpanishText(combined[0].label);
  const hasMoreSpecificSibling = combined.slice(1).some((c) => {
    const normC = normalizeSpanishText(c.label);
    return normC.includes(normTop) && normC.length > normTop.length;
  });
  if (combined[0].score >= 100 && !hasMoreSpecificSibling && combined[0].score - combined[1].score >= 25) {
    return {
      status: 'matched',
      categoryId: combined[0].id,
      categoryLabel: combined[0].label,
    };
  }

  const closeCandidates = combined
    .filter((c, idx) => {
      if (idx === 0) return true;
      const normC = normalizeSpanishText(c.label);
      return combined[0].score - c.score <= 40 || normC.includes(normTop);
    })
    .slice(0, 4);
  if (closeCandidates.length >= 2) {
    return {
      status: 'ambiguous',
      candidates: closeCandidates.map((c) => ({ id: c.id, label: c.label })),
    };
  }

  return {
    status: 'matched',
    categoryId: combined[0].id,
    categoryLabel: combined[0].label,
  };
}

export function extractGoalFromQuestion(
  question: string,
  goals: readonly SavingsGoal[],
  explicitGoalId?: string
): AskNidoGoalResolution {
  if (explicitGoalId) {
    const g = goals.find((item) => item.id === explicitGoalId);
    if (g) {
      return { status: 'matched', goalId: g.id, goalName: g.name };
    }
    return { status: 'not_found' };
  }

  const norm = normalizeSpanishText(question);
  const activeGoals = goals.filter((g) => !g.archived);
  const pool = activeGoals.length > 0 ? activeGoals : [...goals];

  const mentionsEmergency =
    /\b(colchon|emergencia|imprevistos|fondo\s+de\s+emergencia|fondo\s+emergencia)\b/.test(norm);

  const scored: Array<{ id: string; name: string; score: number; exactFull: boolean }> = [];

  for (const g of pool) {
    const normName = normalizeSpanishText(g.name);
    let score = 0;
    let exactFull = false;

    if (normName.length >= 3) {
      const fullRe = new RegExp(`\\b${escapeRegExp(normName)}\\b`);
      if (fullRe.test(norm)) {
        score = 100 + normName.length;
        exactFull = true;
      }
    }

    if (score === 0) {
      const tokens = extractMeaningfulTokens(g.name);
      const matchedTokens = tokens.filter((tok) =>
        new RegExp(`\\b${escapeRegExp(tok)}(?:e?s)?\\b`).test(norm)
      );
      if (matchedTokens.length > 0) {
        score = 60 + matchedTokens.length * 15;
      }
    }

    if (mentionsEmergency && g.type === 'emergencia') {
      score = Math.max(score, 80);
    }

    if (score > 0) {
      scored.push({ id: g.id, name: g.name, score, exactFull });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'es'));

  if (scored.length === 0) {
    if (mentionsEmergency || /\b(meta|hucha|objetivo)\b/.test(norm)) {
      return {
        status: 'not_found',
        candidates: activeGoals.slice(0, 4).map((g) => ({ id: g.id, name: g.name })),
      };
    }
    return { status: 'none' };
  }

  if (scored.length === 1) {
    return { status: 'matched', goalId: scored[0].id, goalName: scored[0].name };
  }

  if (scored[0].exactFull && !scored[1].exactFull && scored[0].score - scored[1].score >= 25) {
    return { status: 'matched', goalId: scored[0].id, goalName: scored[0].name };
  }

  const close = scored.filter((s) => scored[0].score - s.score <= 25).slice(0, 4);
  if (close.length >= 2) {
    return {
      status: 'ambiguous',
      candidates: close.map((c) => ({ id: c.id, name: c.name })),
    };
  }

  return { status: 'matched', goalId: scored[0].id, goalName: scored[0].name };
}

export function extractPersonTargetFromQuestion(
  question: string,
  params: {
    viewerIsMemberA: boolean;
    shortNameA: string;
    shortNameB: string;
    explicitPersonTarget?: AskNidoPersonTarget;
  }
): AskNidoPersonTarget | null {
  if (params.explicitPersonTarget) return params.explicitPersonTarget;

  const norm = normalizeSpanishText(question);

  if (
    /\b(desde\s+(la\s+)?cuenta\s+comun|con\s+(la\s+)?cuenta\s+comun|de\s+(la\s+)?cuenta\s+comun|pagad[oa]s?\s+(desde|con|por)\s+(la\s+)?cuenta\s+comun)\b/.test(
      norm
    )
  ) {
    return 'common';
  }

  const viewerName = normalizeSpanishText(params.viewerIsMemberA ? params.shortNameA : params.shortNameB);
  const partnerName = normalizeSpanishText(params.viewerIsMemberA ? params.shortNameB : params.shortNameA);

  if (
    partnerName.length >= 2 &&
    new RegExp(`\\b${escapeRegExp(partnerName)}\\b`).test(norm) &&
    partnerName !== viewerName
  ) {
    return 'partner';
  }

  if (viewerName.length >= 2 && new RegExp(`\\b${escapeRegExp(viewerName)}\\b`).test(norm)) {
    return 'self';
  }

  if (/\b(otra\s+persona|mi\s+pareja|pareja|el\s+otro|la\s+otra)\b/.test(norm)) {
    return 'partner';
  }

  if (/\b(yo|he\s+pagado|he\s+gastado|pague|gaste|me\s+corresponde|me\s+toca\s+asumir)\b/.test(norm)) {
    return 'self';
  }

  if (/\bcuenta\s+comun\b/.test(norm)) {
    return 'common';
  }

  return null;
}

// ─── ROUTER DETERMINISTA «RÁPIDO (SIN IA)» ───────────────────────────────────

export interface AskNidoParseOptions {
  viewerIsMemberA?: boolean;
  shortNameA?: string;
  shortNameB?: string;
}

function isAmbiguousPersonSpendQuestion(
  norm: string,
  personTarget: AskNidoPersonTarget | null
): boolean {
  if (!personTarget || personTarget === 'common') return false;
  const hasExplicitPaid = /\b(pagado|pago|pagos|pague|abonado|desembolsado|salio\s+de\s+su\s+bolsillo)\b/.test(
    norm
  );
  const hasExplicitShare = /\b(corresponde|corresponden|asumir|asume|asumo|parte\s+de|mi\s+parte|su\s+parte|reparto)\b/.test(
    norm
  );
  if (hasExplicitPaid || hasExplicitShare) return false;

  const hasGenericSpend = /\b(gastado|gasto|gastos|gaste|gasto|lleva|llevo|llevaba)\b/.test(norm);
  const isContributionAsk = /\b(aportar|aportacion|aportaciones|previsto|poner|ingresar|ahorro)\b/.test(norm);
  return hasGenericSpend && !isContributionAsk;
}

export function parseAskNidoRuleIntent(
  question: string,
  categoryRegistry: CategoryRegistry,
  goals: readonly SavingsGoal[],
  options?: AskNidoParseOptions
): AskNidoIntentId {
  const norm = normalizeSpanishText(question);
  if (!norm) return 'unknown';

  const hasContributionCue =
    /\b(aportar|aportacion|aportaciones|poner|toca\s+poner|ingresar|meter)\b/.test(norm) &&
    /\b(gastos?|cuenta\s+comun|ahorro|mes|cada\s+uno|tengo\s+previsto|me\s+toca|nos\s+toca)\b/.test(norm);

  const hasGoalCue =
    /\b(colchon|emergencia|imprevistos|meta|metas|hucha|objetivo\s+de\s+ahorro)\b/.test(norm) ||
    extractGoalFromQuestion(question, goals).status === 'matched' ||
    extractGoalFromQuestion(question, goals).status === 'ambiguous';

  // 1) Aportación mensual prevista para gastos y/o ahorro
  if (
    hasContributionCue &&
    (/\b(gastos?|cuenta\s+comun)\b/.test(norm) || !hasGoalCue)
  ) {
    return 'monthly_contributions';
  }

  // 2) Estado de una meta de ahorro
  if (hasGoalCue) {
    return 'savings_goal_status';
  }

  const catRes = extractCategoryFromQuestion(question, categoryRegistry);
  const hasCategoryMatch = catRes.status === 'matched' || catRes.status === 'ambiguous';

  // 3) Variación frente al mes anterior (específica de una categoría o global)
  const hasComparisonCue =
    /\b(subida|subido|subio|aumentado|aumento|incremento|disparado|cambio|cambiado|mayor\s+diferencia|mas\s+caro|crecido|bajado|bajo)\b/.test(
      norm
    ) ||
    (/\b(respecto|frente|comparad[oa]|vs|contra)\s+(?:con\s+el\s+|al?\s+|el\s+)?mes\s+(anterior|pasado)\b/.test(
      norm
    ) &&
      /\b(categoria|gasto|gastado|subi|mas|cambi|evolucion|diferencia)\b/.test(norm));

  if (hasComparisonCue) {
    if (hasCategoryMatch && !/\b(que\s+categoria|cual\s+categoria|mayor\s+subida)\b/.test(norm)) {
      return 'category_vs_prev_month';
    }
    return 'top_category_increase';
  }

  // 4) Persona y reparto: distinguir «lo que pagó» vs «lo que le corresponde asumir»
  const personTarget = extractPersonTargetFromQuestion(question, {
    viewerIsMemberA: options?.viewerIsMemberA ?? true,
    shortNameA: options?.shortNameA ?? '',
    shortNameB: options?.shortNameB ?? '',
  });

  if (personTarget) {
    const hasShareCue =
      /\b(corresponde|corresponden|asumir|asume|asumo|mi\s+parte|su\s+parte|parte\s+de|reparto\s+de)\b/.test(
        norm
      );
    const hasPaidCue =
      /\b(pagado|pago|pagos|pague|abonado|desembolsado)\b/.test(norm) ||
      (personTarget === 'common' && /\b(desde|con)\s+(la\s+)?cuenta\s+comun\b/.test(norm));

    if (hasShareCue && personTarget !== 'common') {
      return 'person_share';
    }
    if (hasPaidCue) {
      return 'person_paid';
    }
    // Pregunta ambigua tipo «¿Cuánto ha gastado Marta?» -> se desambigua en executeAskNidoQuery
    if (isAmbiguousPersonSpendQuestion(norm, personTarget)) {
      return 'person_paid';
    }
  }

  // 5) Recibos / cargos previstos pendientes
  if (
    /\b(recibo|recibos|factura|facturas|cargo|cargos|plantilla|plantillas|recurrente|recurrentes|cobro|cobros)\b/.test(
      norm
    ) &&
    /\b(pendiente|pendientes|falta|faltan|queda|quedan|previsto|previstos|proximo|proximos|viene|vienen)\b/.test(
      norm
    )
  ) {
    return 'pending_recurring_bills';
  }

  // 6) Presupuesto restante de una categoría concreta («¿Cuánto queda del presupuesto de [categoría]?»)
  if (
    hasCategoryMatch &&
    /\b(presupuesto|limite|margen)\b/.test(norm) &&
    /\b(queda|quedan|libre|restante|disponible|falta|superado|pasado|margen)\b/.test(norm)
  ) {
    return 'category_budget_remaining';
  }

  // 7) Gasto y presupuesto de una categoría concreta
  if (
    hasCategoryMatch &&
    /\b(cuanto|gasto|gastos|gastado|llevamos|llevo|presupuesto|limite|margen|superado|pasado|va|vamos|queda)\b/.test(
      norm
    )
  ) {
    return 'category_spend_and_budget';
  }

  // 8) Cuenta común sin palabra "aportar"
  if (
    /\bcuenta\s+comun\b/.test(norm) &&
    /\b(cuanto|necesita|previsto|total|aportar|poner|mes)\b/.test(norm)
  ) {
    return 'monthly_contributions';
  }

  // 9) Resumen general del mes
  if (
    /\b(cuanto\s+(hemos|llevamos|hay)\s+gastado|total\s+(del\s+mes|gastado)|resumen\s+del\s+mes|como\s+va\s+(el|este)\s+mes|gasto\s+total)\b/.test(
      norm
    )
  ) {
    return 'month_summary';
  }

  return 'unknown';
}

// ─── CÁLCULOS AUXILIARES VERIFICABLES DE PERSONA Y REPARTO ───────────────────

export interface PersonExpenseMetrics {
  paidByA: number;
  paidByB: number;
  paidByCommon: number;
  countPaidByA: number;
  countPaidByB: number;
  countPaidByCommon: number;
  shareA: number;
  shareB: number;
  totalShared: number;
  totalCount: number;
}

/**
 * Calcula en céntimos exactos (reconciliados) lo pagado por cada persona / Cuenta común
 * y lo que corresponde asumir a cada persona según el `splitPctA` guardado en cada movimiento.
 * - Excluye estrictamente gastos privados y liquidaciones.
 * - Nunca atribuye un gasto pagado desde Cuenta común como pago individual de A o B.
 */
export function computePersonExpenseMetrics(
  transactions: readonly Transaction[],
  memberAUid: string,
  memberBUid: string,
  categoryId?: string
): PersonExpenseMetrics {
  let paidACents = 0;
  let paidBCents = 0;
  let paidCommonCents = 0;
  let countPaidByA = 0;
  let countPaidByB = 0;
  let countPaidByCommon = 0;
  let shareACents = 0;
  let shareBCents = 0;
  let totalCents = 0;
  let totalCount = 0;

  for (const tx of transactions) {
    if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
    if (categoryId && tx.category !== categoryId) continue;
    if (!Number.isFinite(tx.amount) || tx.amount <= 0) continue;

    const amountCents = Math.round(tx.amount * 100);
    totalCents += amountCents;
    totalCount += 1;

    const normalizedPaidBy = tx.paidBy === 'comun' ? COMMON_ACCOUNT_ID : tx.paidBy;
    if (normalizedPaidBy === COMMON_ACCOUNT_ID) {
      paidCommonCents += amountCents;
      countPaidByCommon += 1;
    } else if (memberAUid && normalizedPaidBy === memberAUid) {
      paidACents += amountCents;
      countPaidByA += 1;
    } else if (memberBUid && normalizedPaidBy === memberBUid) {
      paidBCents += amountCents;
      countPaidByB += 1;
    }

    const pctA = clampSplitPct(tx.splitPctA);
    const txShareACents = Math.round((amountCents * pctA) / 100);
    const txShareBCents = amountCents - txShareACents;
    shareACents += txShareACents;
    shareBCents += txShareBCents;
  }

  return {
    paidByA: roundCents(paidACents / 100),
    paidByB: roundCents(paidBCents / 100),
    paidByCommon: roundCents(paidCommonCents / 100),
    countPaidByA,
    countPaidByB,
    countPaidByCommon,
    shareA: roundCents(shareACents / 100),
    shareB: roundCents(shareBCents / 100),
    totalShared: roundCents(totalCents / 100),
    totalCount,
  };
}

// ─── EJECUCIÓN DE CONSULTAS CON CÁLCULOS DE DOMINIO VERIFICABLES ─────────────

function sanitizeSharedTransactions(txs: readonly Transaction[] | undefined): Transaction[] {
  if (!txs) return [];
  return txs.filter(
    (t) => !t.isPrivate && !t.isSettlement && t.category !== 'liquidacion'
  );
}

function buildCategoryBreakdownText(
  registered: number,
  pending: number,
  hasExplicitBudget: boolean,
  limit: number | null
): string {
  if (!hasExplicitBudget || limit === null) {
    return 'Presupuesto: Sin presupuesto configurado para esta categoría en este mes.';
  }
  if (limit === 0) {
    return registered > 0
      ? `Presupuesto: límite explícito de 0,00 € (gasto registrado supera el límite en ${formatEUR(registered)}).`
      : pending > 0
        ? `Presupuesto: límite explícito de 0,00 € (0,00 € registrados y ${formatEUR(pending)} en recibos pendientes).`
        : 'Presupuesto: límite explícito de 0,00 € (0,00 € registrados; sin margen disponible).';
  }
  const diffRegistered = roundCents(limit - registered);
  if (diffRegistered < 0) {
    return `Presupuesto mensual configurado: ${formatEUR(limit)} (gasto registrado supera el límite en ${formatEUR(
      Math.abs(diffRegistered)
    )}).`;
  }
  return `Presupuesto mensual configurado: ${formatEUR(limit)} (quedan ${formatEUR(
    diffRegistered
  )} frente a lo ya registrado${
    pending > 0 ? `; con ${formatEUR(pending)} en recibos pendientes, margen libre de ${formatEUR(Math.max(0, roundCents(limit - registered - pending)))}` : ''
  }).`;
}

export function executeAskNidoQuery(ctx: AskNidoExecutionContext): AskNidoResponse {
  const period = ctx.explicitOverride?.monthKey
    ? {
        monthKey: ctx.explicitOverride.monthKey,
        label: formatMonthLabelES(ctx.explicitOverride.monthKey),
        source: 'explicit' as const,
      }
    : extractPeriodFromQuestion(ctx.question, ctx.selectedMonthKey, ctx.todayISO);

  const norm = normalizeSpanishText(ctx.question);
  const detectedPerson = extractPersonTargetFromQuestion(ctx.question, {
    viewerIsMemberA: ctx.viewerIsMemberA,
    shortNameA: ctx.shortNameA,
    shortNameB: ctx.shortNameB,
    explicitPersonTarget: ctx.explicitOverride?.personTarget,
  });

  const engineUsed: AskNidoEngineMode = 'fast';
  const monthKey = period.monthKey;
  const periodLabel = period.label;
  const sharedMonthTxs = sanitizeSharedTransactions(ctx.sharedTransactionsByMonth.get(monthKey));
  const budget = ctx.budgetForMonth(monthKey);
  const viewerName = ctx.viewerIsMemberA ? ctx.shortNameA : ctx.shortNameB;
  const partnerName = ctx.viewerIsMemberA ? ctx.shortNameB : ctx.shortNameA;
  const viewerUid = ctx.viewerIsMemberA ? ctx.memberAUid : ctx.memberBUid;
  const partnerUid = ctx.viewerIsMemberA ? ctx.memberBUid : ctx.memberAUid;

  // Desambiguación explícita para texto libre «¿Cuánto ha gastado X?» (sin override)
  if (!ctx.explicitOverride?.intent && isAmbiguousPersonSpendQuestion(norm, detectedPerson)) {
    const catRes = extractCategoryFromQuestion(ctx.question, ctx.categoryRegistry, ctx.explicitOverride?.categoryId);
    const catSuffix =
      catRes.status === 'matched' && catRes.categoryLabel ? ` en ${catRes.categoryLabel}` : '';
    const targetLabel = detectedPerson === 'self' ? `${viewerName} (tú)` : partnerName;
    const paidOptLabel = detectedPerson === 'self' ? 'Lo que pagué' : 'Lo que pagó';
    const shareOptLabel =
      detectedPerson === 'self' ? 'Lo que me corresponde asumir' : 'Lo que le corresponde asumir';

    return {
      kind: 'clarification',
      intent: 'person_paid',
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `¿Qué quieres consultar sobre ${targetLabel}${catSuffix} en ${periodLabel}?`,
      lines: [
        'En Nido «lo que pagó» (dinero que salió directamente de esa persona) y «lo que le corresponde asumir» (su parte según el reparto de cada gasto) son cifras distintas.',
      ],
      badges: [],
      actions: [],
      clarificationOptions: [
        {
          label: paidOptLabel,
          override: {
            intent: 'person_paid',
            personTarget: detectedPerson ?? 'self',
            categoryId: catRes.status === 'matched' ? catRes.categoryId : undefined,
            monthKey,
          },
        },
        {
          label: shareOptLabel,
          override: {
            intent: 'person_share',
            personTarget: detectedPerson ?? 'self',
            categoryId: catRes.status === 'matched' ? catRes.categoryId : undefined,
            monthKey,
          },
        },
      ],
    };
  }

  const ruleIntent = parseAskNidoRuleIntent(ctx.question, ctx.categoryRegistry, ctx.goals, {
    viewerIsMemberA: ctx.viewerIsMemberA,
    shortNameA: ctx.shortNameA,
    shortNameB: ctx.shortNameB,
  });

  const intent: AskNidoIntentId = ctx.explicitOverride?.intent ?? ruleIntent;

  // ── 1) APORTACIÓN PREVISTA PARA GASTOS Y AHORRO ───────────────────────────
  if (intent === 'monthly_contributions') {
    const radar = computeCommonAccountRadar(
      monthKey,
      sharedMonthTxs,
      ctx.recurring as RecurringExpense[],
      ctx.effectiveSplitPctA,
      {
        todayISO: ctx.todayISO,
        manualBalance: ctx.manualBalance,
        budget,
        plannedCommonCategoryIds: ctx.plannedCommonCategoryIds,
        categoryRegistry: ctx.categoryRegistry,
        expenseSplitRules: ctx.expenseSplitRules,
        settings: ctx.settings,
        incomeConfig: ctx.incomeConfig,
      }
    );

    const savedPlan = ctx.savingsPlanForMonth(monthKey);
    const resolvedSavings = resolveEffectiveMonthSavingsPlan({
      monthKey,
      savedPlan,
      habitualPlan: ctx.habitualSavingsPlan,
      goals: ctx.goals,
      movements: ctx.goalMovements,
      refDateISO: ctx.todayISO,
    });

    const savingsEval = evaluateMonthlySavingsPlan({
      monthKey,
      plan: resolvedSavings.plan,
      planSource: resolvedSavings.source,
      goals: ctx.goals,
      movements: ctx.goalMovements,
      refDateISO: ctx.todayISO,
    });

    const contrib = computeMonthlyHouseholdContributions({
      monthKey,
      commonAccountRadar: radar,
      savingsEvaluation: savingsEval,
      effectiveSplitPctA: ctx.effectiveSplitPctA,
      goalMovements: ctx.goalMovements,
      memberAUid: ctx.memberAUid,
      memberBUid: ctx.memberBUid,
    });

    const myExpenseShare = ctx.viewerIsMemberA ? contrib.expenses.shareA : contrib.expenses.shareB;
    const partnerExpenseShare = ctx.viewerIsMemberA ? contrib.expenses.shareB : contrib.expenses.shareA;
    const mySavingsShare = ctx.viewerIsMemberA ? contrib.savings.shareA : contrib.savings.shareB;
    const partnerSavingsShare = ctx.viewerIsMemberA ? contrib.savings.shareB : contrib.savings.shareA;
    const mySavingsContributed = ctx.viewerIsMemberA
      ? contrib.savings.contributedA
      : contrib.savings.contributedB;
    const mySavingsPending = ctx.viewerIsMemberA
      ? contrib.savings.pendingA
      : contrib.savings.pendingB;

    const hasNoExpensePlan = contrib.expenses.total <= 0;
    const hasNoSavingsPlan = contrib.savings.planSource === 'none';

    if (hasNoExpensePlan && hasNoSavingsPlan && contrib.savings.contributedTotal <= 0) {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `En ${periodLabel} no hay previsión de Cuenta común ni plan de ahorro configurado.`,
        lines: [
          'No hay gastos registrados en Cuenta común, recibos previstos pendientes ni margen variable planificado para ese mes.',
          'Tampoco hay un plan de ahorro guardado ni habitual activo para ese periodo.',
        ],
        badges: [],
        actions: [
          { type: 'scroll_common_account', monthKey, label: 'Ver Cuenta común' },
          { type: 'open_ahorros', label: 'Ir a Ahorros' },
        ],
      };
    }

    const savingsSourceText =
      contrib.savings.planSource === 'saved'
        ? 'plan del mes'
        : contrib.savings.planSource === 'habitual'
          ? 'plan habitual'
          : 'sin plan configurado';

    const headline = ctx.hasPartner
      ? hasNoSavingsPlan
        ? `En ${periodLabel} tienes previsto aportar ${formatEUR(myExpenseShare)} para gastos de Cuenta común; aún no hay plan de ahorro configurado.`
        : `En ${periodLabel} tienes previsto aportar ${formatEUR(myExpenseShare)} para gastos de Cuenta común y ${formatEUR(mySavingsShare)} para ahorro.`
      : hasNoSavingsPlan
        ? `En ${periodLabel} la previsión es de ${formatEUR(contrib.expenses.total)} para gastos de Cuenta común; aún no hay plan de ahorro configurado.`
        : `En ${periodLabel} la previsión es de ${formatEUR(contrib.expenses.total)} para gastos de Cuenta común y ${formatEUR(contrib.savings.totalPlanned)} para ahorro.`;

    const lines: string[] = [
      `Gastos de Cuenta común (total previsto ${formatEUR(contrib.expenses.total)}): ${formatEUR(
        contrib.expenses.registeredCommonTotal
      )} ya registrado, ${formatEUR(
        contrib.expenses.pendingCommonRecurringTotal
      )} en recibos pendientes y ${formatEUR(
        contrib.expenses.plannedVariableMarginTotal
      )} en margen variable.${
        ctx.hasPartner
          ? ` Reparto orientativo: ${viewerName} ${formatEUR(myExpenseShare)} · ${partnerName} ${formatEUR(partnerExpenseShare)}.`
          : ''
      }`,
    ];

    if (hasNoSavingsPlan) {
      lines.push(
        contrib.savings.contributedTotal > 0
          ? `Ahorro (${savingsSourceText}): aún no hay objetivo planificado, pero ya constan ${formatEUR(
              contrib.savings.contributedTotal
            )} aportados a metas en ${periodLabel}.`
          : `Ahorro: sin plan de ahorro configurado para ${periodLabel}.`
      );
    } else {
      lines.push(
        `Ahorro (${savingsSourceText}, total previsto ${formatEUR(
          contrib.savings.totalPlanned
        )} al ${contrib.splitPctA}% / ${contrib.splitPctB}%): ${
          ctx.hasPartner
            ? `${viewerName} ${formatEUR(mySavingsShare)} (aportado ${formatEUR(
                mySavingsContributed
              )}, pendiente ${formatEUR(mySavingsPending)}) · ${partnerName} ${formatEUR(
                partnerSavingsShare
              )}.`
            : `aportado ${formatEUR(contrib.savings.contributedTotal)}, pendiente ${formatEUR(
                Math.max(0, roundCents(contrib.savings.totalPlanned - contrib.savings.contributedTotal))
              )}.`
        }`
      );
    }

    const badges: AskNidoMetricBadge[] = [
      {
        label: 'Gastos Cuenta común (previsto)',
        value: formatEUR(ctx.hasPartner ? myExpenseShare : contrib.expenses.total),
        kind: 'previsto',
      },
      {
        label: 'Ya registrado en Cuenta común',
        value: formatEUR(contrib.expenses.registeredCommonTotal),
        kind: 'registrado',
      },
      {
        label: 'Ahorro (previsto)',
        value: hasNoSavingsPlan
          ? 'Sin plan'
          : formatEUR(ctx.hasPartner ? mySavingsShare : contrib.savings.totalPlanned),
        kind: hasNoSavingsPlan ? 'info' : 'previsto',
      },
      {
        label: 'Ahorro ya aportado',
        value: formatEUR(ctx.hasPartner ? mySavingsContributed : contrib.savings.contributedTotal),
        kind: 'aportado',
      },
    ];

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline,
      lines,
      badges,
      actions: [
        { type: 'scroll_common_account', monthKey, label: 'Ver Cuenta común' },
        { type: 'open_ahorros', label: 'Ver Ahorros' },
      ],
    };
  }

  // ── 2) MAYOR SUBIDA POR CATEGORÍA RESPECTO AL MES ANTERIOR ────────────────
  if (intent === 'top_category_increase') {
    const prevMonthKey = shiftMonthKey(monthKey, -1);
    const prevRaw = ctx.sharedTransactionsByMonth.get(prevMonthKey);
    const prevSharedTxs =
      prevRaw !== undefined
        ? sanitizeSharedTransactions(prevRaw)
        : ctx.hasSharedHistoryLoaded
          ? []
          : null;

    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    const insights = computeMonthlyInsights({
      monthKey,
      todayISO: ctx.todayISO,
      isMonthClosed: ctx.closedMonthKeys.has(monthKey),
      currentMonthTransactions: sharedMonthTxs,
      previousMonthTransactions: prevSharedTxs,
      previousMonthClosed: ctx.closedMonthKeys.has(prevMonthKey),
      monthlyPlanSummary: planSummary,
      categoryRegistry: ctx.categoryRegistry,
      uiMode: 'avanzado',
    });

    if (insights.comparison.mode === 'future_skipped') {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `${periodLabel} es un mes futuro y todavía no tiene tramo comparable de gasto registrado.`,
        lines: [
          'La comparativa entre meses solo usa gastos compartidos ya registrados (excluyendo gastos privados, liquidaciones y ahorro).',
        ],
        badges: [],
        actions: [
          { type: 'jump_to_month', monthKey: ctx.todayISO.slice(0, 7), label: 'Ir al mes actual' },
        ],
      };
    }

    if (insights.comparison.mode === 'insufficient_history') {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `No hay historial suficiente en ${formatMonthLabelES(prevMonthKey)} para comparar subidas con ${periodLabel}.`,
        lines: [
          `No constan gastos compartidos registrados ni cierre en ${formatMonthLabelES(prevMonthKey)}, así que no comparo contra 0 € artificialmente.`,
        ],
        badges: [],
        actions: [
          { type: 'jump_to_month', monthKey: prevMonthKey, label: `Ver ${formatMonthLabelES(prevMonthKey)}` },
        ],
      };
    }

    const cutoffDay = insights.comparison.cutoffDay;
    const withinWindow = (tx: Transaction, targetMk: string): boolean => {
      if (tx.monthKey !== targetMk) return false;
      if (cutoffDay === null) return true;
      if (typeof tx.date !== 'string' || !tx.date.startsWith(`${targetMk}-`)) return false;
      const day = Number(tx.date.slice(8, 10));
      return Number.isInteger(day) && day >= 1 && day <= cutoffDay;
    };

    const currByCat = new Map<ExpenseCategory, number>();
    const prevByCat = new Map<ExpenseCategory, number>();
    const allCatIds = new Set<ExpenseCategory>();

    for (const tx of sharedMonthTxs) {
      if (!withinWindow(tx, monthKey)) continue;
      allCatIds.add(tx.category);
      currByCat.set(tx.category, (currByCat.get(tx.category) ?? 0) + Math.round(tx.amount * 100));
    }
    for (const tx of prevSharedTxs ?? []) {
      if (!withinWindow(tx, prevMonthKey)) continue;
      allCatIds.add(tx.category);
      prevByCat.set(tx.category, (prevByCat.get(tx.category) ?? 0) + Math.round(tx.amount * 100));
    }

    let top: {
      categoryId: ExpenseCategory;
      label: string;
      currentAmount: number;
      previousAmount: number;
      delta: number;
      deltaCents: number;
    } | null = null;

    for (const catId of allCatIds) {
      const currCents = currByCat.get(catId) ?? 0;
      const prevCents = prevByCat.get(catId) ?? 0;
      const deltaCents = currCents - prevCents;
      if (deltaCents < 100) continue;
      const label = ctx.categoryRegistry.getLabel(catId);
      if (
        !top ||
        deltaCents > top.deltaCents ||
        (deltaCents === top.deltaCents && label.localeCompare(top.label, 'es') < 0)
      ) {
        top = {
          categoryId: catId,
          label,
          currentAmount: roundCents(currCents / 100),
          previousAmount: roundCents(prevCents / 100),
          delta: roundCents(deltaCents / 100),
          deltaCents,
        };
      }
    }

    const prevLabel = formatMonthLabelES(prevMonthKey);
    const windowText =
      insights.comparison.mode === 'past_full_month'
        ? `mes completo de ${periodLabel} frente a ${prevLabel}`
        : insights.comparison.wasCappedToPrevMonthLength && insights.comparison.cutoffDay
          ? `tramo parcial (días 1–${insights.comparison.cutoffDay} de ${periodLabel} frente a los mismos días de ${prevLabel})`
          : insights.comparison.cutoffDay
            ? `tramo parcial (días 1–${insights.comparison.cutoffDay} de ${periodLabel} frente al mismo tramo de ${prevLabel})`
            : `${periodLabel} frente a ${prevLabel}`;

    if (!top) {
      return {
        kind: 'answer',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `Ninguna categoría ha subido de forma relevante en ${windowText}.`,
        lines: [
          'Incluye solo gastos compartidos ya registrados (excluye privados, liquidaciones, ahorro y cargos previstos pendientes).',
        ],
        badges: [
          {
            label: 'Comparación',
            value:
              insights.comparison.cutoffDay !== null
                ? `Parcial · Días 1–${insights.comparison.cutoffDay}`
                : 'Mes completo',
            kind: 'info',
          },
        ],
        actions: [{ type: 'jump_to_month', monthKey, label: `Ver ${periodLabel} en Mensual` }],
      };
    }

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `${top.label} explica la mayor subida: +${formatEURCompact(top.delta)} en gasto registrado (${windowText}).`,
      lines: [
        `Gasto compartido registrado en ${top.label}: ${formatEUR(top.currentAmount)} frente a ${formatEUR(
          top.previousAmount
        )} en ${prevLabel} (+${formatEUR(top.delta)}).`,
        'Incluye únicamente gastos compartidos registrados (excluye privados, liquidaciones, ahorro y recibos previstos pendientes).',
      ],
      badges: [
        { label: `Registrado (${periodLabel})`, value: formatEUR(top.currentAmount), kind: 'registrado' },
        { label: `Tramo ${prevLabel}`, value: formatEUR(top.previousAmount), kind: 'registrado' },
        { label: 'Subida', value: `+${formatEUR(top.delta)}`, kind: 'info' },
      ],
      actions: [
        {
          type: 'filter_transactions',
          categoryId: top.categoryId,
          monthKey,
          label: `Ver ${top.label} en Mensual`,
        },
      ],
    };
  }

  // ── 3) CAMBIO DE UNA CATEGORÍA CONCRETA FRENTE AL MES ANTERIOR ────────────
  if (intent === 'category_vs_prev_month') {
    const catRes = extractCategoryFromQuestion(
      ctx.question,
      ctx.categoryRegistry,
      ctx.explicitOverride?.categoryId
    );

    if (catRes.status === 'ambiguous' && catRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias categorías que encajan. ¿Cuál quieres comparar con el mes anterior?',
        lines: ['Elige la categoría exacta para comparar su gasto compartido registrado.'],
        badges: [],
        actions: [],
        clarificationOptions: catRes.candidates.map((c) => ({
          label: c.label,
          override: { intent: 'category_vs_prev_month', categoryId: c.id, monthKey },
        })),
      };
    }

    if (catRes.status !== 'matched' || !catRes.categoryId) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: '¿Qué categoría quieres comparar frente al mes anterior?',
        lines: ['Selecciona una categoría para ver la variación en el mismo tramo comparable.'],
        badges: [],
        actions: [],
        clarificationOptions: ctx.categoryRegistry.activeCategories
          .filter((c) => c.id !== 'liquidacion')
          .slice(0, 5)
          .map((c) => ({
            label: c.label,
            override: { intent: 'category_vs_prev_month', categoryId: c.id, monthKey },
          })),
      };
    }

    const prevMonthKey = shiftMonthKey(monthKey, -1);
    const prevRaw = ctx.sharedTransactionsByMonth.get(prevMonthKey);
    const prevSharedTxs =
      prevRaw !== undefined
        ? sanitizeSharedTransactions(prevRaw)
        : ctx.hasSharedHistoryLoaded
          ? []
          : null;

    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    const insights = computeMonthlyInsights({
      monthKey,
      todayISO: ctx.todayISO,
      isMonthClosed: ctx.closedMonthKeys.has(monthKey),
      currentMonthTransactions: sharedMonthTxs,
      previousMonthTransactions: prevSharedTxs,
      previousMonthClosed: ctx.closedMonthKeys.has(prevMonthKey),
      monthlyPlanSummary: planSummary,
      categoryRegistry: ctx.categoryRegistry,
      uiMode: 'avanzado',
    });

    const prevLabel = formatMonthLabelES(prevMonthKey);
    const catMeta = ctx.categoryRegistry.getMeta(catRes.categoryId);
    const catLabel = catMeta.archived ? `${catMeta.label} (archivada)` : catMeta.label;

    if (insights.comparison.mode === 'future_skipped') {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `${periodLabel} es un mes futuro y todavía no tiene gasto comparable en ${catLabel}.`,
        lines: ['La comparativa solo usa gastos compartidos ya registrados.'],
        badges: [],
        actions: [
          { type: 'jump_to_month', monthKey: ctx.todayISO.slice(0, 7), label: 'Ir al mes actual' },
        ],
      };
    }

    if (insights.comparison.mode === 'insufficient_history') {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `No hay historial suficiente en ${prevLabel} para comparar ${catLabel} con ${periodLabel}.`,
        lines: [
          `No constan gastos compartidos registrados ni cierre en ${prevLabel}, así que no comparo contra 0 € artificialmente.`,
        ],
        badges: [],
        actions: [
          {
            type: 'filter_transactions',
            categoryId: catRes.categoryId,
            monthKey,
            label: `Ver ${catMeta.label} en ${periodLabel}`,
          },
        ],
      };
    }

    const cutoffDay = insights.comparison.cutoffDay;
    const withinWindow = (tx: Transaction, targetMk: string): boolean => {
      if (tx.monthKey !== targetMk || tx.category !== catRes.categoryId) return false;
      if (cutoffDay === null) return true;
      if (typeof tx.date !== 'string' || !tx.date.startsWith(`${targetMk}-`)) return false;
      const day = Number(tx.date.slice(8, 10));
      return Number.isInteger(day) && day >= 1 && day <= cutoffDay;
    };

    const currCents = sharedMonthTxs
      .filter((tx) => withinWindow(tx, monthKey))
      .reduce((acc, tx) => acc + Math.round(tx.amount * 100), 0);
    const prevCents = (prevSharedTxs ?? [])
      .filter((tx) => withinWindow(tx, prevMonthKey))
      .reduce((acc, tx) => acc + Math.round(tx.amount * 100), 0);

    const currAmount = roundCents(currCents / 100);
    const prevAmount = roundCents(prevCents / 100);
    const delta = roundCents((currCents - prevCents) / 100);
    const isPartial = insights.comparison.mode === 'open_same_tramo' && cutoffDay !== null;
    const windowLabel = isPartial
      ? `comparación parcial · días 1–${cutoffDay} de ${periodLabel} frente a los mismos días de ${prevLabel}`
      : `mes completo de ${periodLabel} frente a ${prevLabel}`;

    const deltaSign = delta > 0 ? `+${formatEUR(delta)}` : delta < 0 ? `−${formatEUR(Math.abs(delta))}` : '0,00 €';
    const headline =
      delta === 0
        ? `${catLabel} se mantiene sin cambios (${formatEUR(currAmount)}) en ${windowLabel}.`
        : delta > 0
          ? `${catLabel} ha subido ${formatEUR(delta)} (${formatEUR(currAmount)} frente a ${formatEUR(prevAmount)}) en ${windowLabel}.`
          : `${catLabel} ha bajado ${formatEUR(Math.abs(delta))} (${formatEUR(currAmount)} frente a ${formatEUR(prevAmount)}) en ${windowLabel}.`;

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline,
      lines: [
        isPartial
          ? `Comparación parcial: como ${periodLabel} sigue abierto, se comparan únicamente los días 1–${cutoffDay} de ambos meses.`
          : `Comparación de mes completo entre ${periodLabel} y ${prevLabel}.`,
        'Incluye únicamente gastos compartidos registrados en esta categoría (excluye privados, liquidaciones, ahorro y recibos pendientes).',
      ],
      badges: [
        { label: `Registrado (${periodLabel})`, value: formatEUR(currAmount), kind: 'registrado' },
        { label: `Tramo ${prevLabel}`, value: formatEUR(prevAmount), kind: 'registrado' },
        { label: 'Diferencia', value: deltaSign, kind: 'info' },
      ],
      actions: [
        {
          type: 'filter_transactions',
          categoryId: catRes.categoryId,
          monthKey,
          label: `Ver ${catMeta.label} en Mensual`,
        },
      ],
    };
  }

  // ── 4) ESTADO DE UNA META DE AHORRO (EJ. COLCHÓN) Y PENDIENTE DEL MES ─────
  if (intent === 'savings_goal_status') {
    const goalRes = extractGoalFromQuestion(ctx.question, ctx.goals, ctx.explicitOverride?.goalId);

    if (goalRes.status === 'ambiguous' && goalRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias metas con un nombre parecido. ¿Cuál quieres consultar?',
        lines: ['Elige la meta exacta para mostrarte su saldo acumulado y lo que queda por aportar este mes.'],
        badges: [],
        actions: [{ type: 'open_ahorros', label: 'Ver todas en Ahorros' }],
        clarificationOptions: goalRes.candidates.map((c) => ({
          label: c.name,
          override: { intent: 'savings_goal_status', goalId: c.id, monthKey },
        })),
      };
    }

    if (goalRes.status === 'not_found' || goalRes.status === 'none') {
      const activeGoals = ctx.goals.filter((g) => !g.archived);
      if (activeGoals.length === 0) {
        return {
          kind: 'no_data',
          intent,
          engineUsed,
          periodMonthKey: monthKey,
          periodLabel,
          headline: 'Todavía no hay metas de ahorro creadas en este hogar.',
          lines: ['Puedes crear metas (como tu colchón de emergencia) desde la pestaña Ahorros.'],
          badges: [],
          actions: [{ type: 'open_ahorros', label: 'Ir a Ahorros' }],
        };
      }
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'No he identificado con certeza qué meta quieres revisar. ¿Cuál eliges?',
        lines: ['Selecciona una de tus metas activas para consultar su progreso real y lo previsto este mes.'],
        badges: [],
        actions: [{ type: 'open_ahorros', label: 'Ir a Ahorros' }],
        clarificationOptions: activeGoals.slice(0, 5).map((g) => ({
          label: g.name,
          override: { intent: 'savings_goal_status', goalId: g.id, monthKey },
        })),
      };
    }

    const goal = ctx.goals.find((g) => g.id === goalRes.goalId);
    if (!goal) {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'No se encontró esa meta de ahorro en los datos actuales.',
        lines: [],
        badges: [],
        actions: [{ type: 'open_ahorros', label: 'Ir a Ahorros' }],
      };
    }

    const progress = computeGoalProgress(goal, ctx.goalMovements as GoalMovement[], ctx.todayISO);
    const savedPlan = ctx.savingsPlanForMonth(monthKey);
    const resolvedSavings = resolveEffectiveMonthSavingsPlan({
      monthKey,
      savedPlan,
      habitualPlan: ctx.habitualSavingsPlan,
      goals: ctx.goals,
      movements: ctx.goalMovements,
      refDateISO: ctx.todayISO,
    });
    const savingsEval = evaluateMonthlySavingsPlan({
      monthKey,
      plan: resolvedSavings.plan,
      planSource: resolvedSavings.source,
      goals: ctx.goals,
      movements: ctx.goalMovements,
      refDateISO: ctx.todayISO,
    });

    const planRow = savingsEval.rowsByGoalId.get(goal.id) ?? null;
    const unplannedRow = savingsEval.unplannedActivity.find((u) => u.goalId === goal.id) ?? null;

    const contributedThisMonth = planRow
      ? planRow.contributedAmount
      : unplannedRow?.contributedAmount ?? 0;
    const withdrawnThisMonth = planRow
      ? planRow.withdrawnAmount
      : unplannedRow?.withdrawnAmount ?? 0;
    const plannedThisMonth = planRow ? planRow.plannedAmount : null;
    const pendingThisMonth = planRow ? planRow.pendingAmount : null;

    const pctES = String(progress.pct).replace('.', ',');
    const targetText =
      goal.targetAmount > 0
        ? `${formatEUR(progress.savedAmount)} de ${formatEUR(goal.targetAmount)} (${pctES}%)`
        : `${formatEUR(progress.savedAmount)} acumulados (sin objetivo fijo)`;

    const monthPlanHeadlinePart =
      resolvedSavings.source === 'none'
        ? `sin plan de ahorro en ${periodLabel} (aportado este mes: ${formatEUR(contributedThisMonth)})`
        : plannedThisMonth === null || plannedThisMonth === 0
          ? `sin importe asignado en el plan de ${periodLabel} (aportado este mes: ${formatEUR(
              contributedThisMonth
            )})`
          : pendingThisMonth === 0
            ? `plan de ${periodLabel} cubierto (${formatEUR(contributedThisMonth)} aportados de ${formatEUR(
                plannedThisMonth
              )} previstos)`
            : `quedan ${formatEUR(pendingThisMonth ?? 0)} por aportar de ${formatEUR(
                plannedThisMonth
              )} previstos en ${periodLabel}`;

    const lines: string[] = [
      `Estado acumulado de «${goal.name}»: ${targetText}${
        goal.targetAmount > 0 && !progress.isCompleted
          ? ` · faltan ${formatEUR(progress.remaining)} para completarla.`
          : goal.targetAmount > 0 && progress.isCompleted
            ? ' · objetivo alcanzado.'
            : '.'
      }`,
      resolvedSavings.source === 'none'
        ? `Plan de ahorro de ${periodLabel}: no hay plan guardado ni habitual configurado. Aportado este mes: ${formatEUR(
            contributedThisMonth
          )}.`
        : plannedThisMonth === null
          ? `Plan de ahorro de ${periodLabel} (${
              resolvedSavings.source === 'saved' ? 'plan del mes' : 'plan habitual'
            }): esta meta no tiene asignación planificada este mes. Aportado: ${formatEUR(
              contributedThisMonth
            )}.`
          : `Plan de ahorro de ${periodLabel} (${
              resolvedSavings.source === 'saved' ? 'plan del mes' : 'plan habitual'
            }): previsto ${formatEUR(plannedThisMonth)} · aportado ${formatEUR(
              contributedThisMonth
            )} · pendiente ${formatEUR(pendingThisMonth ?? 0)}.`,
    ];

    if (withdrawnThisMonth > 0) {
      lines.push(
        `Nota: en ${periodLabel} constan ${formatEUR(
          withdrawnThisMonth
        )} retirados de esta meta (mostrados por separado de lo aportado).`
      );
    }

    const badges: AskNidoMetricBadge[] = [
      { label: 'Acumulado en meta', value: formatEUR(progress.savedAmount), kind: 'aportado' },
      ...(goal.targetAmount > 0
        ? [{ label: 'Objetivo', value: formatEUR(goal.targetAmount), kind: 'info' as const }]
        : []),
      {
        label: `Previsto (${periodLabel})`,
        value: plannedThisMonth !== null ? formatEUR(plannedThisMonth) : 'Sin asignar',
        kind: 'previsto',
      },
      {
        label: `Aportado (${periodLabel})`,
        value: formatEUR(contributedThisMonth),
        kind: 'aportado',
      },
      ...(pendingThisMonth !== null
        ? [{ label: 'Queda este mes', value: formatEUR(pendingThisMonth), kind: 'pendiente' as const }]
        : []),
    ];

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `${goal.name}: ${targetText}; ${monthPlanHeadlinePart}.`,
      lines,
      badges,
      actions: [{ type: 'open_ahorros', label: 'Ver en Ahorros' }],
    };
  }

  // ── 5) POR PERSONA: LO QUE PAGÓ (CON CRUCE OPCIONAL POR CATEGORÍA) ────────
  if (intent === 'person_paid') {
    const target: AskNidoPersonTarget = detectedPerson ?? 'self';
    const catRes = extractCategoryFromQuestion(
      ctx.question,
      ctx.categoryRegistry,
      ctx.explicitOverride?.categoryId
    );

    if (catRes.status === 'ambiguous' && catRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias categorías que encajan. ¿Sobre cuál quieres consultar lo pagado?',
        lines: ['Elige la categoría exacta para filtrar los gastos compartidos pagados.'],
        badges: [],
        actions: [],
        clarificationOptions: catRes.candidates.map((c) => ({
          label: c.label,
          override: { intent: 'person_paid', personTarget: target, categoryId: c.id, monthKey },
        })),
      };
    }

    const categoryId = catRes.status === 'matched' ? catRes.categoryId : undefined;
    const catMeta = categoryId ? ctx.categoryRegistry.getMeta(categoryId) : null;
    const catLabel = catMeta
      ? catMeta.archived
        ? `${catMeta.label} (archivada)`
        : catMeta.label
      : null;

    const metrics = computePersonExpenseMetrics(
      sharedMonthTxs,
      ctx.memberAUid,
      ctx.memberBUid,
      categoryId
    );

    const paidAmount =
      target === 'common'
        ? metrics.paidByCommon
        : target === 'self'
          ? ctx.viewerIsMemberA
            ? metrics.paidByA
            : metrics.paidByB
          : ctx.viewerIsMemberA
            ? metrics.paidByB
            : metrics.paidByA;

    const paidCount =
      target === 'common'
        ? metrics.countPaidByCommon
        : target === 'self'
          ? ctx.viewerIsMemberA
            ? metrics.countPaidByA
            : metrics.countPaidByB
          : ctx.viewerIsMemberA
            ? metrics.countPaidByB
            : metrics.countPaidByA;

    const myShareAmount =
      target === 'self'
        ? ctx.viewerIsMemberA
          ? metrics.shareA
          : metrics.shareB
        : target === 'partner'
          ? ctx.viewerIsMemberA
            ? metrics.shareB
            : metrics.shareA
          : null;

    const payerIdForLink =
      target === 'common' ? COMMON_ACCOUNT_ID : target === 'self' ? viewerUid : partnerUid;
    const catPhrase = catLabel ? ` en ${catLabel}` : '';
    const subjectHeadline =
      target === 'common'
        ? `Desde Cuenta común se han pagado ${formatEUR(paidAmount)}${catPhrase} en ${periodLabel}.`
        : target === 'self'
          ? `Has pagado ${formatEUR(paidAmount)}${catPhrase} en ${periodLabel} (${viewerName}).`
          : `${partnerName} ha pagado ${formatEUR(paidAmount)}${catPhrase} en ${periodLabel}.`;

    const lines: string[] = [
      `Incluye ${paidCount} ${paidCount === 1 ? 'gasto compartido registrado' : 'gastos compartidos registrados'}${catPhrase} pagados directamente ${
        target === 'common' ? 'desde Cuenta común' : `por ${target === 'self' ? viewerName : partnerName}`
      } (sobre un total compartido de ${formatEUR(metrics.totalShared)} en ${periodLabel}).`,
    ];

    if (target !== 'common' && myShareAmount !== null) {
      lines.push(
        `No confundir con «lo que le corresponde asumir» (${formatEUR(
          myShareAmount
        )} según el reparto guardado en cada movimiento) ni con la aportación prevista a la Cuenta común. Los gastos pagados desde Cuenta común (${formatEUR(
          metrics.paidByCommon
        )}) no se atribuyen como pago individual a ninguno.`
      );
    } else {
      lines.push(
        'Estos gastos se abonaron directamente desde la Cuenta común y no se atribuyen como pago individual a ninguna persona. Excluye gastos privados, liquidaciones y movimientos de ahorro.'
      );
    }

    if (target !== 'common') {
      lines.push('Excluye gastos privados, liquidaciones y movimientos de ahorro.');
    }

    const badges: AskNidoMetricBadge[] = [
      {
        label: target === 'common' ? 'Pagado desde Cuenta común' : 'Pagado directamente',
        value: formatEUR(paidAmount),
        kind: 'registrado',
      },
      {
        label: 'Movimientos incluidos',
        value: String(paidCount),
        kind: 'info',
      },
      ...(myShareAmount !== null
        ? [
            {
              label: target === 'self' ? 'Te corresponde asumir' : `Le corresponde a ${partnerName}`,
              value: formatEUR(myShareAmount),
              kind: 'info' as const,
            },
          ]
        : [
            {
              label: 'Total compartido',
              value: formatEUR(metrics.totalShared),
              kind: 'info' as const,
            },
          ]),
    ];

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: subjectHeadline,
      lines,
      badges,
      actions: [
        {
          type: 'filter_transactions',
          monthKey,
          categoryId,
          payerId: payerIdForLink || undefined,
          label: catMeta
            ? `Ver pagos en ${catMeta.label}`
            : target === 'common'
              ? 'Ver gastos de Cuenta común'
              : `Ver pagos de ${target === 'self' ? viewerName : partnerName}`,
        },
      ],
    };
  }

  // ── 6) POR PERSONA: LO QUE LE CORRESPONDE ASUMIR (SEGÚN REPARTO GUARDADO) ─
  if (intent === 'person_share') {
    const target: AskNidoPersonTarget =
      detectedPerson && detectedPerson !== 'common' ? detectedPerson : 'self';
    const catRes = extractCategoryFromQuestion(
      ctx.question,
      ctx.categoryRegistry,
      ctx.explicitOverride?.categoryId
    );

    if (catRes.status === 'ambiguous' && catRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias categorías que encajan. ¿De cuál quieres ver lo que corresponde asumir?',
        lines: ['Elige la categoría exacta para calcular el reparto guardado en cada movimiento.'],
        badges: [],
        actions: [],
        clarificationOptions: catRes.candidates.map((c) => ({
          label: c.label,
          override: { intent: 'person_share', personTarget: target, categoryId: c.id, monthKey },
        })),
      };
    }

    const categoryId = catRes.status === 'matched' ? catRes.categoryId : undefined;
    const catMeta = categoryId ? ctx.categoryRegistry.getMeta(categoryId) : null;
    const catLabel = catMeta
      ? catMeta.archived
        ? `${catMeta.label} (archivada)`
        : catMeta.label
      : null;

    const metrics = computePersonExpenseMetrics(
      sharedMonthTxs,
      ctx.memberAUid,
      ctx.memberBUid,
      categoryId
    );

    const shareAmount =
      target === 'self'
        ? ctx.viewerIsMemberA
          ? metrics.shareA
          : metrics.shareB
        : ctx.viewerIsMemberA
          ? metrics.shareB
          : metrics.shareA;

    const paidAmount =
      target === 'self'
        ? ctx.viewerIsMemberA
          ? metrics.paidByA
          : metrics.paidByB
        : ctx.viewerIsMemberA
          ? metrics.paidByB
          : metrics.paidByA;

    const personName = target === 'self' ? viewerName : partnerName;
    const catPhrase = catLabel ? ` en ${catLabel}` : '';
    const headline =
      target === 'self'
        ? `Te corresponde asumir ${formatEUR(shareAmount)}${catPhrase} en ${periodLabel} (${viewerName}).`
        : `A ${partnerName} le corresponde asumir ${formatEUR(shareAmount)}${catPhrase} en ${periodLabel}.`;

    const lines: string[] = [
      `Calculado con el porcentaje de reparto guardado en cada uno de los ${metrics.totalCount} ${
        metrics.totalCount === 1 ? 'gasto compartido registrado' : 'gastos compartidos registrados'
      }${catPhrase} (total compartido: ${formatEUR(metrics.totalShared)}), independientemente de quién los pagara.`,
      `Importe pagado directamente por ${personName}: ${formatEUR(paidAmount)} · Desde Cuenta común: ${formatEUR(
        metrics.paidByCommon
      )}. Esta cifra no es la aportación prevista a la Cuenta común.`,
      'Excluye gastos privados, liquidaciones y movimientos de ahorro.',
    ];

    const badges: AskNidoMetricBadge[] = [
      {
        label: target === 'self' ? 'Te corresponde asumir' : `Le corresponde a ${partnerName}`,
        value: formatEUR(shareAmount),
        kind: 'registrado',
      },
      {
        label: `Pagó directamente (${personName})`,
        value: formatEUR(paidAmount),
        kind: 'info',
      },
      {
        label: 'Total compartido',
        value: formatEUR(metrics.totalShared),
        kind: 'info',
      },
    ];

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline,
      lines,
      badges,
      actions: [
        {
          type: 'filter_transactions',
          monthKey,
          categoryId,
          label: catMeta ? `Ver ${catMeta.label} en Mensual` : `Ver gastos de ${periodLabel}`,
        },
      ],
    };
  }

  // ── 7) PRESUPUESTO RESTANTE DE UNA CATEGORÍA CONCRETA ─────────────────────
  if (intent === 'category_budget_remaining') {
    const catRes = extractCategoryFromQuestion(
      ctx.question,
      ctx.categoryRegistry,
      ctx.explicitOverride?.categoryId
    );

    if (catRes.status === 'ambiguous' && catRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias categorías que encajan. ¿De cuál quieres ver el presupuesto restante?',
        lines: ['Elige la categoría exacta para consultar su límite y lo que queda disponible.'],
        badges: [],
        actions: [],
        clarificationOptions: catRes.candidates.map((c) => ({
          label: c.label,
          override: { intent: 'category_budget_remaining', categoryId: c.id, monthKey },
        })),
      };
    }

    if (catRes.status !== 'matched' || !catRes.categoryId) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: '¿De qué categoría quieres consultar el presupuesto restante?',
        lines: ['Selecciona una categoría para revisar su presupuesto configurado en este periodo.'],
        badges: [],
        actions: [],
        clarificationOptions: ctx.categoryRegistry.activeCategories
          .filter((c) => c.id !== 'liquidacion')
          .slice(0, 5)
          .map((c) => ({
            label: c.label,
            override: { intent: 'category_budget_remaining', categoryId: c.id, monthKey },
          })),
      };
    }

    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    const row = planSummary.categories.find((r) => r.categoryId === catRes.categoryId) ?? null;
    const registered = row?.registered ?? 0;
    const pending = row?.pendingPlanned ?? 0;
    const hasExplicitBudget = row?.hasExplicitBudget ?? false;
    const limit = row?.budgetLimit ?? null;
    const catMeta = ctx.categoryRegistry.getMeta(catRes.categoryId);
    const catLabel = catMeta.archived ? `${catMeta.label} (archivada)` : catMeta.label;

    if (!hasExplicitBudget || limit === null) {
      return {
        kind: 'answer',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `${catLabel} en ${periodLabel}: Sin presupuesto configurado (${formatEUR(registered)} registrados).`,
        lines: [
          '«Sin presupuesto» significa que no hay un límite fijado este mes (distinto de configurar un límite explícito de 0,00 €).',
          pending > 0
            ? `Además hay ${formatEUR(pending)} en recibos previstos pendientes en esta categoría.`
            : 'Incluye solo gastos compartidos registrados (excluye privados, liquidaciones y ahorro).',
        ],
        badges: [
          { label: 'Presupuesto', value: 'Sin presupuesto', kind: 'info' },
          { label: 'Registrado', value: formatEUR(registered), kind: 'registrado' },
          ...(pending > 0 ? [{ label: 'Previsto pendiente', value: formatEUR(pending), kind: 'previsto' as const }] : []),
        ],
        actions: [
          {
            type: 'filter_transactions',
            categoryId: catRes.categoryId,
            monthKey,
            label: `Ver ${catMeta.label} en Mensual`,
          },
          { type: 'open_budget', monthKey, label: 'Configurar presupuesto' },
        ],
      };
    }

    const remainingVsRegistered = roundCents(limit - registered);
    const remainingVsCommitted = roundCents(limit - registered - pending);
    const headline =
      limit === 0
        ? registered > 0
          ? `${catLabel} en ${periodLabel}: límite explícito de 0,00 € superado en ${formatEUR(registered)} registrados.`
          : `${catLabel} en ${periodLabel}: límite explícito de 0,00 € (quedan 0,00 €; 0,00 € registrados).`
        : remainingVsRegistered < 0
          ? `${catLabel} en ${periodLabel}: presupuesto de ${formatEUR(limit)} superado en ${formatEUR(
              Math.abs(remainingVsRegistered)
            )} (${formatEUR(registered)} registrados).`
          : `${catLabel} en ${periodLabel}: quedan ${formatEUR(
              remainingVsRegistered
            )} de ${formatEUR(limit)} frente a lo registrado (${formatEUR(registered)}).`;

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline,
      lines: [
        buildCategoryBreakdownText(registered, pending, hasExplicitBudget, limit),
        'Incluye únicamente gastos compartidos (excluye privados, liquidaciones y movimientos de ahorro).',
      ],
      badges: [
        { label: 'Límite presupuesto', value: formatEUR(limit), kind: 'info' },
        { label: 'Registrado', value: formatEUR(registered), kind: 'registrado' },
        {
          label: remainingVsRegistered < 0 ? 'Exceso registrado' : 'Queda (vs registrado)',
          value: formatEUR(Math.abs(remainingVsRegistered)),
          kind: remainingVsRegistered < 0 ? 'pendiente' : 'aportado',
        },
        ...(pending > 0
          ? [
              { label: 'Previsto pendiente', value: formatEUR(pending), kind: 'previsto' as const },
              {
                label: 'Margen tras pendientes',
                value: formatEUR(Math.max(0, remainingVsCommitted)),
                kind: 'info' as const,
              },
            ]
          : []),
      ],
      actions: [
        {
          type: 'filter_transactions',
          categoryId: catRes.categoryId,
          monthKey,
          label: `Ver ${catMeta.label} en Mensual`,
        },
        { type: 'open_budget', monthKey, label: 'Ver presupuesto' },
      ],
    };
  }

  // ── 8) GASTO Y PRESUPUESTO DE UNA CATEGORÍA CONCRETA ──────────────────────
  if (intent === 'category_spend_and_budget') {
    const catRes = extractCategoryFromQuestion(
      ctx.question,
      ctx.categoryRegistry,
      ctx.explicitOverride?.categoryId
    );

    if (catRes.status === 'ambiguous' && catRes.candidates) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'Hay varias categorías que encajan con tu pregunta. ¿A cuál te refieres?',
        lines: ['Elige la categoría exacta para consultar su gasto registrado y presupuesto.'],
        badges: [],
        actions: [],
        clarificationOptions: catRes.candidates.map((c) => ({
          label: c.label,
          override: { intent: 'category_spend_and_budget', categoryId: c.id, monthKey },
        })),
      };
    }

    if (catRes.status !== 'matched' || !catRes.categoryId) {
      return {
        kind: 'clarification',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: 'No he identificado la categoría que quieres consultar.',
        lines: ['Elige una categoría o indica su nombre exacto en la pregunta.'],
        badges: [],
        actions: [],
        clarificationOptions: ctx.categoryRegistry.activeCategories
          .filter((c) => c.id !== 'liquidacion')
          .slice(0, 5)
          .map((c) => ({
            label: c.label,
            override: { intent: 'category_spend_and_budget', categoryId: c.id, monthKey },
          })),
      };
    }

    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    const row = planSummary.categories.find((r) => r.categoryId === catRes.categoryId) ?? null;
    const registered = row?.registered ?? 0;
    const pending = row?.pendingPlanned ?? 0;
    const hasExplicitBudget = row?.hasExplicitBudget ?? false;
    const limit = row?.budgetLimit ?? null;
    const catMeta = ctx.categoryRegistry.getMeta(catRes.categoryId);
    const catLabel = catMeta.archived ? `${catMeta.label} (archivada)` : catMeta.label;

    if (registered === 0 && pending === 0 && !hasExplicitBudget) {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `En ${periodLabel} no hay gastos compartidos registrados, recibos pendientes ni presupuesto en ${catLabel}.`,
        lines: ['Incluye solo gastos compartidos (excluye gastos privados, liquidaciones y ahorro).'],
        badges: [
          { label: 'Registrado', value: formatEUR(0), kind: 'registrado' },
          { label: 'Presupuesto', value: 'Sin presupuesto', kind: 'info' },
        ],
        actions: [
          {
            type: 'filter_transactions',
            categoryId: catRes.categoryId,
            monthKey,
            label: `Ver ${catMeta.label} en Mensual`,
          },
        ],
      };
    }

    const budgetLine = buildCategoryBreakdownText(registered, pending, hasExplicitBudget, limit);

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `${catLabel} en ${periodLabel}: ${formatEUR(registered)} registrado${
        pending > 0 ? ` y ${formatEUR(pending)} en recibos previstos pendientes` : ''
      }.`,
      lines: [
        budgetLine,
        'Incluye únicamente gastos compartidos (excluye gastos privados, liquidaciones y movimientos de ahorro).',
      ],
      badges: [
        { label: 'Registrado', value: formatEUR(registered), kind: 'registrado' },
        ...(pending > 0 ? [{ label: 'Previsto pendiente', value: formatEUR(pending), kind: 'previsto' as const }] : []),
        {
          label: 'Presupuesto',
          value: hasExplicitBudget && limit !== null ? formatEUR(limit) : 'Sin presupuesto',
          kind: 'info',
        },
      ],
      actions: [
        {
          type: 'filter_transactions',
          categoryId: catRes.categoryId,
          monthKey,
          label: `Filtrar ${catMeta.label}`,
        },
        { type: 'open_budget', monthKey, label: 'Ver presupuesto' },
      ],
    };
  }

  // ── 9) RECIBOS / CARGOS PREVISTOS PENDIENTES ──────────────────────────────
  if (intent === 'pending_recurring_bills') {
    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    if (planSummary.pendingPlannedItems.length === 0) {
      return {
        kind: 'answer',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `No quedan recibos previstos pendientes en ${periodLabel}.`,
        lines: [
          'Todas las plantillas activas aplicables a este mes ya están registradas o marcadas como no producidas este mes.',
        ],
        badges: [{ label: 'Pendiente previsto', value: formatEUR(0), kind: 'previsto' }],
        actions: [{ type: 'scroll_templates', monthKey, label: 'Ver plantillas' }],
      };
    }

    const previewItems = planSummary.pendingPlannedItems
      .slice(0, 4)
      .map((it) => `${it.concept} (${formatEUR(it.amount)}, ${formatDateES(it.dueDate)})`)
      .join(' · ');

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `En ${periodLabel} quedan ${planSummary.pendingPlannedItems.length} ${
        planSummary.pendingPlannedItems.length === 1 ? 'recibo previsto pendiente' : 'recibos previstos pendientes'
      } por ${formatEUR(planSummary.pendingPlannedTotal)}.`,
      lines: [
        `Próximos cargos previstos: ${previewItems}${
          planSummary.pendingPlannedItems.length > 4
            ? ` y ${planSummary.pendingPlannedItems.length - 4} más.`
            : '.'
        }`,
        `Gasto compartido ya registrado este mes: ${formatEUR(planSummary.registeredTotal)}.`,
      ],
      badges: [
        { label: 'Previsto pendiente', value: formatEUR(planSummary.pendingPlannedTotal), kind: 'previsto' },
        { label: 'Ya registrado', value: formatEUR(planSummary.registeredTotal), kind: 'registrado' },
      ],
      actions: [
        { type: 'scroll_templates', monthKey, label: 'Ver plantillas' },
        { type: 'scroll_common_account', monthKey, label: 'Ver Cuenta común' },
      ],
    };
  }

  // ── 10) RESUMEN GENERAL DEL MES ───────────────────────────────────────────
  if (intent === 'month_summary') {
    const planSummary = computeMonthlyPlanSummary({
      monthKey,
      transactions: sharedMonthTxs,
      recurring: ctx.recurring as RecurringExpense[],
      budget,
      categoryRegistry: ctx.categoryRegistry,
    });

    if (
      planSummary.registeredTotal === 0 &&
      planSummary.pendingPlannedTotal === 0 &&
      planSummary.unconsumedBudgetMarginTotal === 0
    ) {
      return {
        kind: 'no_data',
        intent,
        engineUsed,
        periodMonthKey: monthKey,
        periodLabel,
        headline: `En ${periodLabel} no hay gastos compartidos registrados ni previsiones configuradas.`,
        lines: ['Los gastos privados, liquidaciones y ahorro nunca se suman al gasto compartido mensual.'],
        badges: [],
        actions: [{ type: 'jump_to_month', monthKey, label: `Ver ${periodLabel}` }],
      };
    }

    return {
      kind: 'answer',
      intent,
      engineUsed,
      periodMonthKey: monthKey,
      periodLabel,
      headline: `En ${periodLabel} lleváis ${formatEUR(planSummary.registeredTotal)} registrados en gastos compartidos y ${formatEUR(
        planSummary.pendingPlannedTotal
      )} en recibos previstos pendientes.`,
      lines: [
        `Total planificado del mes: ${formatEUR(planSummary.estimatedCloseTotal)} (incluye ${formatEUR(
          planSummary.unconsumedBudgetMarginTotal
        )} de margen variable sin consumir en categorías con presupuesto).`,
        'Excluye gastos privados, liquidaciones y movimientos de ahorro.',
      ],
      badges: [
        { label: 'Registrado compartido', value: formatEUR(planSummary.registeredTotal), kind: 'registrado' },
        { label: 'Recibos pendientes', value: formatEUR(planSummary.pendingPlannedTotal), kind: 'previsto' },
        { label: 'Planificado total', value: formatEUR(planSummary.estimatedCloseTotal), kind: 'info' },
      ],
      actions: [
        { type: 'filter_transactions', monthKey, label: `Ver movimientos de ${periodLabel}` },
        { type: 'scroll_common_account', monthKey, label: 'Ver Cuenta común' },
      ],
    };
  }

  // ── 11) NO ENTENDIDA -> NO ADIVINAR ───────────────────────────────────────
  return {
    kind: 'unsupported',
    intent: 'unknown',
    engineUsed,
    periodMonthKey: monthKey,
    periodLabel,
    headline: 'No estoy seguro de qué consulta quieres hacer y prefiero no adivinar.',
    lines: [
      'Puedo consultar en modo solo lectura: gasto o presupuesto por categoría, cambios frente al mes anterior, lo que pagó cada persona o Cuenta común, lo que corresponde asumir según reparto, aportaciones previstas y metas de ahorro.',
    ],
    badges: [],
    actions: [],
    clarificationOptions: [
      {
        label: 'Aportación gastos y ahorro',
        override: { intent: 'monthly_contributions', monthKey },
      },
      {
        label: 'Mayor subida del mes',
        override: { intent: 'top_category_increase', monthKey },
      },
      {
        label: 'Lo que pagué yo',
        override: { intent: 'person_paid', personTarget: 'self', monthKey },
      },
      {
        label: 'Lo que me corresponde asumir',
        override: { intent: 'person_share', personTarget: 'self', monthKey },
      },
    ],
  };
}

// ─── CONSULTAR EN GEMINI SIN API (PLANTILLAS EDITABLES · CERO ENVÍO) ─────────

export type GeminiPromptFormat = 'quick' | 'detailed';

export interface GeminiExportOptions {
  includeMonthSummary: boolean;
  includeCategoryTotals: boolean;
  includePrevMonthComparison: boolean;
  includeCommonAccountForecast: boolean;
  includeSavingsSummary: boolean;
}

export const DEFAULT_GEMINI_FORMAT: GeminiPromptFormat = 'quick';

export const DEFAULT_GEMINI_EXPORT_OPTIONS: GeminiExportOptions = {
  includeMonthSummary: true,
  includeCategoryTotals: true,
  includePrevMonthComparison: false,
  includeCommonAccountForecast: false,
  includeSavingsSummary: false,
};

/**
 * Construye el texto exacto y editable para que el usuario lo copie manualmente a Gemini.
 * - Dos formatos de plantilla de texto: «Respuesta rápida» (mínimo contexto y respuesta breve)
 *   y «Análisis detallado» (agregados elegidos del periodo y explicación de diferencias).
 * - NUNCA incluye nombres reales (usa "Persona A" / "Persona B"), salarios, conceptos individuales,
 *   notas, extractos, gastos privados ni el histórico completo automáticamente.
 */
export function buildGeminiExportPrompt(params: {
  question: string;
  format?: GeminiPromptFormat;
  monthKey: string;
  todayISO: string;
  sharedTransactions: readonly Transaction[];
  previousMonthSharedTransactions?: readonly Transaction[] | null;
  previousMonthClosed?: boolean;
  isMonthClosed?: boolean;
  recurring: readonly RecurringExpense[];
  budget: MonthlyBudget | null;
  effectiveSplitPctA: number;
  plannedCommonCategoryIds: readonly string[];
  manualBalance: CommonAccountManualBalance | null;
  categoryRegistry: CategoryRegistry;
  expenseSplitRules: HouseholdExpenseSplitRules | null;
  settings: HouseholdSettings | null;
  incomeConfig: HouseholdIncomeConfig | null;
  goals: readonly SavingsGoal[];
  goalMovements: readonly GoalMovement[];
  savedSavingsPlan: MonthlySavingsPlan | null;
  habitualSavingsPlan: HabitualSavingsPlan | null;
  options: GeminiExportOptions;
}): string {
  const format: GeminiPromptFormat = params.format ?? 'detailed';
  const cleanSharedTxs = sanitizeSharedTransactions(params.sharedTransactions);
  const periodLabel = formatMonthLabelES(params.monthKey);
  const trimmedQ = params.question.trim();

  const planSummary = computeMonthlyPlanSummary({
    monthKey: params.monthKey,
    transactions: cleanSharedTxs,
    recurring: params.recurring as RecurringExpense[],
    budget: params.budget,
    categoryRegistry: params.categoryRegistry,
  });

  // Formato «Respuesta rápida»: pregunta + mínimo contexto agregado del periodo + petición de brevedad
  if (format === 'quick') {
    const catRes = trimmedQ
      ? extractCategoryFromQuestion(trimmedQ, params.categoryRegistry)
      : { status: 'none' as const };
    const focusedRow =
      catRes.status === 'matched' && catRes.categoryId
        ? planSummary.categories.find((r) => r.categoryId === catRes.categoryId) ?? null
        : null;

    const lines: string[] = [
      trimmedQ
        ? `Pregunta: ${trimmedQ}`
        : `Pregunta: Resume en pocas líneas cómo va nuestro gasto compartido en ${periodLabel}.`,
      '',
      'Instrucción: Responde de forma breve y directa en español de España (máximo 4-5 líneas). Usa solo las cifras indicadas, no inventes datos y distingue entre gasto registrado, importe previsto y ahorro aportado.',
      '',
      `Contexto mínimo (${periodLabel}, solo totales compartidos anonimizados; sin nombres, salarios, notas ni gastos privados):`,
      `- Gasto compartido del mes: ${formatEUR(planSummary.registeredTotal)} registrados · ${formatEUR(
        planSummary.pendingPlannedTotal
      )} en recibos previstos pendientes · total estimado ${formatEUR(planSummary.estimatedCloseTotal)}.`,
    ];

    if (focusedRow) {
      const budgetText =
        focusedRow.hasExplicitBudget && focusedRow.budgetLimit !== null
          ? `, presupuesto ${formatEUR(focusedRow.budgetLimit)}`
          : ', sin presupuesto configurado';
      lines.push(
        `- Categoría consultada (${focusedRow.label}): registrado ${formatEUR(focusedRow.registered)}${
          focusedRow.pendingPlanned > 0 ? `, pendiente previsto ${formatEUR(focusedRow.pendingPlanned)}` : ''
        }${budgetText}.`
      );
    }

    return lines.join('\n');
  }

  // Formato «Análisis detallado»: agregados adicionales elegidos por el usuario + explicación de diferencias
  const sections: string[] = [
    trimmedQ
      ? `Pregunta: ${trimmedQ}`
      : `Pregunta: Analiza estos agregados de nuestro presupuesto doméstico en ${periodLabel} y explica las principales diferencias.`,
    '',
    'Instrucción: Responde en español de España con un análisis estructurado. Explica las diferencias principales basándote únicamente en las cifras de abajo, sin inventar datos que no figuren y distinguiendo gasto registrado, importe previsto y ahorro aportado.',
  ];

  const anyContextSelected =
    params.options.includeMonthSummary ||
    params.options.includeCategoryTotals ||
    params.options.includePrevMonthComparison ||
    params.options.includeCommonAccountForecast ||
    params.options.includeSavingsSummary;

  if (!anyContextSelected) {
    return sections.join('\n');
  }

  sections.push(
    '',
    `Contexto agregado del periodo (${periodLabel}, solo datos compartidos; sin nombres, salarios, conceptos individuales, notas ni gastos privados):`
  );

  if (params.options.includeMonthSummary) {
    sections.push(
      `- Resumen mensual compartido: ${formatEUR(planSummary.registeredTotal)} ya registrados, ${formatEUR(
        planSummary.pendingPlannedTotal
      )} en recibos previstos pendientes, ${formatEUR(
        planSummary.unconsumedBudgetMarginTotal
      )} en margen variable no consumido (total planificado: ${formatEUR(planSummary.estimatedCloseTotal)}).`
    );
  }

  if (params.options.includeCategoryTotals) {
    const activeRows = planSummary.categories.filter(
      (r) => r.registered > 0 || r.pendingPlanned > 0 || r.hasExplicitBudget
    );
    if (activeRows.length === 0) {
      sections.push('- Desglose por categoría: sin movimientos ni presupuestos compartidos en este mes.');
    } else {
      sections.push('- Totales agregados por categoría:');
      for (const r of activeRows) {
        const budgetPart =
          r.hasExplicitBudget && r.budgetLimit !== null
            ? `, presupuesto ${formatEUR(r.budgetLimit)}`
            : ', sin presupuesto';
        const pendingPart =
          r.pendingPlanned > 0 ? `, pendiente previsto ${formatEUR(r.pendingPlanned)}` : '';
        sections.push(`  · ${r.label}: registrado ${formatEUR(r.registered)}${pendingPart}${budgetPart}`);
      }
    }
  }

  if (params.options.includePrevMonthComparison) {
    const prevMonthKey = shiftMonthKey(params.monthKey, -1);
    const prevClean =
      params.previousMonthSharedTransactions != null
        ? sanitizeSharedTransactions(params.previousMonthSharedTransactions)
        : null;
    const insights = computeMonthlyInsights({
      monthKey: params.monthKey,
      todayISO: params.todayISO,
      isMonthClosed: Boolean(params.isMonthClosed),
      currentMonthTransactions: cleanSharedTxs,
      previousMonthTransactions: prevClean,
      previousMonthClosed: Boolean(params.previousMonthClosed),
      monthlyPlanSummary: planSummary,
      categoryRegistry: params.categoryRegistry,
      uiMode: 'avanzado',
    });

    if (
      insights.comparison.mode === 'open_same_tramo' ||
      insights.comparison.mode === 'past_full_month'
    ) {
      const cutoffDay = insights.comparison.cutoffDay;
      const inWin = (tx: Transaction, mk: string) => {
        if (tx.monthKey !== mk) return false;
        if (cutoffDay === null) return true;
        if (!tx.date.startsWith(`${mk}-`)) return false;
        const d = Number(tx.date.slice(8, 10));
        return Number.isInteger(d) && d >= 1 && d <= cutoffDay;
      };
      const currTot = roundCents(
        cleanSharedTxs.filter((t) => inWin(t, params.monthKey)).reduce((s, t) => s + t.amount, 0)
      );
      const prevTot = roundCents(
        (prevClean ?? []).filter((t) => inWin(t, prevMonthKey)).reduce((s, t) => s + t.amount, 0)
      );
      const diff = roundCents(currTot - prevTot);
      const winDesc =
        cutoffDay !== null
          ? `tramo parcial días 1–${cutoffDay}`
          : 'mes completo';
      sections.push(
        `- Comparativa frente a ${formatMonthLabelES(prevMonthKey)} (${winDesc}): ${formatEUR(
          currTot
        )} registrados frente a ${formatEUR(prevTot)} (${diff >= 0 ? '+' : '−'}${formatEUR(
          Math.abs(diff)
        )}).`
      );
    } else {
      sections.push(
        `- Comparativa frente a ${formatMonthLabelES(prevMonthKey)}: sin tramo comparable disponible.`
      );
    }
  }

  if (params.options.includeCommonAccountForecast) {
    const radar = computeCommonAccountRadar(
      params.monthKey,
      cleanSharedTxs,
      params.recurring as RecurringExpense[],
      params.effectiveSplitPctA,
      {
        todayISO: params.todayISO,
        manualBalance: params.manualBalance,
        budget: params.budget,
        plannedCommonCategoryIds: params.plannedCommonCategoryIds,
        categoryRegistry: params.categoryRegistry,
        expenseSplitRules: params.expenseSplitRules,
        settings: params.settings,
        incomeConfig: params.incomeConfig,
      }
    );
    sections.push(
      `- Cuenta común (previsión mensual): total ${formatEUR(radar.totalMonthlyNeed)} (registrado ${formatEUR(
        radar.registeredCommonTotal
      )}, recibos pendientes ${formatEUR(radar.pendingCommonRecurringTotal)}, margen variable ${formatEUR(
        radar.plannedVariableMarginTotal
      )}). Aportación orientativa: Persona A ${formatEUR(radar.monthlyShareA)} · Persona B ${formatEUR(
        radar.monthlyShareB
      )}.`
    );
  }

  if (params.options.includeSavingsSummary) {
    const resolvedSavings = resolveEffectiveMonthSavingsPlan({
      monthKey: params.monthKey,
      savedPlan: params.savedSavingsPlan,
      habitualPlan: params.habitualSavingsPlan,
      goals: params.goals,
      movements: params.goalMovements,
      refDateISO: params.todayISO,
    });
    const savingsEval = evaluateMonthlySavingsPlan({
      monthKey: params.monthKey,
      plan: resolvedSavings.plan,
      planSource: resolvedSavings.source,
      goals: params.goals,
      movements: params.goalMovements,
      refDateISO: params.todayISO,
    });
    const contrib = computeMonthlyHouseholdContributions({
      monthKey: params.monthKey,
      commonAccountRadar: computeCommonAccountRadar(
        params.monthKey,
        cleanSharedTxs,
        params.recurring as RecurringExpense[],
        params.effectiveSplitPctA,
        {
          todayISO: params.todayISO,
          budget: params.budget,
          plannedCommonCategoryIds: params.plannedCommonCategoryIds,
          categoryRegistry: params.categoryRegistry,
        }
      ),
      savingsEvaluation: savingsEval,
      effectiveSplitPctA: params.effectiveSplitPctA,
      goalMovements: params.goalMovements,
      memberAUid: '',
      memberBUid: '',
    });

    if (resolvedSavings.source === 'none') {
      sections.push(
        `- Ahorro del mes: sin plan configurado (aportado este mes a metas: ${formatEUR(
          savingsEval.totalContributedAll
        )}).`
      );
    } else {
      sections.push(
        `- Ahorro del mes (${
          resolvedSavings.source === 'saved' ? 'plan del mes' : 'plan habitual'
        }): objetivo ${formatEUR(contrib.savings.totalPlanned)} (Persona A ${formatEUR(
          contrib.savings.shareA
        )} · Persona B ${formatEUR(contrib.savings.shareB)}); aportado este mes ${formatEUR(
          savingsEval.totalContributedAll
        )}.`
      );
    }

    const activeGoals = params.goals.filter((g) => !g.archived);
    if (activeGoals.length > 0) {
      const goalSummaries = activeGoals.slice(0, 6).map((g, idx) => {
        const prog = computeGoalProgress(g, params.goalMovements as GoalMovement[], params.todayISO);
        const label = g.type === 'emergencia' ? 'Fondo de emergencia' : `Meta ${idx + 1}`;
        return `${label}: ${formatEUR(prog.savedAmount)}${
          g.targetAmount > 0 ? ` / ${formatEUR(g.targetAmount)}` : ''
        }`;
      });
      sections.push(`- Metas activas (anonimizadas): ${goalSummaries.join(' · ')}.`);
    }
  }

  return sections.join('\n');
}
