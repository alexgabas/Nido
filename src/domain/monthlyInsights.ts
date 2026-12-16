import type { CategoryRegistry } from './categories';
import { daysInMonth, formatMonthLabelES, roundCents, shiftMonthKey } from './finance';
import type { MonthlyPlanSummary } from './monthlyPlanning';
import { LONG_MONTH_LABELS_ES } from './annualBalance';
import type { ExpenseCategory, Transaction, UiMode } from '../types/nido';

export type MonthlyInsightKind = 'category_delta' | 'budget_overrun' | 'pending_recurring';

export type MonthlyInsightAction =
  | { type: 'filter_category'; categoryId: ExpenseCategory; label: string }
  | { type: 'open_budget'; categoryId: ExpenseCategory; label: string }
  | { type: 'view_recurring'; recurringId: string; label: string };

export interface MonthlyInsightItem {
  id: string;
  kind: MonthlyInsightKind;
  text: string;
  categoryId?: ExpenseCategory;
  recurringId?: string;
  /** Enlace contextual disponible en Modo Avanzado. */
  action?: MonthlyInsightAction;
}

export interface MonthlyInsightsComparisonMeta {
  prevMonthKey: string;
  mode: 'open_same_tramo' | 'past_full_month' | 'future_skipped' | 'insufficient_history';
  /** Día límite inclusivo (1..31) usado en ambos meses cuando mode === 'open_same_tramo'. */
  cutoffDay: number | null;
  /** True si el mes anterior era más corto que el día actual y se acotaron ambos tramos. */
  wasCappedToPrevMonthLength: boolean;
}

export interface MonthlyInsightsResult {
  items: MonthlyInsightItem[];
  comparison: MonthlyInsightsComparisonMeta;
}

export interface MonthlyInsightsInput {
  monthKey: string;
  todayISO: string;
  isMonthClosed: boolean;
  currentMonthTransactions: Transaction[];
  /**
   * Movimientos del mes anterior (o compartidos del hogar).
   * `null` indica que aún no se han cargado o falló la lectura bajo demanda.
   */
  previousMonthTransactions: Transaction[] | null;
  /** True si el mes anterior está registrado en monthClosures (cobertura conocida aunque sea 0 €). */
  previousMonthClosed: boolean;
  monthlyPlanSummary: MonthlyPlanSummary;
  categoryRegistry: CategoryRegistry;
  uiMode: UiMode;
}

const MIN_PRIMARY_DELTA_CENTS = 100; // 1 €
const MIN_SECONDARY_DELTA_CENTS = 1500; // 15 € (evita rellenar con ruido menor)

function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

/**
 * Formato EUR compacto en es-ES: omite decimales cuando son ,00 (ej. "42 €", "168 €")
 * y muestra 2 decimales cuando hay céntimos (ej. "103,20 €").
 */
export function formatEURCompact(amount: number): string {
  const rounded = roundCents(amount);
  const abs = Math.abs(rounded);
  const cents = Math.round(abs * 100);
  const isWhole = cents % 100 === 0;
  const formatted = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${formatted} €`;
}

function isSharedRegisteredExpense(tx: Transaction, targetMonthKey: string): boolean {
  if (tx.isPrivate) return false;
  if (tx.isSettlement || tx.category === 'liquidacion') return false;
  if (tx.monthKey !== targetMonthKey) return false;
  return Number.isFinite(tx.amount) && tx.amount > 0;
}

function extractLocalDay(dateISO: string, expectedMonthKey: string): number | null {
  if (typeof dateISO !== 'string' || dateISO.length < 10) return null;
  if (!dateISO.startsWith(`${expectedMonthKey}-`)) return null;
  const day = Number(dateISO.slice(8, 10));
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  return day;
}

function formatPrevMonthReferenceES(prevMonthKey: string, selectedMonthKey: string): string {
  const [prevYearStr, prevMonthStr] = prevMonthKey.split('-');
  const [selYearStr] = selectedMonthKey.split('-');
  const monthIdx = (Number(prevMonthStr) || 1) - 1;
  const monthName = (LONG_MONTH_LABELS_ES[monthIdx] ?? formatMonthLabelES(prevMonthKey)).toLowerCase();
  if (prevYearStr !== selYearStr) {
    return `${monthName} de ${prevYearStr}`;
  }
  return monthName;
}

function formatMonthNameLowerES(monthKey: string): string {
  const monthIdx = (Number(monthKey.slice(5, 7)) || 1) - 1;
  return (LONG_MONTH_LABELS_ES[monthIdx] ?? formatMonthLabelES(monthKey)).toLowerCase();
}

/**
 * Calcula hasta 3 observaciones locales en español natural sobre qué ha cambiado o destaca en el mes.
 * - Solo usa gastos compartidos registrados para comparativas y presupuestos (excluye privados, liquidaciones y ahorros).
 * - No mezcla cargos previstos con gasto real.
 * - En mes abierto compara día 1..N contra el mismo tramo del mes anterior (acotado al último día común si el mes anterior es más corto).
 * - Si no hay historial suficiente en el mes anterior, omite la comparativa sin convertir "sin datos" en 0 € ni dividir por 0.
 * - En Sencillo devuelve como máximo 2 observaciones; en Avanzado hasta 3 con enlaces contextuales.
 */
export function computeMonthlyInsights(input: MonthlyInsightsInput): MonthlyInsightsResult {
  const {
    monthKey,
    todayISO,
    isMonthClosed,
    currentMonthTransactions,
    previousMonthTransactions,
    previousMonthClosed,
    monthlyPlanSummary,
    categoryRegistry,
    uiMode,
  } = input;

  const currentMonthKey = todayISO.slice(0, 7);
  const prevMonthKey = shiftMonthKey(monthKey, -1);
  const maxItems = uiMode === 'sencillo' ? 2 : 3;

  const isFutureMonth = monthKey > currentMonthKey;
  const isOpenCurrentMonth = monthKey === currentMonthKey && !isMonthClosed;

  let comparisonMeta: MonthlyInsightsComparisonMeta = {
    prevMonthKey,
    mode: isFutureMonth ? 'future_skipped' : 'insufficient_history',
    cutoffDay: null,
    wasCappedToPrevMonthLength: false,
  };

  // ── 1) Variaciones por categoría respecto al tramo comparable anterior ─────
  interface CategoryDeltaCandidate {
    categoryId: ExpenseCategory;
    label: string;
    deltaCents: number;
    absDeltaCents: number;
    text: string;
  }

  const categoryDeltaCandidates: CategoryDeltaCandidate[] = [];

  if (!isFutureMonth && previousMonthTransactions !== null) {
    const prevAllShared = previousMonthTransactions.filter((tx) =>
      isSharedRegisteredExpense(tx, prevMonthKey)
    );
    const hasPrevHistory = prevAllShared.length > 0 || previousMonthClosed;

    if (hasPrevHistory) {
      let cutoffDay: number | null = null;
      let wasCapped = false;

      if (isOpenCurrentMonth) {
        const rawTodayDay = Number(todayISO.slice(8, 10));
        const todayDay = Number.isInteger(rawTodayDay)
          ? Math.max(1, Math.min(daysInMonth(monthKey), rawTodayDay))
          : 1;
        const prevMaxDay = daysInMonth(prevMonthKey);
        cutoffDay = Math.min(todayDay, prevMaxDay);
        wasCapped = cutoffDay < todayDay;
        comparisonMeta = {
          prevMonthKey,
          mode: 'open_same_tramo',
          cutoffDay,
          wasCappedToPrevMonthLength: wasCapped,
        };
      } else {
        comparisonMeta = {
          prevMonthKey,
          mode: 'past_full_month',
          cutoffDay: null,
          wasCappedToPrevMonthLength: false,
        };
      }

      const currSharedAll = currentMonthTransactions.filter((tx) =>
        isSharedRegisteredExpense(tx, monthKey)
      );

      const filterByCutoff = (txs: Transaction[], targetMk: string): Transaction[] => {
        if (cutoffDay === null) return txs;
        return txs.filter((tx) => {
          const day = extractLocalDay(tx.date, targetMk);
          return day !== null && day <= cutoffDay;
        });
      };

      const currWindowTxs = filterByCutoff(currSharedAll, monthKey);
      const prevWindowTxs = filterByCutoff(prevAllShared, prevMonthKey);

      // En un mes abierto sin ningún gasto registrado todavía (ej. día 1 por la mañana),
      // evitamos generar falsas caídas respecto al mes anterior.
      const hasCurrentComparableBase = !isOpenCurrentMonth || currWindowTxs.length > 0;

      if (hasCurrentComparableBase) {
        const currByCat = new Map<ExpenseCategory, number>();
        const prevByCat = new Map<ExpenseCategory, number>();
        const allCats = new Set<ExpenseCategory>();

        for (const tx of currWindowTxs) {
          allCats.add(tx.category);
          currByCat.set(tx.category, (currByCat.get(tx.category) ?? 0) + toCents(tx.amount));
        }
        for (const tx of prevWindowTxs) {
          allCats.add(tx.category);
          prevByCat.set(tx.category, (prevByCat.get(tx.category) ?? 0) + toCents(tx.amount));
        }

        const prevMonthRef = formatPrevMonthReferenceES(prevMonthKey, monthKey);

        for (const catId of allCats) {
          const currCents = currByCat.get(catId) ?? 0;
          const prevCents = prevByCat.get(catId) ?? 0;
          const deltaCents = currCents - prevCents;
          const absDeltaCents = Math.abs(deltaCents);
          if (absDeltaCents < MIN_PRIMARY_DELTA_CENTS) continue;

          const label = categoryRegistry.getLabel(catId);
          const amountText = formatEURCompact(absDeltaCents / 100);
          const direction = deltaCents > 0 ? 'más' : 'menos';

          let text: string;
          if (isOpenCurrentMonth) {
            const periodPhrase = wasCapped
              ? `que en los días 1–${cutoffDay} de ${prevMonthRef}`
              : 'que en el mismo tramo del mes anterior';
            text = `Habéis registrado ${amountText} ${direction} en ${label} ${periodPhrase}.`;
          } else {
            text = `Registrasteis ${amountText} ${direction} en ${label} que en ${prevMonthRef}.`;
          }

          categoryDeltaCandidates.push({
            categoryId: catId,
            label,
            deltaCents,
            absDeltaCents,
            text,
          });
        }

        categoryDeltaCandidates.sort((a, b) => {
          if (b.absDeltaCents !== a.absDeltaCents) return b.absDeltaCents - a.absDeltaCents;
          return a.label.localeCompare(b.label, 'es');
        });
      }
    }
  }

  // ── 2) Presupuestos explícitos superados por gasto REAL registrado ─────────
  interface BudgetOverrunCandidate {
    categoryId: ExpenseCategory;
    label: string;
    overrunCents: number;
    budgetLimitCents: number;
    text: string;
  }

  const budgetOverrunCandidates: BudgetOverrunCandidate[] = [];
  for (const row of monthlyPlanSummary.categories) {
    if (!row.hasExplicitBudget || row.budgetLimit === null) continue;
    const registeredCents = toCents(row.registered);
    const limitCents = toCents(row.budgetLimit);
    if (registeredCents <= limitCents) continue;

    const overrunCents = registeredCents - limitCents;
    const overrunText = formatEURCompact(overrunCents / 100);
    const text =
      limitCents === 0
        ? `${row.label} supera su presupuesto de 0 € en ${overrunText}.`
        : `${row.label} supera su presupuesto en ${overrunText}.`;

    budgetOverrunCandidates.push({
      categoryId: row.categoryId,
      label: row.label,
      overrunCents,
      budgetLimitCents: limitCents,
      text,
    });
  }

  budgetOverrunCandidates.sort((a, b) => {
    if (b.overrunCents !== a.overrunCents) return b.overrunCents - a.overrunCents;
    return a.label.localeCompare(b.label, 'es');
  });

  // ── 3) Mayor cargo previsto pendiente de registrar este mes ────────────────
  let topPendingInsight: MonthlyInsightItem | null = null;
  if (!isMonthClosed) {
    const pendingPositive = monthlyPlanSummary.pendingPlannedItems
      .filter((item) => Number.isFinite(item.amount) && item.amount > 0)
      .sort((a, b) => {
        const diff = toCents(b.amount) - toCents(a.amount);
        if (diff !== 0) return diff;
        return a.dueDate.localeCompare(b.dueDate);
      });

    const topPending = pendingPositive[0];
    if (topPending) {
      const amountText = formatEURCompact(topPending.amount);
      const isPastOpen = monthKey < currentMonthKey;
      const monthNameLower = formatMonthNameLowerES(monthKey);
      let text: string;
      if (isPastOpen) {
        text =
          pendingPositive.length === 1
            ? `${topPending.concept} es el único cargo previsto sin registrar en ${monthNameLower}: ${amountText}.`
            : `${topPending.concept} es el mayor cargo previsto sin registrar en ${monthNameLower}: ${amountText}.`;
      } else {
        text =
          pendingPositive.length === 1
            ? `${topPending.concept} es el único cargo previsto que queda este mes: ${amountText}.`
            : `${topPending.concept} es el mayor cargo previsto que queda este mes: ${amountText}.`;
      }

      topPendingInsight = {
        id: `pending_${topPending.recurringId}`,
        kind: 'pending_recurring',
        recurringId: topPending.recurringId,
        categoryId: topPending.category,
        text,
        ...(uiMode === 'avanzado'
          ? {
              action: {
                type: 'view_recurring' as const,
                recurringId: topPending.recurringId,
                label: 'Ver recibo',
              },
            }
          : {}),
      };
    }
  }

  // ── 4) Selección priorizada sin redundancias ni relleno ────────────────────
  const selected: MonthlyInsightItem[] = [];
  const usedCategoryDeltas = new Set<string>();
  const usedBudgetOverruns = new Set<string>();

  const pushCategoryDelta = (candidate: CategoryDeltaCandidate) => {
    usedCategoryDeltas.add(candidate.categoryId);
    selected.push({
      id: `delta_${candidate.categoryId}`,
      kind: 'category_delta',
      categoryId: candidate.categoryId,
      text: candidate.text,
      ...(uiMode === 'avanzado'
        ? {
            action: {
              type: 'filter_category' as const,
              categoryId: candidate.categoryId,
              label: 'Ver categoría',
            },
          }
        : {}),
    });
  };

  const pushBudgetOverrun = (candidate: BudgetOverrunCandidate) => {
    usedBudgetOverruns.add(candidate.categoryId);
    selected.push({
      id: `budget_${candidate.categoryId}`,
      kind: 'budget_overrun',
      categoryId: candidate.categoryId,
      text: candidate.text,
      ...(uiMode === 'avanzado'
        ? {
            action: {
              type: isMonthClosed ? ('filter_category' as const) : ('open_budget' as const),
              categoryId: candidate.categoryId,
              label: isMonthClosed ? 'Ver categoría' : 'Ver presupuesto',
            },
          }
        : {}),
    });
  };

  // Prioridad 1: Principal categoría que explica el cambio frente al mes anterior
  if (categoryDeltaCandidates[0] && selected.length < maxItems) {
    pushCategoryDelta(categoryDeltaCandidates[0]);
  }

  // Prioridad 2: Principal categoría que supera su presupuesto explícito
  if (budgetOverrunCandidates[0] && selected.length < maxItems) {
    pushBudgetOverrun(budgetOverrunCandidates[0]);
  }

  // Prioridad 3: Mayor cargo previsto que queda pendiente este mes
  if (topPendingInsight && selected.length < maxItems) {
    selected.push(topPendingInsight);
  }

  // Si aún queda hueco, añadir segundo presupuesto superado (si existe)
  if (selected.length < maxItems) {
    const secondOverrun = budgetOverrunCandidates.find((c) => !usedBudgetOverruns.has(c.categoryId));
    if (secondOverrun) {
      pushBudgetOverrun(secondOverrun);
    }
  }

  // Si aún queda hueco, añadir segunda variación relevante (>= 15 €) de otra categoría no mencionada
  if (selected.length < maxItems) {
    const secondDelta = categoryDeltaCandidates.find(
      (c) =>
        !usedCategoryDeltas.has(c.categoryId) &&
        !usedBudgetOverruns.has(c.categoryId) &&
        c.absDeltaCents >= MIN_SECONDARY_DELTA_CENTS
    );
    if (secondDelta) {
      pushCategoryDelta(secondDelta);
    }
  }

  return {
    items: selected.slice(0, maxItems),
    comparison: comparisonMeta,
  };
}

// ─── Caché de sesión por hogar para comparativa bajo demanda ─────────────────

interface SharedTxCacheEntry {
  transactions: Transaction[];
  loadedAt: number;
}

class MonthlyInsightsSessionCache {
  private entries = new Map<string, SharedTxCacheEntry>();

  get(householdId: string): SharedTxCacheEntry | null {
    return this.entries.get(householdId) ?? null;
  }

  set(householdId: string, transactions: Transaction[]): void {
    this.entries.set(householdId, { transactions, loadedAt: Date.now() });
  }

  invalidateHousehold(householdId: string): void {
    this.entries.delete(householdId);
  }

  clearAll(): void {
    this.entries.clear();
  }
}

export const monthlyInsightsSessionCache = new MonthlyInsightsSessionCache();
