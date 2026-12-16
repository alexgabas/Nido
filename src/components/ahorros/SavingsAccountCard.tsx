import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  ChevronDown,
  ChevronUp,
  Info,
  Pencil,
  PiggyBank,
  Trash2,
} from 'lucide-react';
import {
  computeSavingsAccountTransitionPreview,
  resolveAccountMovementOrigin,
  type SavingsAccountStateResult,
} from '../../domain/accountBalances';
import { formatDateES, formatEUR, getTodayLocalISO } from '../../domain/finance';
import { AccountBalanceCheckPanel } from '../AccountBalanceCheckPanel';
import { AccountContributionDeleteConfirm } from '../AccountContributionDeleteConfirm';
import type {
  AccountMovement,
  AccountSameDayPolicy,
  GoalMovement,
  HabitualSavingsPlan,
  MonthlySavingsPlan,
  SavingsGoal,
  UiMode,
} from '../../types/nido';

interface SavingsAccountCardProps {
  state: SavingsAccountStateResult;
  plannedMonthAmount: number;
  monthLabel: string;
  uiMode: UiMode;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  goals: SavingsGoal[];
  goalMovements: GoalMovement[];
  accountMovements: AccountMovement[];
  habitualPlan: HabitualSavingsPlan | null | undefined;
  savingsPlans: MonthlySavingsPlan[];
  closedMonthKeys: ReadonlySet<string>;
  memberLabel: (uid: string) => string;
  onSaveOpeningBalance: (
    opening: { amount: number; referenceDate: string; sameDayPolicy: AccountSameDayPolicy } | null
  ) => Promise<void>;
  onEditAccountMovement: (movement: AccountMovement) => void;
  onDeleteAccountMovement: (movementId: string) => Promise<void>;
  onOpenDeposit: () => void;
  onOpenWithdraw: () => void;
  focusMovementId?: string | null;
  onClearFocusMovementId?: () => void;
}

export const SavingsAccountCard: React.FC<SavingsAccountCardProps> = ({
  state,
  plannedMonthAmount,
  monthLabel,
  uiMode,
  shortNameA,
  shortNameB,
  hasPartner,
  goals,
  goalMovements,
  accountMovements,
  habitualPlan,
  savingsPlans,
  closedMonthKeys,
  memberLabel,
  onSaveOpeningBalance,
  onEditAccountMovement,
  onDeleteAccountMovement,
  onOpenDeposit,
  onOpenWithdraw,
  focusMovementId,
  onClearFocusMovementId,
}) => {
  const todayISO = getTodayLocalISO();

  const [setupOpen, setSetupOpen] = useState(false);
  const [amountInput, setAmountInput] = useState('');
  const [referenceDateInput, setReferenceDateInput] = useState(todayISO);
  const [sameDayPolicy, setSameDayPolicy] = useState<AccountSameDayPolicy>('included_in_opening');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showMovements, setShowMovements] = useState(false);
  const [highlightedMovementId, setHighlightedMovementId] = useState<string | null>(null);
  const [pendingDeleteMovement, setPendingDeleteMovement] = useState<AccountMovement | null>(null);

  useEffect(() => {
    if (!focusMovementId) return;
    setShowMovements(true);
    setHighlightedMovementId(focusMovementId);
    onClearFocusMovementId?.();
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => {
      const rowEl = document.querySelector(`[data-testid="savings-ledger-row-${focusMovementId}"]`);
      rowEl?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'center' });
    }, 120);
  }, [focusMovementId, onClearFocusMovementId]);

  useEffect(() => {
    if (!highlightedMovementId) return;
    const timer = window.setTimeout(() => setHighlightedMovementId(null), 6500);
    return () => window.clearTimeout(timer);
  }, [highlightedMovementId]);

  const earlierSavingsContributions = useMemo(() => {
    const includedIds = new Set(state.movementsSinceReference.map((m) => m.id));
    return accountMovements
      .filter(
        (m) =>
          m.account === 'ahorro' &&
          m.kind === 'aportacion' &&
          !includedIds.has(m.id)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [accountMovements, state.movementsSinceReference]);

  const totalVisibleMovementsCount =
    (state.isConfigured ? state.movementsSinceReference.length : 0) +
    earlierSavingsContributions.length;

  const openSetup = () => {
    setFormError(null);
    if (state.openingBalance) {
      setAmountInput(String(state.openingBalance.amount).replace('.', ','));
      setReferenceDateInput(state.openingBalance.referenceDate);
      setSameDayPolicy(state.openingBalance.sameDayPolicy);
    } else {
      setAmountInput('');
      setReferenceDateInput(todayISO);
      setSameDayPolicy('included_in_opening');
    }
    setSetupOpen(true);
  };

  const parsedCandidateAmount = useMemo(() => {
    const clean = amountInput.trim().replace(/\s+/g, '').replace(',', '.');
    if (clean === '') return null;
    const n = Number(clean);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
  }, [amountInput]);

  const transitionPreview = useMemo(() => {
    if (!setupOpen || parsedCandidateAmount === null || !/^\d{4}-\d{2}-\d{2}$/.test(referenceDateInput)) {
      return null;
    }
    return computeSavingsAccountTransitionPreview({
      candidateOpening: {
        amount: parsedCandidateAmount,
        referenceDate: referenceDateInput,
        sameDayPolicy,
      },
      goals,
      goalMovements,
      accountMovements,
      habitualPlan,
      savingsPlans,
      todayISO,
    });
  }, [
    setupOpen,
    parsedCandidateAmount,
    referenceDateInput,
    sameDayPolicy,
    goals,
    goalMovements,
    accountMovements,
    habitualPlan,
    savingsPlans,
    todayISO,
  ]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedCandidateAmount === null) {
      setFormError('Introduce un saldo inicial válido igual o mayor que 0 €.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDateInput)) {
      setFormError('Selecciona una fecha de referencia válida.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await onSaveOpeningBalance({
        amount: parsedCandidateAmount,
        referenceDate: referenceDateInput,
        sameDayPolicy,
      });
      setSetupOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo guardar la Cuenta de ahorro.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDisable = async () => {
    setSaving(true);
    setFormError(null);
    try {
      await onSaveOpeningBalance(null);
      setSetupOpen(false);
      setAmountInput('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo desactivar la Cuenta de ahorro.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteMovement = async (id: string) => {
    await onDeleteAccountMovement(id);
  };

  const setupForm = setupOpen && (
    <form
      onSubmit={(e) => void handleSave(e)}
      data-testid="savings-opening-balance-form"
      className="rounded-2xl bg-slate-50 dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 p-4 space-y-3.5"
    >
      <div className="space-y-0.5">
        <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
          {state.isConfigured
            ? 'Ajustar saldo inicial de la Cuenta de ahorro'
            : 'Activar Cuenta de ahorro compartida'}
        </p>
        <p className="text-[11px] text-slate-600 dark:text-slate-300">
          Indica el saldo real actual de vuestra cuenta de ahorro. Nido nunca suma automáticamente
          el histórico previo de metas al saldo inicial ni inventa movimientos de ajuste.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Saldo de partida (€)
          </span>
          <input
            type="text"
            inputMode="decimal"
            data-testid="savings-opening-amount-input"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="Ej. 1500,00"
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Fecha de referencia
          </span>
          <input
            type="date"
            data-testid="savings-opening-date-input"
            value={referenceDateInput}
            onChange={(e) => setReferenceDateInput(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold"
          />
        </label>
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Movimientos del mismo día ({formatDateES(referenceDateInput)}):
        </legend>
        <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] cursor-pointer text-xs">
          <input
            type="radio"
            name="savings-same-day-policy"
            data-testid="savings-policy-included"
            checked={sameDayPolicy === 'included_in_opening'}
            onChange={() => setSameDayPolicy('included_in_opening')}
            className="mt-0.5"
          />
          <span>
            <strong>Ya están incluidos en este saldo</strong> — solo cuentan aportaciones y
            retiradas posteriores al {formatDateES(referenceDateInput)}.
          </span>
        </label>
        <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] cursor-pointer text-xs">
          <input
            type="radio"
            name="savings-same-day-policy"
            data-testid="savings-policy-count-after"
            checked={sameDayPolicy === 'count_after_opening'}
            onChange={() => setSameDayPolicy('count_after_opening')}
            className="mt-0.5"
          />
          <span>
            <strong>Es el saldo al empezar ese día</strong> — también cuentan las aportaciones y
            retiradas con fecha {formatDateES(referenceDateInput)}.
          </span>
        </label>
      </fieldset>

      {/* Vista previa de transición obligatoria antes de confirmar */}
      {transitionPreview && (
        <div
          data-testid="savings-transition-preview"
          className="rounded-xl bg-white dark:bg-[#132025] border border-[#15803D]/30 p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[#15803D] dark:text-[#4ADE80]">
                Vista previa de la transición
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Saldo proyectado de la cuenta:{' '}
                <strong className="text-[#0F1F24] dark:text-[#F0F5F6] tabular-nums">
                  {formatEUR(transitionPreview.projectedBalance)}
                </strong>
                {transitionPreview.movementsIncludedAfterOpeningCount > 0
                  ? ` (incluye ${transitionPreview.movementsIncludedAfterOpeningCount} movimiento${
                      transitionPreview.movementsIncludedAfterOpeningCount === 1 ? '' : 's'
                    } ya anotado${
                      transitionPreview.movementsIncludedAfterOpeningCount === 1 ? '' : 's'
                    } en Cuenta de ahorro)`
                  : ''}
              </p>
            </div>
          </div>

          {transitionPreview.discrepancyExplanation && (
            <div
              data-testid="savings-transition-discrepancy"
              className={`rounded-lg px-3 py-2 text-[11px] flex items-start gap-2 ${
                transitionPreview.hasDiscrepancy
                  ? 'bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-amber-950 dark:text-amber-200'
                  : 'bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
              }`}
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{transitionPreview.discrepancyExplanation}</span>
            </div>
          )}

          {transitionPreview.goalAllocations.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Así se repartirá el saldo por orden de prioridad (sin crear movimientos):
              </p>
              <ul className="space-y-1 text-xs tabular-nums">
                {transitionPreview.goalAllocations.map((ga) => (
                  <li key={ga.goal.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      <span className="text-slate-400 font-semibold mr-1">#{ga.priority + 1}</span>
                      <strong>{ga.goal.name}</strong>
                    </span>
                    <span className="font-semibold shrink-0">
                      {formatEUR(ga.allocatedAmount)}
                      {ga.hasTargetAmount ? ` / ${formatEUR(ga.targetAmount)}` : ''}
                    </span>
                  </li>
                ))}
                {transitionPreview.unassignedSavings > 0 && (
                  <li className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[#0E5A64] dark:text-[#5EEAD4]">
                    <span className="font-semibold">Ahorro sin asignar</span>
                    <span className="font-bold">{formatEUR(transitionPreview.unassignedSavings)}</span>
                  </li>
                )}
              </ul>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Al activar esta cuenta, los botones Aportar y Retirar pasarán a un único flujo sobre la
            Cuenta de ahorro para evitar dobles cómputos.
          </p>
        </div>
      )}

      {formError && (
        <p className="text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5]">{formError}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          data-testid="savings-opening-save-btn"
          disabled={saving || parsedCandidateAmount === null}
          className="min-h-[44px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold disabled:opacity-50"
        >
          {saving
            ? 'Guardando...'
            : state.isConfigured
              ? 'Guardar saldo inicial'
              : 'Activar Cuenta de ahorro'}
        </button>
        {state.isConfigured && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDisable()}
            className="min-h-[44px] px-3.5 rounded-xl border border-red-200 dark:border-red-900/60 text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5] hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Desactivar</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setSetupOpen(false)}
          className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
        >
          Cancelar
        </button>
      </div>
    </form>
  );

  return (
    <section
      aria-label="Cuenta de ahorro compartida"
      data-testid="savings-account-card"
      className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-11 h-11 rounded-2xl bg-[#15803D]/12 text-[#15803D] dark:text-[#4ADE80] flex items-center justify-center shrink-0">
            <PiggyBank className="w-6 h-6" />
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Cuenta de ahorro compartida
            </p>
            {state.isConfigured && state.registeredBalance !== null ? (
              <>
                <p
                  data-testid="savings-registered-balance-value"
                  className={`font-display text-3xl font-bold tabular-nums ${
                    state.registeredBalance < 0
                      ? 'text-[#B42318] dark:text-[#FCA5A5]'
                      : 'text-[#15803D] dark:text-[#4ADE80]'
                  }`}
                >
                  {formatEUR(state.registeredBalance)}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Saldo registrado en Nido desde {formatDateES(state.openingBalance!.referenceDate)}
                  . Independiente de la Cuenta común y del banco en vivo.
                </p>
              </>
            ) : (
              <>
                <h2 className="font-display text-lg font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                  Saldo de partida sin configurar
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Activa una única Cuenta de ahorro compartida para repartir vuestro saldo real
                  automáticamente entre metas según prioridad. Nido no asume 0 € ni suma el
                  histórico anterior sin tu confirmación.
                </p>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {state.isConfigured ? (
            <>
              <button
                type="button"
                data-testid="savings-account-deposit-btn"
                onClick={onOpenDeposit}
                className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowUpCircle className="w-4 h-4" />
                <span>Registrar aportación</span>
              </button>
              <button
                type="button"
                data-testid="savings-account-withdraw-btn"
                onClick={onOpenWithdraw}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs sm:text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <ArrowDownCircle className="w-4 h-4" />
                <span>Retirar</span>
              </button>
              {!setupOpen && (
                <button
                  type="button"
                  data-testid="savings-account-edit-opening-btn"
                  onClick={openSetup}
                  aria-label="Ajustar saldo inicial de Cuenta de ahorro"
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              )}
            </>
          ) : (
            <>
              {!setupOpen && (
                <button
                  type="button"
                  data-testid="savings-account-activate-btn"
                  onClick={openSetup}
                  className="min-h-[44px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5"
                >
                  <PiggyBank className="w-4 h-4" />
                  <span>Activar Cuenta de ahorro</span>
                </button>
              )}
              <button
                type="button"
                data-testid="savings-account-deposit-btn"
                onClick={onOpenDeposit}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#0E5A64]/40 text-[#0E5A64] dark:text-[#5EEAD4] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[#0E5A64]/5"
              >
                <ArrowUpCircle className="w-4 h-4" />
                <span>Registrar aportación</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Separación clara entre Aportado este mes, Asignado a metas y Planificado */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Aportado a la cuenta ({monthLabel})
          </p>
          <p
            data-testid="savings-monthly-contributed"
            className="font-display text-lg font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80]"
          >
            {formatEUR(state.monthlyContributedTotal)}
          </p>
          {hasPartner && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {shortNameA}: <strong>{formatEUR(state.monthlyContributedA)}</strong> · {shortNameB}:{' '}
              <strong>{formatEUR(state.monthlyContributedB)}</strong>
            </p>
          )}
          {state.monthlyOtherInflowsTotal > 0 && (
            <p
              data-testid="savings-monthly-other-inflows"
              className="text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] tabular-nums"
            >
              Ingresos de otros: <strong>{formatEUR(state.monthlyOtherInflowsTotal)}</strong>{' '}
              (aparte)
            </p>
          )}
          {state.monthlyWithdrawnTotal > 0 && (
            <p className="text-[11px] text-[#B42318] dark:text-[#FCA5A5] tabular-nums">
              Retirado este mes: −{formatEUR(state.monthlyWithdrawnTotal)}
            </p>
          )}
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Planificado ({monthLabel})
          </p>
          <p className="font-display text-lg font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(plannedMonthAmount)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Orientativo · no aumenta el saldo hasta aportar
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {state.isConfigured ? 'Asignado a metas con el saldo' : 'Histórico previo en metas'}
          </p>
          <p
            data-testid="savings-allocated-total"
            className="font-display text-lg font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4]"
          >
            {formatEUR(state.isConfigured ? state.totalAllocatedToGoals : state.legacyActiveGoalsTotal)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {state.isConfigured
              ? state.unassignedSavings > 0
                ? `Sin asignar: ${formatEUR(state.unassignedSavings)}`
                : 'Repartido por orden de prioridad'
              : 'Suma clásica de movimientos por meta'}
          </p>
        </div>
      </div>

      {state.isConfigured && state.openingBalance && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800">
          <span>
            Partida: <strong>{formatEUR(state.openingBalance.amount)}</strong>
          </span>
          <span className="text-[#15803D] dark:text-[#4ADE80]">
            + Aportaciones: <strong>{formatEUR(state.confirmedInflowsTotal)}</strong>
          </span>
          <span className="text-[#B42318] dark:text-[#FCA5A5]">
            − Retiradas: <strong>{formatEUR(state.confirmedWithdrawalsTotal)}</strong>
          </span>
        </div>
      )}

      {setupForm}

      {/* Comprobar saldo (solo lectura) + acceso a movimientos en Sencillo y Avanzado */}
      <div className="space-y-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <AccountBalanceCheckPanel
            account="ahorro"
            openingBalance={state.openingBalance}
            accountMovements={accountMovements}
            ledgerCount={state.movementsSinceReference.length}
            onOpenMovementsLedger={() => setShowMovements(true)}
            uiMode={uiMode}
            testIdPrefix="savings"
          />

          {(state.isConfigured || earlierSavingsContributions.length > 0) && (
            <button
              type="button"
              data-testid="savings-toggle-movements-btn"
              aria-expanded={showMovements}
              onClick={() => setShowMovements((v) => !v)}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <span>
                {showMovements
                  ? 'Ocultar movimientos de la cuenta'
                  : state.isConfigured
                    ? `Ver movimientos de la cuenta (${totalVisibleMovementsCount})`
                    : `Ver aportaciones registradas (${earlierSavingsContributions.length})`}
              </span>
              {showMovements ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        {(state.isConfigured || earlierSavingsContributions.length > 0) && showMovements && (
          <div
            data-testid="savings-account-movements-list"
            className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            {state.isConfigured &&
              (state.movementsSinceReference.length === 0 ? (
                <p className="p-3 text-xs text-slate-500 dark:text-slate-400">
                  Sin aportaciones ni retiradas desde el{' '}
                  {formatDateES(state.openingBalance!.referenceDate)}.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-72 overflow-y-auto">
                  {state.movementsSinceReference.map((m) => {
                    const isDeposit = m.kind === 'aportacion';
                    const isOtherOrigin = resolveAccountMovementOrigin(m) === 'other';
                    const monthLocked = closedMonthKeys.has(m.monthKey);
                    const canEdit = isDeposit && !monthLocked;
                    const canDelete = !monthLocked;
                    const recordedDifferent =
                      m.recordedByUid && (isOtherOrigin || m.recordedByUid !== m.contributorUid);
                    return (
                      <li
                        key={m.id}
                        data-testid={`savings-ledger-row-${m.id}`}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          highlightedMovementId === m.id
                            ? 'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/25 ring-1 ring-inset ring-[#0E5A64]/45'
                            : 'bg-white dark:bg-[#132025]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                            {isOtherOrigin
                              ? 'Ingreso de otros en Cuenta de ahorro'
                              : isDeposit
                                ? 'Aportación a Cuenta de ahorro'
                                : 'Retirada de Cuenta de ahorro'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateES(m.date)} ·{' '}
                            {isOtherOrigin ? 'Origen' : isDeposit ? 'Aporta' : 'Retira'}:{' '}
                            <strong>
                              {isOtherOrigin ? 'Otros' : memberLabel(m.contributorUid)}
                            </strong>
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
                          <span
                            className={`font-mono-num font-bold whitespace-nowrap ${
                              isDeposit
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : 'text-[#B42318] dark:text-[#FCA5A5]'
                            }`}
                          >
                            {isDeposit ? `+${formatEUR(m.amount)}` : `−${formatEUR(m.amount)}`}
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              data-testid={`savings-edit-movement-${m.id}`}
                              aria-label={`Editar aportación del ${formatDateES(m.date)}`}
                              onClick={() => onEditAccountMovement(m)}
                              className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              data-testid={`savings-delete-movement-${m.id}`}
                              aria-label={`Eliminar movimiento del ${formatDateES(m.date)}`}
                              onClick={() => setPendingDeleteMovement(m)}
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

            {earlierSavingsContributions.length > 0 && (
              <div
                data-testid="savings-earlier-contributions"
                className={
                  state.isConfigured
                    ? 'border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40'
                    : ''
                }
              >
                <p className="px-3.5 py-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200/70 dark:border-slate-800">
                  {state.isConfigured
                    ? 'Aportaciones anteriores al saldo de partida (no alteran el saldo calculado)'
                    : 'Aportaciones registradas en Cuenta de ahorro'}
                </p>
                <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 max-h-56 overflow-y-auto">
                  {earlierSavingsContributions.map((m) => {
                    const isOtherOrigin = resolveAccountMovementOrigin(m) === 'other';
                    const monthLocked = closedMonthKeys.has(m.monthKey);
                    const recordedDifferent =
                      m.recordedByUid && (isOtherOrigin || m.recordedByUid !== m.contributorUid);
                    return (
                      <li
                        key={m.id}
                        data-testid={`savings-ledger-row-${m.id}`}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                          highlightedMovementId === m.id
                            ? 'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/25 ring-1 ring-inset ring-[#0E5A64]/45'
                            : 'bg-white dark:bg-[#132025]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                            {isOtherOrigin
                              ? 'Ingreso de otros en Cuenta de ahorro'
                              : 'Aportación a Cuenta de ahorro'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateES(m.date)} · {isOtherOrigin ? 'Origen' : 'Aporta'}:{' '}
                            <strong>
                              {isOtherOrigin ? 'Otros' : memberLabel(m.contributorUid)}
                            </strong>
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
                                data-testid={`savings-edit-movement-${m.id}`}
                                aria-label={`Editar aportación del ${formatDateES(m.date)}`}
                                onClick={() => onEditAccountMovement(m)}
                                className="min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={`savings-delete-movement-${m.id}`}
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
      </div>

      <AccountContributionDeleteConfirm
        movement={pendingDeleteMovement}
        memberLabel={memberLabel}
        onCancel={() => setPendingDeleteMovement(null)}
        onConfirmDelete={handleConfirmDeleteMovement}
      />
    </section>
  );
};
