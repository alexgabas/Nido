import React from 'react';
import {
  ArrowRight,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  PiggyBank,
  Wallet,
} from 'lucide-react';
import type {
  MyMonthlyAccountContributionRow,
  MyMonthlyContributionsSummary,
} from '../../domain/accountBalances';
import { formatEUR, formatMonthLabelES } from '../../domain/finance';
import { COMMON_ACCOUNT_ID, type AccountMovementAccount } from '../../types/nido';

interface MyMonthlyContributionsBlockProps {
  summary: MyMonthlyContributionsSummary;
  loadingSavingsPlan?: boolean;
  savingsPlanLoadError?: boolean;
  primaryButtonTestId: string;
  onOpenContribution: (destination: AccountMovementAccount) => void;
}

export const MyMonthlyContributionsBlock: React.FC<MyMonthlyContributionsBlockProps> = ({
  summary,
  loadingSavingsPlan = false,
  savingsPlanLoadError = false,
  primaryButtonTestId,
  onOpenContribution,
}) => {
  const renderRowContent = (row: MyMonthlyAccountContributionRow, isInteractive: boolean) => {
    const isSavings = row.account === 'ahorro';
    const Icon = isSavings ? PiggyBank : Wallet;
    const isLoadingForecast = isSavings && loadingSavingsPlan && !row.hasForecast;

    const plannedText = isLoadingForecast
      ? 'Cargando…'
      : row.hasForecast && row.plannedAmount !== null
        ? formatEUR(row.plannedAmount)
        : 'Sin previsión';

    let statusToneClass = 'text-slate-600 dark:text-slate-400';
    if (row.status === 'pendiente') {
      statusToneClass = 'text-[#0E5A64] dark:text-[#5EEAD4] font-semibold';
    } else if (row.status === 'completado' || row.status === 'excedido') {
      statusToneClass = 'text-emerald-700 dark:text-emerald-300 font-semibold';
    } else if (row.status === 'pendiente_sincronizacion') {
      statusToneClass = 'text-amber-700 dark:text-amber-300 font-semibold';
    }

    const displayStatusLabel = isLoadingForecast
      ? 'Cargando previsión…'
      : row.statusLabel;

    return (
      <div className="w-full flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isSavings
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[#0E5A64]/10 dark:bg-[#5EEAD4]/15 text-[#0E5A64] dark:text-[#5EEAD4]'
              }`}
            >
              <Icon className="w-4 h-4" />
            </span>
            <span className="text-sm font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
              {row.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400 tabular-nums pl-9">
            <span>
              Previsto:{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {plannedText}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Aportado:{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {formatEUR(row.contributedAmount)}
              </strong>
            </span>
          </div>

          <div className="pl-9 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
            {(row.status === 'completado' || row.status === 'excedido') && !isLoadingForecast && (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            {row.status === 'pendiente_sincronizacion' && (
              <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <span data-testid={`my-contrib-status-${row.account}`} className={statusToneClass}>
              {displayStatusLabel}
            </span>
            {isSavings && savingsPlanLoadError && !row.hasForecast && !isLoadingForecast && (
              <span className="text-[11px] text-amber-700 dark:text-amber-300">
                (no se pudo cargar el plan mensual)
              </span>
            )}
          </div>
        </div>

        {isInteractive && (
          <span className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] pl-1">
            <span>Aportar</span>
            <ArrowRight className="w-4 h-4" />
          </span>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Mis aportaciones del mes"
      data-testid="inicio-my-contributions-block"
      className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6] leading-tight">
            Mis aportaciones del mes
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 capitalize mt-0.5">
            {formatMonthLabelES(summary.monthKey)}
          </p>
        </div>

        <button
          type="button"
          data-testid={primaryButtonTestId}
          onClick={() => onOpenContribution(COMMON_ACCOUNT_ID)}
          className="min-h-[44px] px-3.5 sm:px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all shadow-xs shrink-0"
        >
          <ArrowUpCircle className="w-4 h-4 shrink-0" />
          <span>Registrar aportación</span>
        </button>
      </div>

      {summary.earlyMonthNotice && (
        <p
          data-testid="inicio-early-month-notice"
          className="text-xs sm:text-sm text-[#0E5A64] dark:text-[#5EEAD4] bg-[#0E5A64]/8 dark:bg-[#5EEAD4]/10 rounded-xl px-3 py-2 font-medium tabular-nums"
        >
          {summary.earlyMonthNotice}
        </p>
      )}

      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80">
        {summary.rows.map((row) => {
          const canOpenFromRow = row.hasForecast && row.pendingAmount > 0 && !row.hasPendingSync;

          if (canOpenFromRow) {
            return (
              <button
                key={row.account}
                type="button"
                data-testid={`my-contrib-row-${row.account}`}
                onClick={() => onOpenContribution(row.account)}
                aria-label={`Registrar aportación en ${row.label}. ${row.statusLabel}`}
                className="w-full min-h-[60px] py-3 px-2 rounded-xl text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 active:scale-[0.995] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0E5A64]"
              >
                {renderRowContent(row, true)}
              </button>
            );
          }

          return (
            <div
              key={row.account}
              data-testid={`my-contrib-row-${row.account}`}
              className="w-full min-h-[60px] py-3 px-2"
            >
              {renderRowContent(row, false)}
            </div>
          );
        })}
      </div>
    </section>
  );
};
