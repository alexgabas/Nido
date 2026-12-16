import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Landmark, PiggyBank } from 'lucide-react';
import { formatEUR, formatMonthLabelES } from '../../domain/finance';
import type { MonthlyHouseholdContributionsResult } from '../../domain/savingsPlan';
import type { UiMode } from '../../types/nido';
import { CommonAccountBreakdownList } from '../mensual/CommonAccountBreakdownList';

interface MonthlyContributionsCardProps {
  contributions: MonthlyHouseholdContributionsResult;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  uiMode: UiMode;
  onOpenMensual?: () => void;
  onOpenPlanEditor?: () => void;
  onOpenContributionModal?: (destination: 'cuenta_comun' | 'ahorro') => void;
}

export const MonthlyContributionsCard: React.FC<MonthlyContributionsCardProps> = ({
  contributions,
  shortNameA,
  shortNameB,
  hasPartner,
  uiMode,
  onOpenMensual,
  onOpenPlanEditor,
  onOpenContributionModal,
}) => {
  const { expenses, savings, splitPctA, splitPctB, monthKey } = contributions;
  const monthLabel = formatMonthLabelES(monthKey);
  const [showExpenseBreakdown, setShowExpenseBreakdown] = useState(uiMode === 'avanzado');

  useEffect(() => {
    setShowExpenseBreakdown(uiMode === 'avanzado');
  }, [uiMode]);

  const savingsSourceBadge =
    savings.planSource === 'saved'
      ? 'Plan guardado para este mes'
      : savings.planSource === 'habitual'
        ? 'Propuesta del plan habitual'
        : 'Sin plan configurado';

  return (
    <section
      aria-label="Cuánto pone cada uno este mes"
      data-testid="monthly-contributions-card"
      className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
            Cuánto pone cada uno · {monthLabel}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {expenses.usesExpenseSplitRules
              ? `Dos cifras separadas: gastos de Cuenta común según sus reglas por categoría/plantilla y ahorro según ingresos (${shortNameA} ${splitPctA}% · ${shortNameB} ${splitPctB}%). Nunca se mezclan como una deuda única.`
              : `Dos cifras separadas según vuestro reparto (${shortNameA} ${splitPctA}% · ${shortNameB} ${splitPctB}%): gastos de Cuenta común y ahorro. Nunca se mezclan como una deuda única.`}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* Bloque A — Gastos de Cuenta común */}
        <div
          data-testid="contribution-expenses-block"
          className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <Landmark className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    Aportación prevista para gastos
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Cuenta común
                    {expenses.usesExpenseSplitRules ? ' · Reglas de gastos' : ''}
                  </p>
                </div>
              </div>
              <span className="font-display text-base font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4] shrink-0">
                {formatEUR(expenses.total)}
              </span>
            </div>

            {expenses.total > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {shortNameA}
                  </p>
                  <p className="font-display text-base font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
                    {formatEUR(expenses.shareA)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Aportado: <strong>{formatEUR(expenses.contributedA)}</strong>
                  </p>
                </div>
                {hasPartner ? (
                  <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-0.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {shortNameB}
                    </p>
                    <p className="font-display text-base font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
                      {formatEUR(expenses.shareB)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Aportado: <strong>{formatEUR(expenses.contributedB)}</strong>
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 flex items-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Hogar de 1 miembro
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sin gastos ni previsiones asignadas a la Cuenta común en este mes.
              </p>
            )}

            {expenses.otherInflowsTotal > 0 && (
              <p
                data-testid="contributions-expenses-other-inflows"
                className="text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] tabular-nums"
              >
                Ingresos de otros este mes: <strong>{formatEUR(expenses.otherInflowsTotal)}</strong>{' '}
                (separado de vuestras aportaciones personales).
              </p>
            )}

            {expenses.hasMissingSalaryData && (
              <div
                role="alert"
                className="rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-700/60 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Hay partidas en modo «Según salarios» sin ingresos configurados en Ajustes →
                  Ingresos y reparto.
                </span>
              </div>
            )}

            {uiMode === 'avanzado' && expenses.total > 0 && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                Registrado: {formatEUR(expenses.registeredCommonTotal)} · Pendiente:{' '}
                {formatEUR(expenses.pendingCommonRecurringTotal)}
                {expenses.plannedVariableMarginTotal > 0
                  ? ` · Variable planificado: ${formatEUR(expenses.plannedVariableMarginTotal)}`
                  : ''}
                {expenses.usesExpenseSplitRules || expenses.hasCustomSplitOverrides
                  ? ' · Aplica reglas por partida.'
                  : ''}
              </p>
            )}

            {expenses.breakdownItems.length > 0 && (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="contributions-toggle-expense-breakdown"
                  aria-expanded={showExpenseBreakdown}
                  onClick={() => setShowExpenseBreakdown((v) => !v)}
                  className="min-h-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5"
                >
                  <span>
                    {showExpenseBreakdown
                      ? 'Ocultar detalle por partida'
                      : `Ver detalle por partida (${expenses.breakdownItems.length})`}
                  </span>
                  {showExpenseBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {showExpenseBreakdown && (
                  <CommonAccountBreakdownList
                    items={expenses.breakdownItems}
                    total={expenses.total}
                    shareA={expenses.shareA}
                    shareB={expenses.shareB}
                    shortNameA={shortNameA}
                    shortNameB={shortNameB}
                    hasPartner={hasPartner}
                    compact
                  />
                )}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Solo Cuenta común. Saldo registrado aparte en Mensual.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {onOpenContributionModal && (
                <button
                  type="button"
                  onClick={() => onOpenContributionModal('cuenta_comun')}
                  className="text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline min-h-[36px]"
                >
                  Registrar aportación
                </button>
              )}
              {onOpenMensual && (
                <button
                  type="button"
                  onClick={onOpenMensual}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline min-h-[36px]"
                >
                  Ver radar en Mensual
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bloque B — Ahorro */}
        <div
          data-testid="contribution-savings-block"
          className="rounded-2xl bg-[#0E5A64]/5 dark:bg-[#2AA1AE]/10 border border-[#0E5A64]/20 p-4 flex flex-col justify-between gap-3"
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[#0E5A64] text-white flex items-center justify-center shrink-0">
                  <PiggyBank className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    Aportación prevista para ahorro
                  </p>
                  <p className="text-[11px] text-[#0E5A64] dark:text-[#5EEAD4] font-medium">
                    {savingsSourceBadge} · {shortNameA} {splitPctA}% / {shortNameB} {splitPctB}%
                  </p>
                </div>
              </div>
              <span className="font-display text-base font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4] shrink-0">
                {formatEUR(savings.totalPlanned)}
              </span>
            </div>

            {savings.totalPlanned > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {shortNameA}
                  </p>
                  <p className="font-display text-base font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
                    {formatEUR(savings.shareA)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Aportado: <strong>{formatEUR(savings.contributedA)}</strong>
                  </p>
                </div>
                {hasPartner ? (
                  <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 space-y-0.5">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {shortNameB}
                    </p>
                    <p className="font-display text-base font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
                      {formatEUR(savings.shareB)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Aportado: <strong>{formatEUR(savings.contributedB)}</strong>
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 p-2.5 flex items-center">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Hogar de 1 miembro
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Aún no hay ahorro planificado para este mes.
                </p>
                {onOpenPlanEditor && (
                  <button
                    type="button"
                    onClick={onOpenPlanEditor}
                    className="min-h-[40px] px-3 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-semibold"
                  >
                    Planificar ahorro del mes
                  </button>
                )}
              </div>
            )}

            {(savings.otherInflowsTotal > 0 ||
              savings.contributedCommon > 0 ||
              savings.withdrawnTotal > 0 ||
              savings.unassignedAmount > 0) && (
              <div className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                {savings.otherInflowsTotal > 0 && (
                  <p
                    data-testid="contributions-savings-other-inflows"
                    className="font-semibold text-[#0E5A64] dark:text-[#5EEAD4]"
                  >
                    Ingresos de otros este mes:{' '}
                    <strong>{formatEUR(savings.otherInflowsTotal)}</strong> (separado de vuestras
                    aportaciones personales).
                  </p>
                )}
                {savings.contributedCommon > 0 && (
                  <p>
                    Aportado desde Cuenta común este mes:{' '}
                    <strong>{formatEUR(savings.contributedCommon)}</strong>
                  </p>
                )}
                {savings.unassignedAmount > 0 && (
                  <p className="text-amber-800 dark:text-amber-300">
                    Sin asignar a metas: <strong>{formatEUR(savings.unassignedAmount)}</strong> (no
                    cuenta como ahorro real).
                  </p>
                )}
                {savings.withdrawnTotal > 0 && (
                  <p className="text-[#B42318] dark:text-[#FCA5A5]">
                    Retiradas de huchas este mes: −{formatEUR(savings.withdrawnTotal)} (mostradas
                    aparte).
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[#0E5A64]/15 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              El ahorro mantiene su reparto según ingresos. Guardar un plan orienta cuánto apartar: no
              mueve dinero ni registra aportaciones reales.
            </p>
            {onOpenContributionModal && (
              <button
                type="button"
                onClick={() => onOpenContributionModal('ahorro')}
                className="text-xs font-bold text-[#15803D] dark:text-[#4ADE80] hover:underline min-h-[36px] shrink-0"
              >
                Registrar aportación
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
