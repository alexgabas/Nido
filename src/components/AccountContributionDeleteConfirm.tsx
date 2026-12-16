import React, { useEffect, useState } from 'react';
import { AlertCircle, Trash2, X } from 'lucide-react';
import { resolveAccountMovementOrigin } from '../domain/accountBalances';
import { formatDateES, formatEUR } from '../domain/finance';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import { usePwaUpdateBlock } from '../services/pwaUpdateGuard';
import { COMMON_ACCOUNT_ID, type AccountMovement } from '../types/nido';

interface AccountContributionDeleteConfirmProps {
  movement: AccountMovement | null;
  memberLabel: (uid: string) => string;
  onCancel: () => void;
  onConfirmDelete: (movementId: string) => Promise<void>;
}

export const AccountContributionDeleteConfirm: React.FC<AccountContributionDeleteConfirmProps> = ({
  movement,
  memberLabel,
  onCancel,
  onConfirmDelete,
}) => {
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const open = Boolean(movement);
  usePwaUpdateBlock(deleting, 'write');

  useEffect(() => {
    setErrorMsg(null);
    setDeleting(false);
  }, [movement?.id]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, deleting, onCancel]);

  if (!movement) return null;

  const isDeposit = movement.kind === 'aportacion';
  const isOtherOrigin = resolveAccountMovementOrigin(movement) === 'other';
  const accountLabel =
    movement.account === COMMON_ACCOUNT_ID ? 'Cuenta común · Gastos' : 'Cuenta de ahorro';
  const contributorLabel = isOtherOrigin ? 'Otros' : memberLabel(movement.contributorUid);

  const handleConfirm = async () => {
    if (deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onConfirmDelete(movement.id);
      onCancel();
    } catch (err) {
      setErrorMsg(
        toUserFriendlyErrorMessage(
          err,
          'No se pudo eliminar el movimiento. Conserva los datos y vuelve a intentarlo.'
        )
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-contribution-confirm-title"
      data-testid="delete-contribution-confirm-modal"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#B42318]/12 text-[#B42318] dark:text-[#FCA5A5] flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="delete-contribution-confirm-title"
                className="font-display text-base font-bold leading-tight text-[#0F1F24] dark:text-[#F0F5F6]"
              >
                {isDeposit ? '¿Eliminar esta aportación?' : '¿Eliminar esta retirada?'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Esta acción no se puede deshacer.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <dl
          data-testid="delete-contribution-summary"
          className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs"
        >
          <dt className="text-slate-500 dark:text-slate-400">Cuenta</dt>
          <dd className="font-semibold text-right text-[#0F1F24] dark:text-[#F0F5F6]">
            {accountLabel}
          </dd>
          <dt className="text-slate-500 dark:text-slate-400">Importe</dt>
          <dd className="font-mono-num font-bold text-right text-[#0F1F24] dark:text-[#F0F5F6] tabular-nums">
            {formatEUR(movement.amount)}
          </dd>
          <dt className="text-slate-500 dark:text-slate-400">Fecha</dt>
          <dd className="font-semibold text-right text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatDateES(movement.date)}
          </dd>
          <dt className="text-slate-500 dark:text-slate-400">
            {isOtherOrigin ? 'Origen' : isDeposit ? 'Aporta' : 'Retira'}
          </dt>
          <dd className="font-semibold text-right text-[#0F1F24] dark:text-[#F0F5F6]">
            {contributorLabel}
          </dd>
          {movement.note && (
            <>
              <dt className="text-slate-500 dark:text-slate-400">
                {isOtherOrigin ? 'Concepto' : 'Nota'}
              </dt>
              <dd className="font-medium text-right text-slate-700 dark:text-slate-200 break-words">
                {movement.note}
              </dd>
            </>
          )}
        </dl>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Se quitará del saldo calculado de {accountLabel}
          {isDeposit
            ? ' y de «Mis aportaciones del mes» (y, si era de ahorro, recalculará la asignación a metas).'
            : ' y recalculará la asignación a metas.'}{' '}
          No modifica gastos, presupuestos ni liquidaciones ni el saldo de partida.
        </p>

        {errorMsg && (
          <div
            role="alert"
            data-testid="delete-contribution-error"
            className="rounded-xl bg-[#B42318]/10 border border-[#B42318]/30 text-[#B42318] dark:text-[#FCA5A5] p-3 text-xs font-medium flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            data-testid="cancel-delete-contribution-btn"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="confirm-delete-contribution-btn"
            disabled={deleting}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] px-4 rounded-xl bg-[#B42318] hover:bg-[#912018] text-white text-sm font-bold disabled:opacity-50 transition-colors"
          >
            {deleting
              ? 'Eliminando...'
              : isDeposit
                ? 'Eliminar aportación'
                : 'Eliminar retirada'}
          </button>
        </div>
      </div>
    </div>
  );
};
