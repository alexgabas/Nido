import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  ListChecks,
  Scale,
  X,
} from 'lucide-react';
import {
  computeAccountBalanceCheck,
  type BalanceCheckSameDayMode,
} from '../domain/accountBalances';
import { formatDateES, formatEUR, getTodayLocalISO } from '../domain/finance';
import {
  COMMON_ACCOUNT_ID,
  type AccountMovement,
  type AccountMovementAccount,
  type AccountOpeningBalance,
  type Transaction,
  type UiMode,
} from '../types/nido';
import { CsvBalanceReviewModal } from './CsvBalanceReviewModal';

interface AccountBalanceCheckPanelProps {
  account: AccountMovementAccount;
  openingBalance: AccountOpeningBalance | null | undefined;
  accountMovements: readonly AccountMovement[];
  transactions?: readonly Transaction[];
  onOpenMovementsLedger?: () => void;
  ledgerCount?: number;
  uiMode?: UiMode;
  testIdPrefix: 'common' | 'savings';
}

/**
 * Herramienta de solo lectura «Comprobar saldo» integrada dentro de Cuenta común y Cuenta de ahorro.
 * - El saldo del banco introducido vive únicamente en estado local efímero (nunca se persiste).
 * - Nunca modifica saldos iniciales, movimientos, metas ni presupuestos.
 * - Si falta el saldo inicial o la fecha es anterior a su referencia, explica el motivo sin usar 0 €.
 * - En modo Avanzado incluye «Revisar extracto CSV» (estrictamente de lectura y procesado en el dispositivo).
 */
export const AccountBalanceCheckPanel: React.FC<AccountBalanceCheckPanelProps> = ({
  account,
  openingBalance,
  accountMovements,
  transactions,
  onOpenMovementsLedger,
  ledgerCount,
  uiMode = 'sencillo',
  testIdPrefix,
}) => {
  const todayISO = getTodayLocalISO();
  const [open, setOpen] = useState(false);
  const [bankBalanceInput, setBankBalanceInput] = useState('');
  const [referenceDate, setReferenceDate] = useState(todayISO);
  const [sameDayMode, setSameDayMode] = useState<BalanceCheckSameDayMode>('include_same_day');
  const [csvReviewOpen, setCsvReviewOpen] = useState(false);

  const accountLabel = account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
  const isAdvanced = uiMode === 'avanzado';

  const parsedBankBalance = useMemo(() => {
    const clean = bankBalanceInput.trim().replace(/\s+/g, '').replace('€', '').replace(',', '.');
    if (clean === '') return null;
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * 100) / 100;
  }, [bankBalanceInput]);

  const checkResult = useMemo(() => {
    if (!open) return null;
    // Si no hay saldo inicial o la fecha es anterior a la referencia, devolvemos el diagnóstico incluso antes de escribir el saldo bancario.
    if (!openingBalance) {
      return computeAccountBalanceCheck({
        account,
        openingBalance,
        bankBalance: 0,
        referenceDate,
        sameDayMode,
        accountMovements,
        transactions,
      });
    }
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(referenceDate) &&
      (referenceDate < openingBalance.referenceDate ||
        (referenceDate === openingBalance.referenceDate &&
          openingBalance.sameDayPolicy === 'included_in_opening' &&
          sameDayMode === 'exclude_same_day'))
    ) {
      return computeAccountBalanceCheck({
        account,
        openingBalance,
        bankBalance: 0,
        referenceDate,
        sameDayMode,
        accountMovements,
        transactions,
      });
    }
    if (parsedBankBalance === null) return null;
    return computeAccountBalanceCheck({
      account,
      openingBalance,
      bankBalance: parsedBankBalance,
      referenceDate,
      sameDayMode,
      accountMovements,
      transactions,
    });
  }, [
    open,
    account,
    openingBalance,
    parsedBankBalance,
    referenceDate,
    sameDayMode,
    accountMovements,
    transactions,
  ]);

  const handleToggleOpen = () => {
    if (!open) {
      setReferenceDate(todayISO);
      setSameDayMode('include_same_day');
      setBankBalanceInput('');
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  if (!open) {
    return (
      <>
        <button
          type="button"
          data-testid={`${testIdPrefix}-check-balance-btn`}
          onClick={handleToggleOpen}
          className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors"
        >
          <Scale className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
          <span>Comprobar saldo</span>
        </button>

        {isAdvanced && csvReviewOpen && (
          <CsvBalanceReviewModal
            open={csvReviewOpen}
            onClose={() => setCsvReviewOpen(false)}
            initialAccount={account}
            initialBankBalanceInput={bankBalanceInput}
            initialReferenceDate={referenceDate}
            initialSameDayMode={sameDayMode}
          />
        )}
      </>
    );
  }

  return (
    <div
      data-testid={`${testIdPrefix}-check-balance-panel`}
      className="w-full rounded-xl bg-white dark:bg-[#132025] border border-[#0E5A64]/30 dark:border-[#2AA1AE]/40 p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0" />
            <span>Comprobar saldo · {accountLabel}</span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Solo comparación puntual: el saldo que escribas no se guarda ni cambia tu saldo inicial,
            movimientos o metas.
          </p>
        </div>
        <button
          type="button"
          aria-label="Cerrar comprobar saldo"
          data-testid={`${testIdPrefix}-check-close-btn`}
          onClick={() => setOpen(false)}
          className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {!openingBalance ? (
        <div
          data-testid={`${testIdPrefix}-check-result`}
          className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 p-3 space-y-2 text-xs text-amber-950 dark:text-amber-200"
        >
          <p className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>No se puede comprobar el saldo todavía</span>
          </p>
          <p className="text-[11px]">
            Aún no hay saldo de partida configurado para {accountLabel}. Configura primero el saldo
            inicial y su fecha de referencia (Nido no usa 0 € como sustituto).
          </p>
          {isAdvanced && (
            <div className="pt-1">
              <button
                type="button"
                data-testid={`${testIdPrefix}-open-csv-review-btn`}
                onClick={() => setCsvReviewOpen(true)}
                className="min-h-[40px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white/85 dark:bg-black/20 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-white dark:hover:bg-black/30 whitespace-nowrap"
              >
                <FileSearch className="w-3.5 h-3.5" />
                <span>Revisar extracto CSV</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Saldo que ves en el banco (€)
              </span>
              <input
                type="text"
                inputMode="decimal"
                data-testid={`${testIdPrefix}-check-bank-input`}
                value={bankBalanceInput}
                onChange={(e) => setBankBalanceInput(e.target.value)}
                placeholder="Ej. 1.245,80"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold tabular-nums"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Fecha de referencia
              </span>
              <input
                type="date"
                data-testid={`${testIdPrefix}-check-date-input`}
                value={referenceDate}
                onChange={(e) => setReferenceDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm font-semibold"
              />
            </label>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              ¿El saldo del banco incluye los movimientos del {formatDateES(referenceDate)}?
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 cursor-pointer text-xs">
                <input
                  type="radio"
                  name={`${testIdPrefix}-balance-check-sameday`}
                  data-testid={`${testIdPrefix}-check-sameday-include`}
                  checked={sameDayMode === 'include_same_day'}
                  onChange={() => setSameDayMode('include_same_day')}
                  className="mt-0.5 accent-[#0E5A64]"
                />
                <span>
                  <strong>Sí, incluye ese día</strong> — compara con los movimientos registrados
                  hasta el {formatDateES(referenceDate)} inclusive.
                </span>
              </label>
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 cursor-pointer text-xs">
                <input
                  type="radio"
                  name={`${testIdPrefix}-balance-check-sameday`}
                  data-testid={`${testIdPrefix}-check-sameday-exclude`}
                  checked={sameDayMode === 'exclude_same_day'}
                  onChange={() => setSameDayMode('exclude_same_day')}
                  className="mt-0.5 accent-[#0E5A64]"
                />
                <span>
                  <strong>No, es antes de ese día</strong> — excluye los movimientos con fecha{' '}
                  {formatDateES(referenceDate)}.
                </span>
              </label>
            </div>
          </fieldset>

          {checkResult && (
            <div
              data-testid={`${testIdPrefix}-check-result`}
              role="status"
              className={`rounded-xl border p-3.5 space-y-2 text-xs ${
                checkResult.status === 'match'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-950 dark:text-emerald-200'
                  : checkResult.canCompare
                    ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/60 text-amber-950 dark:text-amber-200'
                    : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              <div className="flex items-start gap-2">
                {checkResult.status === 'match' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#15803D] dark:text-[#4ADE80]" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
                )}
                <div className="space-y-1 min-w-0">
                  <p
                    data-testid={`${testIdPrefix}-check-headline`}
                    className="font-bold text-sm"
                  >
                    {checkResult.headline}
                  </p>
                  {checkResult.canCompare && checkResult.nidoBalance !== null && checkResult.bankBalance !== null && (
                    <p className="font-semibold tabular-nums">
                      Banco: {formatEUR(checkResult.bankBalance)} · Nido:{' '}
                      {formatEUR(checkResult.nidoBalance)}
                    </p>
                  )}
                  <p className="text-[11px] opacity-90">{checkResult.detail}</p>
                </div>
              </div>

              {(onOpenMovementsLedger || isAdvanced) && (
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  {onOpenMovementsLedger && (
                    <button
                      type="button"
                      data-testid={`${testIdPrefix}-check-open-ledger-btn`}
                      onClick={onOpenMovementsLedger}
                      className="min-h-[40px] px-3 rounded-lg border border-current/25 bg-white/80 dark:bg-black/20 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-white dark:hover:bg-black/30 whitespace-nowrap"
                    >
                      <ListChecks className="w-3.5 h-3.5" />
                      <span>
                        Ver detalle de movimientos
                        {typeof ledgerCount === 'number' ? ` (${ledgerCount})` : ''}
                      </span>
                    </button>
                  )}
                  {isAdvanced && (
                    <button
                      type="button"
                      data-testid={`${testIdPrefix}-open-csv-review-btn`}
                      onClick={() => setCsvReviewOpen(true)}
                      className="min-h-[40px] px-3 rounded-lg bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileSearch className="w-3.5 h-3.5" />
                      <span>Revisar extracto CSV</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {isAdvanced && !checkResult && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ¿Hay una diferencia y quieres localizar movimientos concretos?
              </p>
              <button
                type="button"
                data-testid={`${testIdPrefix}-open-csv-review-btn`}
                onClick={() => setCsvReviewOpen(true)}
                className="min-h-[40px] px-3 rounded-xl border border-[#0E5A64]/35 dark:border-[#5EEAD4]/40 bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/15 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/12 dark:hover:bg-[#2AA1AE]/25 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileSearch className="w-3.5 h-3.5" />
                <span>Revisar extracto CSV</span>
              </button>
            </div>
          )}
        </>
      )}

      {isAdvanced && csvReviewOpen && (
        <CsvBalanceReviewModal
          open={csvReviewOpen}
          onClose={() => setCsvReviewOpen(false)}
          initialAccount={account}
          initialBankBalanceInput={bankBalanceInput}
          initialReferenceDate={referenceDate}
          initialSameDayMode={sameDayMode}
        />
      )}
    </div>
  );
};

