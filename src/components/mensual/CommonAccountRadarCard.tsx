import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Landmark,
  Lock,
  Pencil,
  Repeat,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  resolveAccountMovementOrigin,
  type CommonAccountBalanceResult,
} from '../../domain/accountBalances';
import { computeCommonAccountRadar } from '../../domain/commonAccountRadar';
import { formatDateES, formatEUR, getTodayLocalISO } from '../../domain/finance';
import { useNido } from '../../context/NidoContext';
import { AccountBalanceCheckPanel } from '../AccountBalanceCheckPanel';
import { AccountContributionDeleteConfirm } from '../AccountContributionDeleteConfirm';
import { CategoryTag } from '../CategoryTag';
import { CommonAccountBreakdownList } from './CommonAccountBreakdownList';
import {
  COMMON_ACCOUNT_ID,
  type AccountMovement,
  type AccountSameDayPolicy,
  type CommonAccountManualBalance,
  type MonthlyBudget,
  type RecurringExpense,
  type Transaction,
  type UiMode,
} from '../../types/nido';

interface CommonAccountRadarCardProps {
  monthKey: string;
  transactions: Transaction[];
  allTransactions: Transaction[];
  accountMovements: AccountMovement[];
  recurring: RecurringExpense[];
  budget: MonthlyBudget | null;
  uiMode: UiMode;
  isClosed: boolean;
  closedMonthKeys: ReadonlySet<string>;
  effectiveSplitPctA: number;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  plannedCategoryIds: string[];
  accountBalance: CommonAccountBalanceResult;
  legacyManualBalanceSuggestion: CommonAccountManualBalance | null;
  memberLabel: (uid: string) => string;
  onSavePlannedCategories: (categoryIds: string[]) => Promise<void>;
  onSaveOpeningBalance: (
    opening: { amount: number; referenceDate: string; sameDayPolicy: AccountSameDayPolicy } | null
  ) => Promise<void>;
  onEditAccountMovement: (movement: AccountMovement) => void;
  onDeleteAccountMovement: (movementId: string) => Promise<void>;
  onConfirmTransactionCharge: (tx: Transaction) => Promise<void>;
  onOpenContributionModal: () => void;
  onOpenBudgetEditor?: () => void;
  onScrollToTemplates?: () => void;
  onOpenSimulator?: () => void;
  focusLedgerMovementId?: string | null;
  onClearFocusLedgerMovementId?: () => void;
}

export const CommonAccountRadarCard: React.FC<CommonAccountRadarCardProps> = ({
  monthKey,
  transactions,
  allTransactions,
  accountMovements,
  recurring,
  budget,
  uiMode,
  isClosed,
  closedMonthKeys,
  effectiveSplitPctA,
  shortNameA,
  shortNameB,
  hasPartner,
  plannedCategoryIds,
  accountBalance,
  legacyManualBalanceSuggestion,
  memberLabel,
  onSavePlannedCategories,
  onSaveOpeningBalance,
  onEditAccountMovement,
  onDeleteAccountMovement,
  onConfirmTransactionCharge,
  onOpenContributionModal,
  onOpenBudgetEditor,
  onScrollToTemplates,
  onOpenSimulator,
  focusLedgerMovementId,
  onClearFocusLedgerMovementId,
}) => {
  const { household, categoryRegistry } = useNido();
  const todayISO = getTodayLocalISO();

  // Panel de configuración inicial del saldo de Cuenta común
  const [openingEditorOpen, setOpeningEditorOpen] = useState(false);
  const [openingAmountInput, setOpeningAmountInput] = useState('');
  const [openingDateInput, setOpeningDateInput] = useState(todayISO);
  const [openingSameDayPolicy, setOpeningSameDayPolicy] =
    useState<AccountSameDayPolicy>('included_in_opening');
  const [usedLegacySuggestion, setUsedLegacySuggestion] = useState(false);
  const [savingOpening, setSavingOpening] = useState(false);
  const [openingFormError, setOpeningFormError] = useState<string | null>(null);

  // Panel de selección de categorías variables financiadas desde Cuenta común
  const [categoriesPanelOpen, setCategoriesPanelOpen] = useState(false);
  const [savingCategories, setSavingCategories] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);

  // Paneles colapsables
  const [showSplitInfo, setShowSplitInfo] = useState(false);
  const [showSimpleBreakdown, setShowSimpleBreakdown] = useState(false);
  const [showAdvancedBreakdown, setShowAdvancedBreakdown] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [highlightedLedgerId, setHighlightedLedgerId] = useState<string | null>(null);
  const [pendingDeleteMovement, setPendingDeleteMovement] = useState<AccountMovement | null>(null);
  const [confirmingTxId, setConfirmingTxId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusLedgerMovementId) return;
    setShowLedger(true);
    if (focusLedgerMovementId !== '__open_ledger__') {
      setHighlightedLedgerId(focusLedgerMovementId);
    }
    onClearFocusLedgerMovementId?.();
  }, [focusLedgerMovementId, onClearFocusLedgerMovementId]);

  useEffect(() => {
    if (!highlightedLedgerId) return;
    const timer = window.setTimeout(() => setHighlightedLedgerId(null), 6500);
    return () => window.clearTimeout(timer);
  }, [highlightedLedgerId]);

  const accountMovementsById = useMemo(() => {
    const map = new Map<string, AccountMovement>();
    for (const m of accountMovements) map.set(m.id, m);
    return map;
  }, [accountMovements]);

  const earlierCommonContributions = useMemo(() => {
    const includedIds = new Set(
      accountBalance.ledgerItems
        .filter((it) => it.source === 'account_movement')
        .map((it) => it.id)
    );
    return accountMovements
      .filter(
        (m) =>
          m.account === COMMON_ACCOUNT_ID &&
          m.kind === 'aportacion' &&
          !includedIds.has(m.id)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [accountMovements, accountBalance.ledgerItems]);

  const totalVisibleMovementsCount =
    (accountBalance.isConfigured ? accountBalance.ledgerItems.length : 0) +
    earlierCommonContributions.length;

  const radar = useMemo(
    () =>
      computeCommonAccountRadar(monthKey, transactions, recurring, effectiveSplitPctA, {
        todayISO,
        manualBalance: null,
        budget,
        plannedCommonCategoryIds: plannedCategoryIds,
        categoryRegistry,
        expenseSplitRules: household?.expenseSplitRules ?? null,
        settings: household?.settings ?? null,
        incomeConfig: household?.incomeConfig ?? null,
      }),
    [
      monthKey,
      transactions,
      recurring,
      effectiveSplitPctA,
      todayISO,
      budget,
      plannedCategoryIds,
      categoryRegistry,
      household?.expenseSplitRules,
      household?.settings,
      household?.incomeConfig,
    ]
  );

  // Opciones de categorías elegibles para planificación variable en Cuenta común
  const selectableCategories = useMemo(() => {
    const selectedSet = new Set(plannedCategoryIds);
    const active = categoryRegistry.activeCategories.filter((c) => c.id !== 'liquidacion');
    const activeIds = new Set(active.map((c) => c.id));
    const extras = plannedCategoryIds
      .filter((id) => !activeIds.has(id) && id !== 'liquidacion')
      .map((id) => categoryRegistry.getMeta(id));
    return [...active, ...extras].map((c) => ({
      ...c,
      selected: selectedSet.has(c.id),
      hasBudget:
        budget?.limits !== undefined &&
        Object.prototype.hasOwnProperty.call(budget.limits, c.id) &&
        typeof budget.limits[c.id] === 'number' &&
        Number.isFinite(budget.limits[c.id]) &&
        (budget.limits[c.id] ?? -1) >= 0,
      budgetLimit:
        budget?.limits !== undefined &&
        Object.prototype.hasOwnProperty.call(budget.limits, c.id)
          ? (budget.limits[c.id] ?? null)
          : null,
    }));
  }, [categoryRegistry, plannedCategoryIds, budget]);

  const openOpeningEditor = () => {
    setOpeningFormError(null);
    if (accountBalance.openingBalance) {
      setOpeningAmountInput(String(accountBalance.openingBalance.amount).replace('.', ','));
      setOpeningDateInput(accountBalance.openingBalance.referenceDate);
      setOpeningSameDayPolicy(accountBalance.openingBalance.sameDayPolicy);
      setUsedLegacySuggestion(false);
    } else if (legacyManualBalanceSuggestion) {
      setOpeningAmountInput(String(legacyManualBalanceSuggestion.amount).replace('.', ','));
      setOpeningDateInput(legacyManualBalanceSuggestion.referenceDate || todayISO);
      setOpeningSameDayPolicy('included_in_opening');
      setUsedLegacySuggestion(true);
    } else {
      setOpeningAmountInput('');
      setOpeningDateInput(todayISO);
      setOpeningSameDayPolicy('included_in_opening');
      setUsedLegacySuggestion(false);
    }
    setOpeningEditorOpen(true);
  };

  const handleSaveOpeningSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = openingAmountInput.trim().replace(/\s+/g, '').replace(',', '.');
    const parsed = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(parsed) || parsed < 0) {
      setOpeningFormError('Introduce un importe válido igual o mayor que 0 €.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDateInput)) {
      setOpeningFormError('Selecciona una fecha de referencia válida.');
      return;
    }
    setSavingOpening(true);
    setOpeningFormError(null);
    try {
      await onSaveOpeningBalance({
        amount: Math.round(parsed * 100) / 100,
        referenceDate: openingDateInput,
        sameDayPolicy: openingSameDayPolicy,
      });
      setOpeningEditorOpen(false);
    } catch (err) {
      setOpeningFormError(
        err instanceof Error ? err.message : 'No se pudo guardar el saldo inicial.'
      );
    } finally {
      setSavingOpening(false);
    }
  };

  const handleClearOpeningBalance = async () => {
    setSavingOpening(true);
    setOpeningFormError(null);
    try {
      await onSaveOpeningBalance(null);
      setOpeningEditorOpen(false);
      setOpeningAmountInput('');
    } catch (err) {
      setOpeningFormError(
        err instanceof Error ? err.message : 'No se pudo quitar la configuración inicial.'
      );
    } finally {
      setSavingOpening(false);
    }
  };

  const handleConfirmDeleteMovement = async (movementId: string) => {
    await onDeleteAccountMovement(movementId);
  };

  const handleConfirmCharge = async (tx: Transaction) => {
    if (confirmingTxId || closedMonthKeys.has(tx.monthKey)) return;
    setConfirmingTxId(tx.id);
    try {
      await onConfirmTransactionCharge(tx);
    } finally {
      setConfirmingTxId(null);
    }
  };

  const handleTogglePlannedCategory = async (catId: string) => {
    if (isClosed || savingCategories) return;
    setSavingCategories(true);
    setCategoriesError(null);
    const exists = plannedCategoryIds.includes(catId);
    const next = exists
      ? plannedCategoryIds.filter((id) => id !== catId)
      : [...plannedCategoryIds, catId];
    try {
      await onSavePlannedCategories(next);
    } catch (err) {
      setCategoriesError(
        err instanceof Error ? err.message : 'No se pudo actualizar la selección de categorías.'
      );
    } finally {
      setSavingCategories(false);
    }
  };

  const formatDaysBadge = (days: number) => {
    if (days <= 0) return 'Hoy';
    if (days === 1) return 'Mañana';
    return `En ${days} días`;
  };

  const splitPctB = Math.round((100 - radar.defaultSplitPctA) * 10) / 10;

  // Formulario de configuración inicial explícita de Cuenta común
  const openingBalanceEditorForm = (
    <form
      onSubmit={(e) => void handleSaveOpeningSubmit(e)}
      data-testid="common-opening-balance-form"
      className="rounded-xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
    >
      <div className="space-y-0.5">
        <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
          {accountBalance.isConfigured
            ? 'Ajustar saldo de partida de Cuenta común'
            : 'Configurar saldo de partida de Cuenta común'}
        </p>
        <p className="text-[11px] text-slate-600 dark:text-slate-300">
          A partir de este punto, Nido calculará el saldo registrado sumando aportaciones y restando
          gastos cargados de Cuenta común (sin modificar el histórico ni meses cerrados).
        </p>
      </div>

      {usedLegacySuggestion && legacyManualBalanceSuggestion && (
        <div className="rounded-lg bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/15 border border-[#0E5A64]/25 px-3 py-2 text-[11px] text-[#0E5A64] dark:text-[#5EEAD4]">
          Sugerencia precargada desde tu saldo manual anterior (
          <strong>{formatEUR(legacyManualBalanceSuggestion.amount)}</strong> del{' '}
          {formatDateES(legacyManualBalanceSuggestion.referenceDate)}). Revisa el importe y la fecha
          antes de confirmar.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Saldo de partida (€)
          </span>
          <input
            type="text"
            inputMode="decimal"
            data-testid="common-opening-amount-input"
            value={openingAmountInput}
            onChange={(e) => setOpeningAmountInput(e.target.value)}
            placeholder="Ej. 850,00"
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Fecha de referencia
          </span>
          <input
            type="date"
            data-testid="common-opening-date-input"
            value={openingDateInput}
            onChange={(e) => setOpeningDateInput(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold"
          />
        </label>
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          ¿Qué ocurre con los movimientos del mismo día ({formatDateES(openingDateInput)})?
        </legend>
        <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] cursor-pointer text-xs">
          <input
            type="radio"
            name="common-same-day-policy"
            data-testid="common-policy-included"
            checked={openingSameDayPolicy === 'included_in_opening'}
            onChange={() => setOpeningSameDayPolicy('included_in_opening')}
            className="mt-0.5"
          />
          <span>
            <strong>Ya están incluidos en este saldo</strong> — solo se sumarán o restarán los
            movimientos con fecha posterior al {formatDateES(openingDateInput)}.
          </span>
        </label>
        <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] cursor-pointer text-xs">
          <input
            type="radio"
            name="common-same-day-policy"
            data-testid="common-policy-count-after"
            checked={openingSameDayPolicy === 'count_after_opening'}
            onChange={() => setOpeningSameDayPolicy('count_after_opening')}
            className="mt-0.5"
          />
          <span>
            <strong>Es el saldo al empezar ese día</strong> — también cuentan las aportaciones y
            gastos registrados el {formatDateES(openingDateInput)}.
          </span>
        </label>
      </fieldset>

      {openingFormError && (
        <p className="text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5]">
          {openingFormError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          data-testid="common-opening-save-btn"
          disabled={savingOpening}
          className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-semibold disabled:opacity-50"
        >
          {savingOpening ? 'Guardando...' : 'Confirmar saldo de partida'}
        </button>
        {accountBalance.isConfigured && (
          <button
            type="button"
            disabled={savingOpening}
            onClick={() => void handleClearOpeningBalance()}
            className="min-h-[44px] px-3.5 rounded-xl border border-red-200 dark:border-red-900/60 text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5] hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Desactivar seguimiento</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpeningEditorOpen(false)}
          className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
        >
          Cancelar
        </button>
      </div>
    </form>
  );

  // Bloque unificado de Saldo registrado en Nido (single source of truth)
  const registeredBalanceBlock = (
    <div
      data-testid="common-account-balance-block"
      className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Saldo registrado en Nido · Cuenta común
          </p>
          {accountBalance.isConfigured && accountBalance.registeredBalance !== null ? (
            <>
              <p
                data-testid="common-registered-balance-value"
                className={`font-display text-2xl sm:text-3xl font-bold tabular-nums ${
                  accountBalance.registeredBalance < 0
                    ? 'text-[#B42318] dark:text-[#FCA5A5]'
                    : 'text-[#0E5A64] dark:text-[#5EEAD4]'
                }`}
              >
                {formatEUR(accountBalance.registeredBalance)}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Desde {formatDateES(accountBalance.openingBalance!.referenceDate)} (
                {accountBalance.openingBalance!.sameDayPolicy === 'included_in_opening'
                  ? 'movimientos de ese día ya incluidos'
                  : 'cuentan los movimientos desde ese mismo día'}
                ). No es el saldo en vivo del banco.
              </p>
            </>
          ) : (
            <>
              <p
                data-testid="common-balance-unconfigured"
                className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
              >
                Saldo de partida sin configurar
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Configura el saldo inicial y su fecha para calcular el saldo registrado (Nido no
                asume 0 € como saldo del banco).
              </p>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="common-radar-record-contribution-btn"
            onClick={onOpenContributionModal}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <ArrowUpCircle className="w-4 h-4 shrink-0" />
            <span>Registrar aportación</span>
          </button>
          {!openingEditorOpen && (
            <button
              type="button"
              data-testid="common-configure-opening-btn"
              onClick={openOpeningEditor}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>
                {accountBalance.isConfigured ? 'Ajustar partida' : 'Configurar saldo inicial'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Aportado este mes vs Aportación prevista (siempre visible, aunque no haya saldo de partida) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Aportado este mes (Cuenta común)
          </p>
          <p
            data-testid="common-monthly-contributed-total"
            className="font-display text-lg font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80]"
          >
            {formatEUR(accountBalance.monthlyContributedTotal)}
          </p>
          {hasPartner ? (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {shortNameA}: <strong>{formatEUR(accountBalance.monthlyContributedA)}</strong> ·{' '}
              {shortNameB}: <strong>{formatEUR(accountBalance.monthlyContributedB)}</strong>
            </p>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Transferencias anotadas en {monthKey}
            </p>
          )}
          {accountBalance.monthlyOtherInflowsTotal > 0 && (
            <p
              data-testid="common-monthly-other-inflows"
              className="text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] tabular-nums pt-0.5"
            >
              Ingresos de otros: <strong>{formatEUR(accountBalance.monthlyOtherInflowsTotal)}</strong>{' '}
              (aparte)
            </p>
          )}
        </div>

        <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Aportación prevista este mes
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(radar.totalMonthlyNeed)}
          </p>
          {hasPartner && radar.totalMonthlyNeed > 0 ? (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {shortNameA}: <strong>{formatEUR(radar.monthlyShareA)}</strong> · {shortNameB}:{' '}
              <strong>{formatEUR(radar.monthlyShareB)}</strong>
            </p>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Según gastos, recibos y margen variable
            </p>
          )}
        </div>
      </div>

      {/* Fórmula resumida desde la fecha de referencia */}
      {accountBalance.isConfigured && accountBalance.openingBalance && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums pt-1 border-t border-slate-200/70 dark:border-slate-800">
          <span>
            Partida: <strong>{formatEUR(accountBalance.openingBalance.amount)}</strong>
          </span>
          <span className="text-[#15803D] dark:text-[#4ADE80]">
            + Entradas: <strong>{formatEUR(accountBalance.confirmedInflowsTotal)}</strong>
          </span>
          <span className="text-[#B42318] dark:text-[#FCA5A5]">
            − Gastos cargados: <strong>{formatEUR(accountBalance.chargedOutflowsTotal)}</strong> (
            {accountBalance.chargedOutflowsCount})
          </span>
          {accountBalance.confirmedWithdrawalsTotal > 0 && (
            <span className="text-[#B42318] dark:text-[#FCA5A5]">
              − Retiradas: <strong>{formatEUR(accountBalance.confirmedWithdrawalsTotal)}</strong>
            </span>
          )}
        </div>
      )}

      {/* Recibos programados pendientes de confirmar cargo */}
      {accountBalance.unconfirmedRecurringOutflows.length > 0 && (
        <div
          data-testid="common-unconfirmed-recurring-block"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 space-y-2 text-xs text-amber-950 dark:text-amber-200"
        >
          <div className="space-y-0.5">
            <p className="font-bold flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span>
                Recibos programados sin confirmar cargo ({accountBalance.unconfirmedRecurringOutflows.length}{' '}
                · {formatEUR(accountBalance.unconfirmedRecurringOutflowsTotal)})
              </span>
            </p>
            <p className="text-[11px] opacity-90">
              No se descuentan del saldo automáticamente al llegar su fecha. Pulsa «Confirmar
              cargo» cuando ya se hayan cobrado en el banco.
            </p>
          </div>
          <ul className="space-y-1.5">
            {accountBalance.unconfirmedRecurringOutflows.map((tx) => {
              const txClosed = closedMonthKeys.has(tx.monthKey);
              const isDue = tx.date <= todayISO;
              return (
                <li
                  key={tx.id}
                  data-testid={`radar-unconfirmed-row-${tx.id}`}
                  className={`rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 border ${
                    highlightedLedgerId === tx.id
                      ? 'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/25 border-[#0E5A64] ring-1 ring-[#0E5A64]/45'
                      : 'bg-white/85 dark:bg-[#132025] border-amber-200/80 dark:border-amber-800/50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                      {tx.concept}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatDateES(tx.date)} · <strong>{formatEUR(tx.amount)}</strong> ·{' '}
                      {isDue ? 'Fecha alcanzada · pendiente de confirmar' : 'Programado'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid={`confirm-charge-radar-${tx.id}`}
                    disabled={txClosed || confirmingTxId === tx.id}
                    onClick={() => void handleConfirmCharge(tx)}
                    className="min-h-[40px] px-3 rounded-lg bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {txClosed
                        ? 'Mes cerrado'
                        : confirmingTxId === tx.id
                          ? 'Confirmando...'
                          : 'Confirmar cargo'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {accountBalance.isConfigured && accountBalance.futureRegisteredOutflows.length > 0 && (
        <div
          data-testid="common-future-outflows-notice"
          className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-[11px] text-amber-950 dark:text-amber-200"
        >
          Hay {accountBalance.futureRegisteredOutflows.length}{' '}
          {accountBalance.futureRegisteredOutflows.length === 1
            ? 'gasto con fecha futura'
            : 'gastos con fecha futura'}{' '}
          en Cuenta común ({formatEUR(accountBalance.futureRegisteredOutflowsTotal)}) que todavía no
          se restan del saldo hasta su fecha de cargo.
        </div>
      )}

      {/* Herramienta de solo lectura «Comprobar saldo» + acceso al detalle de movimientos (Sencillo y Avanzado) */}
      <div className="pt-1 flex flex-wrap items-center gap-2">
        <AccountBalanceCheckPanel
          account={COMMON_ACCOUNT_ID}
          openingBalance={accountBalance.openingBalance}
          accountMovements={accountMovements}
          transactions={allTransactions}
          ledgerCount={accountBalance.ledgerItems.length}
          onOpenMovementsLedger={() => setShowLedger(true)}
          uiMode={uiMode}
          testIdPrefix="common"
        />

        {(accountBalance.isConfigured || earlierCommonContributions.length > 0) && (
          <button
            type="button"
            data-testid="common-toggle-ledger-btn"
            aria-expanded={showLedger}
            onClick={() => setShowLedger((v) => !v)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <span>
              {showLedger
                ? 'Ocultar movimientos del saldo'
                : accountBalance.isConfigured
                  ? `Ver movimientos del saldo (${totalVisibleMovementsCount})`
                  : `Ver aportaciones registradas (${earlierCommonContributions.length})`}
            </span>
            {showLedger ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Detalle de movimientos del saldo */}
      {(accountBalance.isConfigured || earlierCommonContributions.length > 0) && showLedger && (
        <div
          data-testid="common-balance-ledger"
          className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 overflow-hidden"
        >
          {accountBalance.isConfigured &&
            (accountBalance.ledgerItems.length === 0 ? (
              <p className="p-3 text-xs text-slate-500 dark:text-slate-400">
                Sin entradas ni salidas cargadas desde el{' '}
                {formatDateES(accountBalance.openingBalance!.referenceDate)}.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                {accountBalance.ledgerItems.slice(0, 40).map((item) => {
                  const fullMovement =
                    item.source === 'account_movement'
                      ? accountMovementsById.get(item.id)
                      : undefined;
                  const monthLocked = closedMonthKeys.has(item.monthKey);
                  const canEdit = Boolean(
                    fullMovement && fullMovement.kind === 'aportacion' && !monthLocked
                  );
                  const canDelete = Boolean(fullMovement && !monthLocked);
                  const isOtherOrigin = item.contributorOrigin === 'other';
                  const contributorLabel = isOtherOrigin
                    ? 'Otros'
                    : item.contributorUid === COMMON_ACCOUNT_ID
                      ? 'Cuenta común'
                      : memberLabel(item.contributorUid);
                  const recordedDifferent =
                    item.source === 'account_movement' &&
                    item.recordedByUid &&
                    (isOtherOrigin || item.recordedByUid !== item.contributorUid);
                  return (
                    <li
                      key={`${item.source}_${item.id}`}
                      data-testid={`common-ledger-row-${item.id}`}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        highlightedLedgerId === item.id
                          ? 'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/25 ring-1 ring-inset ring-[#0E5A64]/45'
                          : ''
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                            {item.concept}
                          </span>
                          {item.category && <CategoryTag category={item.category} size="xs" />}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateES(item.date)} ·{' '}
                          {item.source === 'account_movement'
                            ? `${isOtherOrigin ? 'Origen' : item.kind === 'retirada' ? 'Retira' : 'Aporta'}: ${contributorLabel}${
                                recordedDifferent
                                  ? ` · Registrado por ${memberLabel(item.recordedByUid)}`
                                  : ''
                              }${
                                item.updatedByUid
                                  ? ` · Corregido por ${memberLabel(item.updatedByUid)}`
                                  : ''
                              }`
                            : 'Gasto cargado de Cuenta común'}
                          {item.note ? ` · ${item.note}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={`font-mono-num font-bold whitespace-nowrap ${
                            item.signedAmount >= 0
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#B42318] dark:text-[#FCA5A5]'
                          }`}
                        >
                          {item.signedAmount >= 0
                            ? `+${formatEUR(item.signedAmount)}`
                            : formatEUR(item.signedAmount)}
                        </span>
                        {canEdit && fullMovement && (
                          <button
                            type="button"
                            data-testid={`common-edit-movement-${item.id}`}
                            aria-label={`Editar aportación del ${formatDateES(item.date)}`}
                            onClick={() => onEditAccountMovement(fullMovement)}
                            className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && fullMovement && (
                          <button
                            type="button"
                            data-testid={`common-delete-movement-${item.id}`}
                            aria-label={`Eliminar movimiento del ${formatDateES(item.date)}`}
                            onClick={() => setPendingDeleteMovement(fullMovement)}
                            className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ))}

          {earlierCommonContributions.length > 0 && (
            <div
              data-testid="common-earlier-contributions"
              className={
                accountBalance.isConfigured
                  ? 'border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40'
                  : ''
              }
            >
              <p className="px-3 py-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                {accountBalance.isConfigured
                  ? 'Aportaciones anteriores al saldo de partida (no alteran el saldo calculado)'
                  : 'Aportaciones registradas en Cuenta común'}
              </p>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                {earlierCommonContributions.map((m) => {
                  const isOtherOrigin = resolveAccountMovementOrigin(m) === 'other';
                  const monthLocked = closedMonthKeys.has(m.monthKey);
                  const recordedDifferent =
                    m.recordedByUid && (isOtherOrigin || m.recordedByUid !== m.contributorUid);
                  return (
                    <li
                      key={m.id}
                      data-testid={`common-ledger-row-${m.id}`}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        highlightedLedgerId === m.id
                          ? 'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/25 ring-1 ring-inset ring-[#0E5A64]/45'
                          : 'bg-white dark:bg-[#132025]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                          {isOtherOrigin
                            ? 'Ingreso de otros en Cuenta común'
                            : 'Aportación a Cuenta común'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateES(m.date)} · {isOtherOrigin ? 'Origen' : 'Aporta'}:{' '}
                          {isOtherOrigin ? 'Otros' : memberLabel(m.contributorUid)}
                          {recordedDifferent
                            ? ` · Registrado por ${memberLabel(m.recordedByUid)}`
                            : ''}
                          {m.updatedByUid
                            ? ` · Corregido por ${memberLabel(m.updatedByUid)}`
                            : ''}
                          {m.note ? ` · ${m.note}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono-num font-bold whitespace-nowrap text-[#15803D] dark:text-[#4ADE80]">
                          +{formatEUR(m.amount)}
                        </span>
                        {!monthLocked && (
                          <>
                            <button
                              type="button"
                              data-testid={`common-edit-movement-${m.id}`}
                              aria-label={`Editar aportación del ${formatDateES(m.date)}`}
                              onClick={() => onEditAccountMovement(m)}
                              className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`common-delete-movement-${m.id}`}
                              aria-label={`Eliminar movimiento del ${formatDateES(m.date)}`}
                              onClick={() => setPendingDeleteMovement(m)}
                              className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <AccountContributionDeleteConfirm
        movement={pendingDeleteMovement}
        memberLabel={memberLabel}
        onCancel={() => setPendingDeleteMovement(null)}
        onConfirmDelete={handleConfirmDeleteMovement}
      />
    </div>
  );

  // ─── MODO SENCILLO ──────────────────────────────────────────────────────────
  if (uiMode === 'sencillo') {
    return (
      <section
        aria-label="Cuenta común este mes"
        className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold">Cuenta común este mes</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saldo registrado en Nido y previsión mensual
              </p>
            </div>
          </div>
        </div>

        {registeredBalanceBlock}
        {openingEditorOpen && openingBalanceEditorForm}

        {radar.totalMonthlyNeed > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              Ya registrados en Cuenta común este mes: {formatEUR(radar.registeredCommonTotal)} ·
              Pendientes: {formatEUR(radar.pendingCommonRecurringTotal)}
              {radar.plannedVariableMarginTotal > 0
                ? ` · Margen variable planificado: ${formatEUR(radar.plannedVariableMarginTotal)}`
                : ''}
            </p>
          </div>
        )}

        {radar.hasMissingSalaryData && (
          <div
            role="alert"
            className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-700/60 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Algunas partidas usan «Según salarios», pero aún no hay ingresos guardados en
              Ajustes → Ingresos y reparto.
            </span>
          </div>
        )}

        {radar.next5DaysItems.length > 0 && (
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 space-y-1.5">
            <p className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span>
                Próximos 5 días: {formatEUR(radar.next5DaysTotal)} ({radar.next5DaysItems.length}{' '}
                {radar.next5DaysItems.length === 1 ? 'cargo' : 'cargos'})
              </span>
            </p>
            <ul className="space-y-1 text-xs text-amber-950 dark:text-amber-100">
              {radar.next5DaysItems.map((it) => (
                <li key={it.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {it.concept} ({formatDaysBadge(it.daysUntil)})
                  </span>
                  <span className="font-bold tabular-nums shrink-0">{formatEUR(it.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {radar.breakdownItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="simple-radar-toggle-breakdown"
              onClick={() => setShowSimpleBreakdown((v) => !v)}
              aria-expanded={showSimpleBreakdown}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#0E5A64]/30 dark:border-[#2AA1AE]/40 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5"
            >
              <span>
                {showSimpleBreakdown ? 'Ocultar detalle por partida' : 'Ver detalle por partida'}
              </span>
              {showSimpleBreakdown ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
          </div>
        )}

        {showSimpleBreakdown && radar.breakdownItems.length > 0 && (
          <CommonAccountBreakdownList
            items={radar.breakdownItems}
            total={radar.totalMonthlyNeed}
            shareA={radar.monthlyShareA}
            shareB={radar.monthlyShareB}
            shortNameA={shortNameA}
            shortNameB={shortNameB}
            hasPartner={hasPartner}
            compact
          />
        )}
      </section>
    );
  }

  // ─── MODO AVANZADO ──────────────────────────────────────────────────────────
  return (
    <section
      aria-label="Radar y aportaciones a la Cuenta común"
      className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
    >
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold">
              Cuenta común · Saldo, aportaciones y radar
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Saldo calculado a partir de movimientos, necesidad prevista del mes y vencimientos sin
              duplicar importes.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenSimulator && (
            <button
              type="button"
              data-testid="open-month-simulator-btn"
              onClick={onOpenSimulator}
              className="min-h-[44px] px-3 rounded-xl border border-[#0E5A64]/35 dark:border-[#5EEAD4]/40 bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/15 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/12 dark:hover:bg-[#2AA1AE]/25 inline-flex items-center gap-1.5"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Simular un mes</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCategoriesPanelOpen((v) => !v)}
            aria-expanded={categoriesPanelOpen}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Categorías variables ({plannedCategoryIds.length})</span>
          </button>
          {onScrollToTemplates && (
            <button
              type="button"
              onClick={onScrollToTemplates}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>Ver plantillas</span>
            </button>
          )}
        </div>
      </div>

      {/* Saldo registrado en Nido (única fuente de verdad, dentro del radar) */}
      {registeredBalanceBlock}
      {openingEditorOpen && openingBalanceEditorForm}

      {/* 4 métricas principales de previsión del mes */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Registrado en Cuenta común
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(radar.registeredCommonTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {radar.registeredCommonCount}{' '}
            {radar.registeredCommonCount === 1 ? 'gasto registrado' : 'gastos registrados'}
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Cargos previstos pendientes
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(radar.pendingCommonRecurringTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {radar.pendingCommonRecurringItems.length}{' '}
            {radar.pendingCommonRecurringItems.length === 1
              ? 'recibo pendiente'
              : 'recibos pendientes'}
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Margen variable planificado
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(radar.plannedVariableMarginTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {plannedCategoryIds.length === 0
              ? 'Ninguna categoría variable elegida'
              : `${plannedCategoryIds.length} ${plannedCategoryIds.length === 1 ? 'categoría elegida' : 'categorías elegidas'}`}
          </p>
        </div>

        <div className="rounded-xl bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/10 border border-[#0E5A64]/25 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4]">
            Necesidad mensual total
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4]">
            {formatEUR(radar.totalMonthlyNeed)}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
            Pendiente del mes: {formatEUR(radar.requiredAvailableTotal)}
          </p>
        </div>
      </div>

      {/* Aportación orientativa por miembro + desglose por partida */}
      {radar.totalMonthlyNeed > 0 && (
        <div
          data-testid="advanced-radar-contribution-box"
          className="rounded-xl bg-[#0E5A64]/5 dark:bg-[#2AA1AE]/10 border border-[#0E5A64]/20 p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
                Aportación prevista para gastos (Cuenta común)
              </p>
              {hasPartner ? (
                <p className="text-sm font-semibold text-[#0F1F24] dark:text-[#F0F5F6] tabular-nums">
                  {shortNameA}: <strong>{formatEUR(radar.monthlyShareA)}</strong> · {shortNameB}:{' '}
                  <strong>{formatEUR(radar.monthlyShareB)}</strong>
                </p>
              ) : (
                <p className="text-sm font-semibold text-[#0F1F24] dark:text-[#F0F5F6] tabular-nums">
                  Total previsto: <strong>{formatEUR(radar.totalMonthlyNeed)}</strong>
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {radar.breakdownItems.length > 0 && (
                <button
                  type="button"
                  data-testid="advanced-radar-toggle-breakdown"
                  onClick={() => setShowAdvancedBreakdown((v) => !v)}
                  aria-expanded={showAdvancedBreakdown}
                  className="min-h-[44px] px-2.5 rounded-lg text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/10 inline-flex items-center gap-1"
                >
                  <span>{showAdvancedBreakdown ? 'Ocultar desglose' : 'Ver desglose'}</span>
                  {showAdvancedBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSplitInfo((v) => !v)}
                aria-expanded={showSplitInfo}
                className="min-h-[44px] px-2.5 rounded-lg text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/10 inline-flex items-center gap-1"
              >
                <Info className="w-3.5 h-3.5" />
                <span>Cómo se reparte</span>
              </button>
            </div>
          </div>

          {radar.hasMissingSalaryData && (
            <div
              role="alert"
              className="rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-700/60 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Hay partidas configuradas en modo «Según salarios», pero todavía no tenéis ingresos
                netos guardados en Ajustes → Ingresos y reparto.
              </span>
            </div>
          )}

          {showSplitInfo && (
            <div className="pt-2 border-t border-[#0E5A64]/15 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <p>
                {radar.usesExpenseSplitRules
                  ? 'Se aplican las reglas de reparto por categoría y plantilla para gastos pendientes y presupuesto variable; los gastos ya registrados conservan su reparto guardado.'
                  : `Reparto base del hogar: ${shortNameA} ${radar.defaultSplitPctA}% · ${shortNameB} ${splitPctB}%.${
                      radar.hasCustomSplitOverrides
                        ? ' Se respetan los repartos específicos configurados en cada movimiento o plantilla de Cuenta común.'
                        : ' Aplicado a todos los cargos y margen variable de Cuenta común.'
                    }`}
              </p>
              <p>
                El redondeo se reconcilia al céntimo exacto ({formatEUR(radar.monthlyShareA)} +{' '}
                {formatEUR(radar.monthlyShareB)} = {formatEUR(radar.totalMonthlyNeed)}).
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Las aportaciones aumentan el saldo de Cuenta común, pero no cuentan como salario ni
                reducen vuestros presupuestos ni estadísticas de gasto.
              </p>
            </div>
          )}

          {showAdvancedBreakdown && radar.breakdownItems.length > 0 && (
            <CommonAccountBreakdownList
              items={radar.breakdownItems}
              total={radar.totalMonthlyNeed}
              shareA={radar.monthlyShareA}
              shareB={radar.monthlyShareB}
              shortNameA={shortNameA}
              shortNameB={shortNameB}
              hasPartner={hasPartner}
            />
          )}
        </div>
      )}

      {/* Selector de categorías variables financiadas desde Cuenta común */}
      {categoriesPanelOpen && (
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                Categorías variables planificadas desde la Cuenta común
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Elige qué presupuestos variables (p. ej. Supermercado) queréis cubrir con la Cuenta
                común. Solo sirve para planificar; no cambia quién pagó gastos existentes.
              </p>
            </div>
            {!isClosed && onOpenBudgetEditor && (
              <button
                type="button"
                onClick={onOpenBudgetEditor}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Ajustar presupuestos</span>
              </button>
            )}
          </div>

          {isClosed && (
            <div className="rounded-lg bg-slate-100 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Mes cerrado: la planificación es de solo lectura en este mes.</span>
            </div>
          )}

          {categoriesError && (
            <p className="text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5]">
              {categoriesError}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {selectableCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                disabled={isClosed || savingCategories}
                onClick={() => void handleTogglePlannedCategory(cat.id)}
                aria-pressed={cat.selected}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                  cat.selected
                    ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
                    : 'bg-white dark:bg-[#132025] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#0E5A64]/50'
                }`}
              >
                {cat.selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span>{cat.label}</span>
                {cat.hasBudget && cat.budgetLimit !== null && (
                  <span
                    className={`text-[10px] tabular-nums ${
                      cat.selected ? 'text-white/80' : 'text-slate-400'
                    }`}
                  >
                    ({formatEUR(cat.budgetLimit)})
                  </span>
                )}
              </button>
            ))}
          </div>

          {radar.plannedVariableRows.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Cómo suma cada categoría elegida (sin duplicar gastos ni recibos):
              </p>
              <ul className="space-y-1.5 text-xs">
                {radar.plannedVariableRows.map((row) => (
                  <li
                    key={row.categoryId}
                    className="flex flex-wrap items-center justify-between gap-2 py-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <CategoryTag category={row.categoryId} size="xs" />
                      {!row.hasExplicitBudget ? (
                        <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                          Sin presupuesto este mes (0,00 € de margen)
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Presup. {formatEUR(row.budgetLimit!)}
                          {row.registeredIndividual > 0
                            ? ` · ya pagado individual: ${formatEUR(row.registeredIndividual)}`
                            : ''}
                          {row.pendingCommon > 0
                            ? ` · recibos Cuenta común: ${formatEUR(row.pendingCommon)}`
                            : ''}
                        </span>
                      )}
                    </div>
                    <span className="font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6] shrink-0">
                      +{formatEUR(row.unconsumedVariableMargin)} margen
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Aviso si hay categorías elegidas sin presupuesto este mes (cuando el panel está cerrado) */}
      {!categoriesPanelOpen && radar.missingBudgetCategories.length > 0 && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-200">
          <p>
            {radar.missingBudgetCategories.map((c) => c.label).join(', ')}{' '}
            {radar.missingBudgetCategories.length === 1
              ? 'está marcada para Cuenta común pero no tiene presupuesto configurado este mes.'
              : 'están marcadas para Cuenta común pero no tienen presupuesto configurado este mes.'}
          </p>
          {!isClosed && onOpenBudgetEditor && (
            <button
              type="button"
              onClick={onOpenBudgetEditor}
              className="min-h-[44px] px-3 rounded-lg font-bold underline"
            >
              Ajustar presupuestos
            </button>
          )}
        </div>
      )}

      {/* Próximos 5 días vs Resto del mes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Próximos 5 días</span>
            </h3>
            <span className="text-xs font-bold tabular-nums">
              {formatEUR(radar.next5DaysTotal)}
            </span>
          </div>
          {radar.next5DaysItems.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sin cargos de Cuenta común en los próximos 5 días.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {radar.next5DaysItems.map((it) => (
                <li
                  key={it.id}
                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CategoryTag category={it.category} size="xs" />
                      <span className="font-semibold truncate">{it.concept}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDateES(it.dueDate)} · {formatDaysBadge(it.daysUntil)} · {it.ruleLabel}
                    </p>
                  </div>
                  <span className="font-bold tabular-nums shrink-0">{formatEUR(it.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Resto del mes
            </h3>
            <span className="text-xs font-bold tabular-nums">
              {formatEUR(radar.restOfMonthTotal)}
            </span>
          </div>
          {radar.restOfMonthItems.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sin más cargos de Cuenta común previstos para el resto del mes.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {radar.restOfMonthItems.map((it) => (
                <li
                  key={it.id}
                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CategoryTag category={it.category} size="xs" />
                      <span className="font-semibold truncate">{it.concept}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDateES(it.dueDate)} · {it.ruleLabel}
                    </p>
                  </div>
                  <span className="font-bold tabular-nums shrink-0">{formatEUR(it.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};
