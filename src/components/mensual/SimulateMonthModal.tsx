import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  Calendar,
  Info,
  Landmark,
  Lock,
  PiggyBank,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  computeMonthSimulation,
  parseOptionalNonNegativeAmount,
  type MonthSimulationOverrides,
} from '../../domain/monthSimulator';
import type { CategoryRegistry } from '../../domain/categories';
import { formatDateES, formatEUR, formatMonthLabelES, roundCents } from '../../domain/finance';
import type {
  CommonAccountManualBalance,
  HabitualSavingsPlan,
  HouseholdExpenseSplitRules,
  HouseholdIncomeConfig,
  HouseholdSettings,
  MonthlyBudget,
  MonthlySavingsPlan,
  RecurringExpense,
  Transaction,
} from '../../types/nido';

interface SimulateMonthModalProps {
  open: boolean;
  onClose: () => void;
  monthKey: string;
  currentMonthKey: string;
  isClosed: boolean;
  isCurrentMonthClosed: boolean;
  onGoToCurrentMonth?: () => void;
  transactions: readonly Transaction[];
  recurring: readonly RecurringExpense[];
  budget: MonthlyBudget | null;
  effectiveSplitPctA: number;
  plannedCommonCategoryIds: readonly string[];
  manualBalance: CommonAccountManualBalance | null;
  categoryRegistry: CategoryRegistry;
  expenseSplitRules: HouseholdExpenseSplitRules | null;
  settings: HouseholdSettings | null;
  incomeConfig: HouseholdIncomeConfig | null;
  savedSavingsPlan: MonthlySavingsPlan | null;
  habitualSavingsPlan: HabitualSavingsPlan | null;
  savingsPlanLoading: boolean;
  savingsPlanError: string | null;
  onRetrySavingsPlan: () => void;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  memberAUid: string;
  memberBUid: string;
}

function formatSignedDeltaEUR(delta: number): string {
  const clean = roundCents(delta);
  if (clean === 0) return '0,00 €';
  const absFormatted = formatEUR(Math.abs(clean));
  return clean > 0 ? `+${absFormatted}` : `−${absFormatted}`;
}

function deltaToneClass(delta: number): string {
  const clean = roundCents(delta);
  if (clean > 0) {
    return 'bg-amber-100/90 text-amber-900 border-amber-300/80 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800/70';
  }
  if (clean < 0) {
    return 'bg-emerald-100/90 text-emerald-900 border-emerald-300/80 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800/70';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

export const SimulateMonthModal: React.FC<SimulateMonthModalProps> = ({
  open,
  onClose,
  monthKey,
  currentMonthKey,
  isClosed,
  isCurrentMonthClosed,
  onGoToCurrentMonth,
  transactions,
  recurring,
  budget,
  effectiveSplitPctA,
  plannedCommonCategoryIds,
  manualBalance,
  categoryRegistry,
  expenseSplitRules,
  settings,
  incomeConfig,
  savedSavingsPlan,
  habitualSavingsPlan,
  savingsPlanLoading,
  savingsPlanError,
  onRetrySavingsPlan,
  shortNameA,
  shortNameB,
  hasPartner,
  memberAUid,
  memberBUid,
}) => {
  // Estado estrictamente en memoria (cero persistencia, se reinicia al cambiar mes o cerrar)
  const [selectedRecId, setSelectedRecId] = useState<string>('');
  const [recInputs, setRecInputs] = useState<Record<string, string>>({});

  const [selectedVarCatId, setSelectedVarCatId] = useState<string>('');
  const [varInputs, setVarInputs] = useState<Record<string, string>>({});

  const [savingsInput, setSavingsInput] = useState<string>('');

  // Reiniciar estado efímero al abrir o cambiar de mes
  useEffect(() => {
    if (!open) return;
    setRecInputs({});
    setVarInputs({});
    setSavingsInput('');
  }, [open, monthKey]);

  // Cerrar con tecla Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Parseo de inputs con distinción estricta entre vacío ("mantener actual") y 0 ("0 €")
  const parsedOverrides = useMemo(() => {
    const recurringAmountsById: Record<string, number> = {};
    const recErrors: Record<string, string> = {};
    for (const [id, raw] of Object.entries(recInputs)) {
      const parsed = parseOptionalNonNegativeAmount(raw);
      if (parsed.kind === 'valid') {
        recurringAmountsById[id] = parsed.value;
      } else if (parsed.kind === 'invalid') {
        recErrors[id] = 'Introduce un importe válido igual o mayor que 0 €.';
      }
    }

    const variableBudgetLimitsByCategory: Record<string, number> = {};
    const varErrors: Record<string, string> = {};
    for (const [catId, raw] of Object.entries(varInputs)) {
      const parsed = parseOptionalNonNegativeAmount(raw);
      if (parsed.kind === 'valid') {
        variableBudgetLimitsByCategory[catId] = parsed.value;
      } else if (parsed.kind === 'invalid') {
        varErrors[catId] = 'Introduce un límite válido igual o mayor que 0 €.';
      }
    }

    const parsedSavings = parseOptionalNonNegativeAmount(savingsInput);
    const savingsTargetOverride = parsedSavings.kind === 'valid' ? parsedSavings.value : null;
    const savingsError =
      parsedSavings.kind === 'invalid'
        ? 'Introduce un ahorro mensual válido igual o mayor que 0 €.'
        : null;

    const overrides: MonthSimulationOverrides = {
      recurringAmountsById,
      variableBudgetLimitsByCategory,
      savingsTargetOverride,
    };

    const hasAnyRawInput =
      Object.values(recInputs).some((v) => v.trim() !== '') ||
      Object.values(varInputs).some((v) => v.trim() !== '') ||
      savingsInput.trim() !== '';

    return {
      overrides,
      recErrors,
      varErrors,
      savingsError,
      hasAnyRawInput,
    };
  }, [recInputs, varInputs, savingsInput]);

  const simulation = useMemo(
    () =>
      computeMonthSimulation({
        monthKey,
        transactions,
        recurring,
        budget,
        effectiveSplitPctA,
        plannedCommonCategoryIds,
        manualBalance,
        categoryRegistry,
        expenseSplitRules,
        settings,
        incomeConfig,
        savedSavingsPlan,
        habitualSavingsPlan,
        memberAUid,
        memberBUid,
        overrides: parsedOverrides.overrides,
      }),
    [
      monthKey,
      transactions,
      recurring,
      budget,
      effectiveSplitPctA,
      plannedCommonCategoryIds,
      manualBalance,
      categoryRegistry,
      expenseSplitRules,
      settings,
      incomeConfig,
      savedSavingsPlan,
      habitualSavingsPlan,
      memberAUid,
      memberBUid,
      parsedOverrides.overrides,
    ]
  );

  // Mantener selecciones sincronizadas con las partidas disponibles del mes
  useEffect(() => {
    if (!open) return;
    if (simulation.editablePendingRecurring.length === 0) {
      setSelectedRecId('');
    } else if (
      !selectedRecId ||
      !simulation.editablePendingRecurring.some((item) => item.recurringId === selectedRecId)
    ) {
      setSelectedRecId(simulation.editablePendingRecurring[0].recurringId);
    }
  }, [open, simulation.editablePendingRecurring, selectedRecId]);

  useEffect(() => {
    if (!open) return;
    if (simulation.editableVariableCategories.length === 0) {
      setSelectedVarCatId('');
    } else if (
      !selectedVarCatId ||
      !simulation.editableVariableCategories.some((item) => item.categoryId === selectedVarCatId)
    ) {
      setSelectedVarCatId(simulation.editableVariableCategories[0].categoryId);
    }
  }, [open, simulation.editableVariableCategories, selectedVarCatId]);

  if (!open) return null;

  const selectedPendingItem =
    simulation.editablePendingRecurring.find((it) => it.recurringId === selectedRecId) ?? null;
  const selectedVarItem =
    simulation.editableVariableCategories.find((it) => it.categoryId === selectedVarCatId) ?? null;

  const activeRecOverrides = simulation.editablePendingRecurring.filter((it) => it.isOverridden);
  const activeVarOverrides = simulation.editableVariableCategories.filter((it) => it.isOverridden);

  const handleResetAll = () => {
    setRecInputs({});
    setVarInputs({});
    setSavingsInput('');
  };

  const monthLabel = formatMonthLabelES(monthKey);
  const currentMonthLabel = formatMonthLabelES(currentMonthKey);
  const canJumpToCurrentMonth =
    isClosed && !isCurrentMonthClosed && monthKey !== currentMonthKey && Boolean(onGoToCurrentMonth);

  const savingsSourceLabel =
    simulation.effectiveSavingsSource === 'saved'
      ? 'Plan ajustado del mes'
      : simulation.effectiveSavingsSource === 'habitual'
        ? 'Plan habitual del hogar'
        : 'Sin plan de ahorro';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="simulate-month-title"
      data-testid="simulate-month-modal"
    >
      <div className="w-full sm:max-w-4xl max-h-[92vh] sm:max-h-[90vh] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#101C20] border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Cabecera */}
        <header className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0 bg-white dark:bg-[#101C20]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 dark:bg-[#2AA1AE]/20 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="simulate-month-title"
                  className="font-display text-lg sm:text-xl font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                >
                  Simular un mes
                </h2>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#0E5A64]/10 text-[#0E5A64] dark:bg-[#2AA1AE]/20 dark:text-[#5EEAD4]">
                  Solo simulación · No guarda cambios
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                {monthLabel} · Prueba cambios en memoria sin modificar tus gastos, presupuestos ni planes reales.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar simulador"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Cuerpo */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
          {isClosed ? (
            /* Estado de mes cerrado: no se simula */
            <div
              data-testid="simulate-closed-month-guard"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-5 sm:p-6 space-y-4 max-w-xl mx-auto my-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-200/80 dark:bg-slate-800 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    {monthLabel} está cerrado
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    La simulación solo se realiza sobre meses abiertos para mantener intacto el histórico cerrado.
                  </p>
                </div>
              </div>

              {canJumpToCurrentMonth ? (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    data-testid="simulate-go-current-month"
                    onClick={onGoToCurrentMonth}
                    className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-sm font-semibold inline-flex items-center gap-2"
                  >
                    <Calendar className="w-4 h-4" />
                    <span>Ir al mes actual ({currentMonthLabel})</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Cerrar
                  </button>
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    El mes actual ({currentMonthLabel}) también está cerrado. Selecciona cualquier otro mes abierto en Mensual para simular un escenario.
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Entendido
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Simulador activo sobre mes abierto */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Columna resultados: Situación actual vs Simulación (primero en móvil para feedback inmediato, sticky a la derecha en escritorio) */}
              <aside className="lg:col-span-5 lg:order-2 lg:sticky lg:top-0 space-y-3.5">
                {/* Bloque 1: Gastos de Cuenta común */}
                <section
                  aria-label="Comparativa de gastos de Cuenta común"
                  data-testid="sim-result-expenses"
                  className="rounded-2xl border border-[#0E5A64]/25 bg-[#0E5A64]/[0.04] dark:bg-[#2AA1AE]/[0.09] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Landmark className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0" />
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wide text-[#0E5A64] dark:text-[#5EEAD4]">
                          Gastos de Cuenta común
                        </h3>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          Aportación prevista · Situación actual → Simulación
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {/* Total gastos Cuenta común */}
                    <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Total previsto del mes
                        </span>
                        <span
                          data-testid="sim-expenses-delta-total"
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                            simulation.deltas.expenses.total
                          )}`}
                        >
                          {formatSignedDeltaEUR(simulation.deltas.expenses.total)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                        <span
                          data-testid="sim-expenses-current-total"
                          className="text-slate-600 dark:text-slate-300 font-medium"
                        >
                          {formatEUR(simulation.current.expenses.total)}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                        <span
                          data-testid="sim-expenses-sim-total"
                          className="font-display text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                        >
                          {formatEUR(simulation.simulated.expenses.total)}
                        </span>
                      </div>
                    </div>

                    {/* Por persona: A y B */}
                    {hasPartner && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                        <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                              {shortNameA}
                            </span>
                            <span
                              data-testid="sim-expenses-delta-a"
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                                simulation.deltas.expenses.shareA
                              )}`}
                            >
                              {formatSignedDeltaEUR(simulation.deltas.expenses.shareA)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                            <span
                              data-testid="sim-expenses-current-a"
                              className="text-slate-600 dark:text-slate-300"
                            >
                              {formatEUR(simulation.current.expenses.shareA)}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                            <span
                              data-testid="sim-expenses-sim-a"
                              className="font-display text-base font-bold text-[#0E5A64] dark:text-[#5EEAD4]"
                            >
                              {formatEUR(simulation.simulated.expenses.shareA)}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                              {shortNameB}
                            </span>
                            <span
                              data-testid="sim-expenses-delta-b"
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                                simulation.deltas.expenses.shareB
                              )}`}
                            >
                              {formatSignedDeltaEUR(simulation.deltas.expenses.shareB)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                            <span
                              data-testid="sim-expenses-current-b"
                              className="text-slate-600 dark:text-slate-300"
                            >
                              {formatEUR(simulation.current.expenses.shareB)}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                            <span
                              data-testid="sim-expenses-sim-b"
                              className="font-display text-base font-bold text-[#0E5A64] dark:text-[#5EEAD4]"
                            >
                              {formatEUR(simulation.simulated.expenses.shareB)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                    Registrado (intacto): {formatEUR(simulation.simulated.expenses.registeredCommonTotal)} ·
                    Pendiente: {formatEUR(simulation.simulated.expenses.pendingCommonRecurringTotal)} ·
                    Margen variable: {formatEUR(simulation.simulated.expenses.plannedVariableMarginTotal)}
                  </p>
                </section>

                {/* Bloque 2: Ahorro previsto del mes (estrictamente separado de gastos) */}
                <section
                  aria-label="Comparativa de ahorro previsto del mes"
                  data-testid="sim-result-savings"
                  className="rounded-2xl border border-emerald-700/25 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <PiggyBank className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                          Ahorro previsto del mes
                        </h3>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {savingsPlanLoading
                            ? 'Comprobando plan del mes...'
                            : `${savingsSourceLabel} · Reparto ${simulation.savingsSplitPctA}% / ${simulation.savingsSplitPctB}%`}
                        </p>
                      </div>
                    </div>
                  </div>

                  {savingsPlanError && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                      <span>{savingsPlanError}</span>
                      <button
                        type="button"
                        onClick={onRetrySavingsPlan}
                        className="min-h-[36px] px-2.5 rounded-lg border border-current/30 font-semibold shrink-0"
                      >
                        Reintentar
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    {/* Total ahorro */}
                    <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Total ahorro del mes
                        </span>
                        <span
                          data-testid="sim-savings-delta-total"
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                            simulation.deltas.savings.total
                          )}`}
                        >
                          {formatSignedDeltaEUR(simulation.deltas.savings.total)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                        <span
                          data-testid="sim-savings-current-total"
                          className="text-slate-600 dark:text-slate-300 font-medium"
                        >
                          {simulation.hasCurrentSavingsPlan
                            ? formatEUR(simulation.current.savings.totalPlanned)
                            : 'Sin plan de ahorro'}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                        <span
                          data-testid="sim-savings-sim-total"
                          className="font-display text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                        >
                          {parsedOverrides.overrides.savingsTargetOverride !== null ||
                          simulation.hasCurrentSavingsPlan
                            ? formatEUR(simulation.simulated.savings.totalPlanned)
                            : 'Sin plan de ahorro'}
                        </span>
                      </div>
                    </div>

                    {hasPartner && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                        <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                              {shortNameA}
                            </span>
                            <span
                              data-testid="sim-savings-delta-a"
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                                simulation.deltas.savings.shareA
                              )}`}
                            >
                              {formatSignedDeltaEUR(simulation.deltas.savings.shareA)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                            <span
                              data-testid="sim-savings-current-a"
                              className="text-slate-600 dark:text-slate-300"
                            >
                              {simulation.hasCurrentSavingsPlan
                                ? formatEUR(simulation.current.savings.shareA)
                                : 'Sin plan'}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                            <span
                              data-testid="sim-savings-sim-a"
                              className="font-display text-base font-bold text-emerald-700 dark:text-emerald-400"
                            >
                              {parsedOverrides.overrides.savingsTargetOverride !== null ||
                              simulation.hasCurrentSavingsPlan
                                ? formatEUR(simulation.simulated.savings.shareA)
                                : 'Sin plan'}
                            </span>
                          </div>
                        </div>

                        <div className="rounded-xl bg-white/90 dark:bg-[#0C171B] border border-slate-200/80 dark:border-slate-800 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                              {shortNameB}
                            </span>
                            <span
                              data-testid="sim-savings-delta-b"
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${deltaToneClass(
                                simulation.deltas.savings.shareB
                              )}`}
                            >
                              {formatSignedDeltaEUR(simulation.deltas.savings.shareB)}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm tabular-nums">
                            <span
                              data-testid="sim-savings-current-b"
                              className="text-slate-600 dark:text-slate-300"
                            >
                              {simulation.hasCurrentSavingsPlan
                                ? formatEUR(simulation.current.savings.shareB)
                                : 'Sin plan'}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 self-center" />
                            <span
                              data-testid="sim-savings-sim-b"
                              className="font-display text-base font-bold text-emerald-700 dark:text-emerald-400"
                            >
                              {parsedOverrides.overrides.savingsTargetOverride !== null ||
                              simulation.hasCurrentSavingsPlan
                                ? formatEUR(simulation.simulated.savings.shareB)
                                : 'Sin plan'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3 py-2.5 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <Info className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
                  <p>
                    Gastos de Cuenta común y ahorro se muestran siempre por separado. Estas diferencias son una simulación orientativa: no crean deudas, no representan saldo bancario ni modifican tus datos reales.
                  </p>
                </div>
              </aside>

              {/* Columna controles: A) Recibo previsto, B) Presupuesto variable, C) Ahorro del mes */}
              <div className="lg:col-span-7 lg:order-1 space-y-4">
                {/* Sección A: Recibo previsto de Cuenta común */}
                <section
                  aria-labelledby="sim-sec-recurring"
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025] p-4 space-y-3"
                >
                  <div className="space-y-0.5">
                    <h3
                      id="sim-sec-recurring"
                      className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                    >
                      A) Cambiar el importe de un recibo previsto
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Sustituye en memoria la previsión de una partida pendiente de Cuenta común respetando su regla de reparto. Los gastos ya registrados no se modifican.
                    </p>
                  </div>

                  {simulation.editablePendingRecurring.length === 0 ? (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300">
                      No quedan recibos pendientes de Cuenta común en {monthLabel}. Si un recibo ya está registrado o marcado como «no se ha producido este mes», no aparece aquí.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Partida pendiente de Cuenta común
                          </span>
                          <select
                            data-testid="sim-recurring-select"
                            value={selectedRecId}
                            onChange={(e) => setSelectedRecId(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
                          >
                            {simulation.editablePendingRecurring.map((item) => (
                              <option key={item.recurringId} value={item.recurringId}>
                                {item.concept} ({formatEUR(item.currentAmount)})
                              </option>
                            ))}
                          </select>
                        </label>

                        {selectedPendingItem && (
                          <label className="block space-y-1">
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Nuevo importe simulado (€)
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              data-testid="sim-recurring-amount-input"
                              value={recInputs[selectedPendingItem.recurringId] ?? ''}
                              onChange={(e) =>
                                setRecInputs((prev) => ({
                                  ...prev,
                                  [selectedPendingItem.recurringId]: e.target.value,
                                }))
                              }
                              placeholder={`Actual: ${formatEUR(selectedPendingItem.currentAmount)}`}
                              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]"
                            />
                          </label>
                        )}
                      </div>

                      {selectedPendingItem && parsedOverrides.recErrors[selectedPendingItem.recurringId] && (
                        <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{parsedOverrides.recErrors[selectedPendingItem.recurringId]}</span>
                        </p>
                      )}

                      {selectedPendingItem && (
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Previsto el {formatDateES(selectedPendingItem.dueDate)} ·{' '}
                            <strong className="text-[#0F1F24] dark:text-[#F0F5F6]">
                              {selectedPendingItem.ruleLabel}
                            </strong>
                          </span>
                          <span className="tabular-nums font-medium">
                            Actual {formatEUR(selectedPendingItem.currentAmount)} → Simulado{' '}
                            <strong className="text-[#0E5A64] dark:text-[#5EEAD4]">
                              {formatEUR(selectedPendingItem.simulatedAmount)}
                            </strong>
                          </span>
                        </div>
                      )}

                      {activeRecOverrides.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {activeRecOverrides.map((item) => (
                            <button
                              key={item.recurringId}
                              type="button"
                              onClick={() =>
                                setRecInputs((prev) => {
                                  const next = { ...prev };
                                  delete next[item.recurringId];
                                  return next;
                                })
                              }
                              className="min-h-[36px] px-2.5 rounded-lg bg-[#0E5A64]/10 dark:bg-[#2AA1AE]/20 text-[#0E5A64] dark:text-[#5EEAD4] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0E5A64]/15"
                              title={`Quitar simulación de ${item.concept}`}
                            >
                              <span className="tabular-nums">
                                {item.concept}: {formatEUR(item.currentAmount)} →{' '}
                                {formatEUR(item.simulatedAmount)}
                              </span>
                              <X className="w-3.5 h-3.5" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Sección B: Presupuesto de categoría variable en Cuenta común */}
                <section
                  aria-labelledby="sim-sec-variable"
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025] p-4 space-y-3"
                >
                  <div className="space-y-0.5">
                    <h3
                      id="sim-sec-variable"
                      className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                    >
                      B) Cambiar el presupuesto de una categoría variable
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Recalcula solo el margen variable todavía no consumido en Cuenta común, sin volver a sumar gastos ya registrados ni recibos pendientes.
                    </p>
                  </div>

                  {simulation.editableVariableCategories.length === 0 ? (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                      <SlidersHorizontal className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <span>
                        No tienes ninguna categoría variable marcada en Cuenta común. Puedes elegir cuáles se financian desde Cuenta común con el botón «Categorías variables» del bloque principal.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Categoría variable de Cuenta común
                          </span>
                          <select
                            data-testid="sim-variable-select"
                            value={selectedVarCatId}
                            onChange={(e) => setSelectedVarCatId(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
                          >
                            {simulation.editableVariableCategories.map((row) => (
                              <option key={row.categoryId} value={row.categoryId}>
                                {row.label} (
                                {row.currentBudgetLimit !== null
                                  ? `límite ${formatEUR(row.currentBudgetLimit)}`
                                  : 'sin presupuesto'}
                                )
                              </option>
                            ))}
                          </select>
                        </label>

                        {selectedVarItem && (
                          <label className="block space-y-1">
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Nuevo límite mensual (€)
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              data-testid="sim-variable-limit-input"
                              value={varInputs[selectedVarItem.categoryId] ?? ''}
                              onChange={(e) =>
                                setVarInputs((prev) => ({
                                  ...prev,
                                  [selectedVarItem.categoryId]: e.target.value,
                                }))
                              }
                              placeholder={
                                selectedVarItem.currentBudgetLimit !== null
                                  ? `Vacío = mantener ${formatEUR(selectedVarItem.currentBudgetLimit)}`
                                  : 'Vacío = sin límite · 0 = límite 0 €'
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]"
                            />
                          </label>
                        )}
                      </div>

                      {selectedVarItem && parsedOverrides.varErrors[selectedVarItem.categoryId] && (
                        <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{parsedOverrides.varErrors[selectedVarItem.categoryId]}</span>
                        </p>
                      )}

                      {selectedVarItem && (
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Reparto:{' '}
                              <strong className="text-[#0F1F24] dark:text-[#F0F5F6]">
                                {selectedVarItem.ruleLabel}
                              </strong>
                            </span>
                            <span className="tabular-nums">
                              Consumido/comprometido:{' '}
                              <strong>
                                {formatEUR(
                                  roundCents(selectedVarItem.registeredAll + selectedVarItem.pendingAll)
                                )}
                              </strong>
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Vacío mantiene el actual · 0 simula un límite explícito de 0 €.
                            </span>
                            <span
                              data-testid="sim-variable-margin-preview"
                              className="tabular-nums font-medium"
                            >
                              Margen: {formatEUR(selectedVarItem.currentMargin)} →{' '}
                              <strong className="text-[#0E5A64] dark:text-[#5EEAD4]">
                                {formatEUR(selectedVarItem.simulatedMargin)}
                              </strong>
                            </span>
                          </div>
                        </div>
                      )}

                      {activeVarOverrides.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {activeVarOverrides.map((row) => (
                            <button
                              key={row.categoryId}
                              type="button"
                              onClick={() =>
                                setVarInputs((prev) => {
                                  const next = { ...prev };
                                  delete next[row.categoryId];
                                  return next;
                                })
                              }
                              className="min-h-[36px] px-2.5 rounded-lg bg-[#0E5A64]/10 dark:bg-[#2AA1AE]/20 text-[#0E5A64] dark:text-[#5EEAD4] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0E5A64]/15"
                              title={`Quitar simulación de ${row.label}`}
                            >
                              <span className="tabular-nums">
                                {row.label}:{' '}
                                {row.currentBudgetLimit !== null
                                  ? formatEUR(row.currentBudgetLimit)
                                  : 'Sin límite'}{' '}
                                →{' '}
                                {row.simulatedBudgetLimit !== null
                                  ? formatEUR(row.simulatedBudgetLimit)
                                  : 'Sin límite'}
                              </span>
                              <X className="w-3.5 h-3.5" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Sección C: Ahorro previsto del mes */}
                <section
                  aria-labelledby="sim-sec-savings"
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025] p-4 space-y-3"
                >
                  <div className="space-y-0.5">
                    <h3
                      id="sim-sec-savings"
                      className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
                    >
                      C) Cambiar el ahorro previsto del mes
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Prueba otro importe total de ahorro para ver cuánto aportaría cada uno con el reparto actual del ahorro ({simulation.savingsSplitPctA}% / {simulation.savingsSplitPctB}%), sin redistribuir metas ni crear un plan real.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Ahorro total simulado del mes (€)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        data-testid="sim-savings-target-input"
                        value={savingsInput}
                        onChange={(e) => setSavingsInput(e.target.value)}
                        placeholder={
                          simulation.hasCurrentSavingsPlan
                            ? `Actual: ${formatEUR(simulation.current.savings.totalPlanned)}`
                            : 'Sin plan actual · Ej. 300'
                        }
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]"
                      />
                    </label>

                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                        {simulation.hasCurrentSavingsPlan
                          ? `${savingsSourceLabel}: ${formatEUR(simulation.current.savings.totalPlanned)}`
                          : 'Situación actual: Sin plan de ahorro'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {parsedOverrides.overrides.savingsTargetOverride !== null
                          ? `Diferencia en ahorro total: ${formatSignedDeltaEUR(simulation.deltas.savings.total)}`
                          : 'Vacío mantiene el actual · 0 simula 0 €.'}
                      </p>
                    </div>
                  </div>

                  {parsedOverrides.savingsError && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{parsedOverrides.savingsError}</span>
                    </p>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>

        {/* Pie: solo Restablecer y Cerrar sin guardar (sin botón "Aplicar a mis cuentas") */}
        {!isClosed && (
          <footer className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0C171B] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <button
              type="button"
              data-testid="sim-reset-btn"
              disabled={!parsedOverrides.hasAnyRawInput}
              onClick={handleResetAll}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Restablecer</span>
            </button>

            <button
              type="button"
              data-testid="sim-close-btn"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
            >
              <span>Cerrar sin guardar</span>
            </button>
          </footer>
        )}
      </div>
    </div>
  );
};
