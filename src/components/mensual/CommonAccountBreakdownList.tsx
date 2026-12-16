import React from 'react';
import { AlertCircle } from 'lucide-react';
import type { CommonAccountBreakdownItem } from '../../domain/commonAccountRadar';
import { formatEUR } from '../../domain/finance';
import { CategoryTag } from '../CategoryTag';

interface CommonAccountBreakdownListProps {
  items: CommonAccountBreakdownItem[];
  total: number;
  shareA: number;
  shareB: number;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  compact?: boolean;
}

const KIND_LABELS: Record<CommonAccountBreakdownItem['kind'], string> = {
  registered: 'Registrado',
  pending_recurring: 'Previsto',
  planned_variable: 'Variable',
};

const KIND_CLASSES: Record<CommonAccountBreakdownItem['kind'], string> = {
  registered: 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200',
  pending_recurring:
    'bg-[#0E5A64]/12 dark:bg-[#2AA1AE]/20 text-[#0E5A64] dark:text-[#5EEAD4]',
  planned_variable:
    'bg-amber-100/80 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200',
};

export const CommonAccountBreakdownList: React.FC<CommonAccountBreakdownListProps> = ({
  items,
  total,
  shareA,
  shareB,
  shortNameA,
  shortNameB,
  hasPartner,
  compact = false,
}) => {
  if (items.length === 0) return null;

  return (
    <div
      data-testid="common-account-breakdown-list"
      className={`rounded-xl bg-white dark:bg-[#132025] border border-slate-200/80 dark:border-slate-800 ${
        compact ? 'p-3 space-y-2' : 'p-3.5 space-y-2.5'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Desglose por partida ({items.length})
        </p>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          Total {formatEUR(total)}
        </span>
      </div>

      <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto pr-0.5">
        {items.map((item) => (
          <li
            key={item.id}
            data-testid={`breakdown-item-${item.kind}`}
            className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${KIND_CLASSES[item.kind]}`}
                >
                  {KIND_LABELS[item.kind]}
                </span>
                <CategoryTag category={item.category} size="xs" />
                <span className="text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                  {item.concept}
                </span>
              </div>
              <p
                className={`text-[11px] flex items-center gap-1 ${
                  item.missingSalaryData
                    ? 'text-amber-800 dark:text-amber-300 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.missingSalaryData && <AlertCircle className="w-3 h-3 shrink-0" />}
                <span>{item.ruleLabel}</span>
              </p>
            </div>

            <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 shrink-0 tabular-nums">
              <span className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                {formatEUR(item.amount)}
              </span>
              {hasPartner && (
                <span className="text-[11px] text-slate-600 dark:text-slate-300">
                  {shortNameA} <strong>{formatEUR(item.shareA)}</strong> · {shortNameB}{' '}
                  <strong>{formatEUR(item.shareB)}</strong>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {hasPartner && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
          <span className="font-semibold">Suma reconciliada</span>
          <span>
            {shortNameA} <strong>{formatEUR(shareA)}</strong> · {shortNameB}{' '}
            <strong>{formatEUR(shareB)}</strong>
          </span>
        </div>
      )}
    </div>
  );
};
