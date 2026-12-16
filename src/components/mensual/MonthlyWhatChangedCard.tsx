import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  MonthlyInsightAction,
  MonthlyInsightItem,
  MonthlyInsightKind,
} from '../../domain/monthlyInsights';
import type { UiMode } from '../../types/nido';

interface MonthlyWhatChangedCardProps {
  uiMode: UiMode;
  items: MonthlyInsightItem[];
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  onAction?: (action: MonthlyInsightAction) => void;
}

function getKindIcon(kind: MonthlyInsightKind) {
  switch (kind) {
    case 'budget_overrun':
      return AlertTriangle;
    case 'pending_recurring':
      return CalendarClock;
    case 'category_delta':
    default:
      return TrendingUp;
  }
}

function getKindBadgeClass(kind: MonthlyInsightKind): string {
  switch (kind) {
    case 'budget_overrun':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
    case 'pending_recurring':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200';
    case 'category_delta':
    default:
      return 'bg-[#0E5A64]/10 text-[#0E5A64] dark:bg-[#5EEAD4]/15 dark:text-[#5EEAD4]';
  }
}

export const MonthlyWhatChangedCard: React.FC<MonthlyWhatChangedCardProps> = ({
  uiMode,
  items,
  loading,
  error,
  onRetry,
  onAction,
}) => {
  // No rellenar espacio con mensajes de poco valor si no hay observaciones relevantes ni carga/error activo.
  if (!loading && !error && items.length === 0) {
    return null;
  }

  const containerClass =
    uiMode === 'sencillo'
      ? 'rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3'
      : 'rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3';

  return (
    <section aria-label="Qué cambió este mes" className={containerClass}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#0E5A64]/10 text-[#0E5A64] dark:bg-[#5EEAD4]/15 dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          </span>
          <h2 className="font-display text-sm sm:text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
            Qué cambió este mes
          </h2>
        </div>
        {loading && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Comparando...
          </span>
        )}
      </div>

      {loading && items.length === 0 && (
        <div className="space-y-2" aria-busy="true" aria-live="polite">
          <div className="h-4 w-5/6 rounded-md bg-slate-100 dark:bg-slate-800 motion-safe:animate-pulse" />
          <div className="h-4 w-3/4 rounded-md bg-slate-100 dark:bg-slate-800 motion-safe:animate-pulse" />
        </div>
      )}

      {items.length > 0 && (
        <ul className="space-y-2.5">
          {items.map((item) => {
            const Icon = getKindIcon(item.kind);
            const badgeClass = getKindBadgeClass(item.kind);

            return (
              <li
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl bg-slate-50/80 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800/80 px-3.5 py-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${badgeClass}`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <p className="text-sm text-[#0F1F24] dark:text-[#F0F5F6] leading-snug">
                    {item.text}
                  </p>
                </div>

                {uiMode === 'avanzado' && item.action && onAction && (
                  <button
                    type="button"
                    onClick={() => onAction(item.action!)}
                    className="min-h-[44px] sm:min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 dark:hover:bg-[#5EEAD4]/10 inline-flex items-center justify-center gap-1 shrink-0 self-start sm:self-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E5A64]"
                  >
                    <span>{item.action.label}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span>No se pudo cargar la comparativa con el mes anterior.</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 font-semibold inline-flex items-center gap-1.5 hover:bg-amber-100/60 dark:hover:bg-amber-900/40"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reintentar</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
};
