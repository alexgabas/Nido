import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUpCircle,
  CheckCircle2,
  Info,
  Landmark,
  Lock,
  Pencil,
  PiggyBank,
  UserCheck,
  X,
} from 'lucide-react';
import { useNido, type ContributionModalOptions } from '../context/NidoContext';
import {
  computeContributionSuggestion,
  evaluateContributionEditOpeningImpact,
  generateAccountMovementId,
  resolveAccountMovementOrigin,
} from '../domain/accountBalances';
import { mergeMonthlyAndCustomBudgetLimits } from '../domain/categories';
import { computeCommonAccountRadar } from '../domain/commonAccountRadar';
import {
  formatDateES,
  formatEUR,
  formatMonthLabelES,
  getCurrentMonthKeyLocal,
  getTodayLocalISO,
  roundCents,
  shiftMonthKey,
} from '../domain/finance';
import { isValidLocalDateISO } from '../domain/monthlyPlanning';
import {
  evaluateMonthlySavingsPlan,
  formatDecimalInputES,
  resolveEffectiveMonthSavingsPlan,
} from '../domain/savingsPlan';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import { usePwaUpdateBlock } from '../services/pwaUpdateGuard';
import {
  COMMON_ACCOUNT_ID,
  MAX_LENGTHS,
  type AccountMovementAccount,
  type AccountMovementKind,
  type AccountMovementOrigin,
  type MonthlyBudget,
  type MonthlySavingsPlan,
  type Transaction,
} from '../types/nido';

interface RecordContributionModalProps {
  open: boolean;
  options: ContributionModalOptions | null;
  onClose: () => void;
}

export const RecordContributionModal: React.FC<RecordContributionModalProps> = ({
  open,
  options,
  onClose,
}) => {
  const {
    household,
    householdId,
    members,
    memberA,
    memberB,
    currentUserProfile,
    effectiveSplitPctA,
    selectedMonthKey,
    budget,
    currentMonthBudget,
    recurring,
    monthTransactions,
    recentTransactions,
    monthClosures,
    goals,
    goalMovements,
    savingsPlans,
    accountMovements,
    categoryRegistry,
    repo,
    showToast,
  } = useNido();

  const todayISO = getTodayLocalISO();
  const currentMonthKey = getCurrentMonthKeyLocal();
  const hasPartner = Boolean(memberB && memberB.uid !== memberA?.uid);
  const currentUid = currentUserProfile?.uid || memberA?.uid || '';

  const [destination, setDestination] = useState<AccountMovementAccount>(COMMON_ACCOUNT_ID);
  const [kind, setKind] = useState<AccountMovementKind>('aportacion');
  const [transferMode, setTransferMode] = useState<boolean>(false);
  const [transferFrom, setTransferFrom] = useState<AccountMovementAccount>(COMMON_ACCOUNT_ID);
  const [contributorOrigin, setContributorOrigin] = useState<AccountMovementOrigin>('member');
  const [contributorUid, setContributorUid] = useState<string>(currentUid);
  const [date, setDate] = useState<string>(todayISO);
  const [amountInput, setAmountInput] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [userEditedAmount, setUserEditedAmount] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // On-demand forecast data for target month (no extra permanent listeners)
  const [loadedMonthKey, setLoadedMonthKey] = useState<string | null>(null);
  const [fetchedBudget, setFetchedBudget] = useState<MonthlyBudget | null>(null);
  const [fetchedSavingsPlan, setFetchedSavingsPlan] = useState<MonthlySavingsPlan | null>(null);
  const [fetchedSharedTxs, setFetchedSharedTxs] = useState<Transaction[] | null>(null);
  const [loadingForecast, setLoadingForecast] = useState(false);

  const inFlightRef = useRef(false);
  const movementIdRef = useRef<string>(generateAccountMovementId());
  const lastSuggestionKeyRef = useRef<string>('');
  const fetchSeqRef = useRef(0);

  usePwaUpdateBlock(open, 'edit');
  usePwaUpdateBlock(submitting, 'write');

  const editingMovement =
    options?.editingMovement && options.editingMovement.kind === 'aportacion'
      ? options.editingMovement
      : null;
  const isEditing = Boolean(editingMovement);

  // Initialize form whenever modal opens, and clear cached on-demand forecast on close
  useEffect(() => {
    if (!open) {
      setLoadedMonthKey(null);
      setFetchedBudget(null);
      setFetchedSavingsPlan(null);
      setFetchedSharedTxs(null);
      setLoadingForecast(false);
      return;
    }

    if (editingMovement) {
      const origOrigin = resolveAccountMovementOrigin(editingMovement);
      const origContributor =
        origOrigin === 'other'
          ? currentUid
          : editingMovement.contributorUid || currentUid;
      setDestination(editingMovement.account);
      setKind('aportacion');
      setContributorOrigin(origOrigin);
      setContributorUid(origContributor);
      setDate(editingMovement.date);
      setAmountInput(formatDecimalInputES(editingMovement.amount));
      setNote(editingMovement.note || '');
      // En edición nunca sobrescribimos el importe original con la sugerencia mensual
      setUserEditedAmount(true);
      setErrorMsg(null);
      setSubmitting(false);
      inFlightRef.current = false;
      movementIdRef.current = editingMovement.id;
      lastSuggestionKeyRef.current = '';
      return;
    }

    const initDest: AccountMovementAccount =
      options?.initialKind === 'retirada'
        ? 'ahorro'
        : options?.initialDestination ?? COMMON_ACCOUNT_ID;
    const initKind: AccountMovementKind = options?.initialKind ?? 'aportacion';
    const initDate =
      options?.initialDate && isValidLocalDateISO(options.initialDate)
        ? options.initialDate
        : getTodayLocalISO();
    const initContributor =
      options?.initialContributorUid &&
      members.some((m) => m.uid === options.initialContributorUid)
        ? options.initialContributorUid
        : currentUid;

    setDestination(initDest);
    setKind(initKind);
    setTransferMode(false);
    setTransferFrom(initDest === 'ahorro' ? COMMON_ACCOUNT_ID : 'ahorro');
    setContributorOrigin('member');
    setContributorUid(initContributor);
    setDate(initDate);
    setAmountInput('');
    setNote('');
    setUserEditedAmount(false);
    setErrorMsg(null);
    setSubmitting(false);
    inFlightRef.current = false;
    movementIdRef.current = generateAccountMovementId();
    lastSuggestionKeyRef.current = '';
  }, [open, options, editingMovement, currentUid, members]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  const targetMonthKey = useMemo(
    () => (isValidLocalDateISO(date) ? date.slice(0, 7) : currentMonthKey),
    [date, currentMonthKey]
  );

  const isOriginalMonthClosed = useMemo(
    () => Boolean(editingMovement && monthClosures.some((c) => c.monthKey === editingMovement.monthKey)),
    [editingMovement, monthClosures]
  );

  const isTargetMonthClosed = useMemo(
    () => monthClosures.some((c) => c.monthKey === targetMonthKey),
    [monthClosures, targetMonthKey]
  );

  const isAnyMonthClosed = isOriginalMonthClosed || isTargetMonthClosed;

  // Fetch budget / savings plan / older shared transactions on demand for targetMonthKey
  useEffect(() => {
    if (!open || !householdId) return;
    const seq = ++fetchSeqRef.current;

    const needsBudgetFetch =
      !(currentMonthBudget && currentMonthBudget.monthKey === targetMonthKey) &&
      !(budget && budget.monthKey === targetMonthKey);
    const hasPlanInMemory = savingsPlans.some((p) => p.monthKey === targetMonthKey);
    const minRecentMonth = shiftMonthKey(currentMonthKey, -11);
    const needsOlderTxFetch = targetMonthKey < minRecentMonth;

    if (!needsBudgetFetch && hasPlanInMemory && !needsOlderTxFetch) {
      setLoadedMonthKey(targetMonthKey);
      setFetchedBudget(null);
      setFetchedSavingsPlan(null);
      setFetchedSharedTxs(null);
      setLoadingForecast(false);
      return;
    }

    setLoadingForecast(true);
    void Promise.all([
      needsBudgetFetch
        ? repo
            .fetchMonthBudgets(householdId, targetMonthKey)
            .then(({ systemBudget, categoryBudgets }) =>
              mergeMonthlyAndCustomBudgetLimits(systemBudget, categoryBudgets, targetMonthKey)
            )
            .catch(() => null)
        : Promise.resolve(null),
      !hasPlanInMemory
        ? repo.fetchSavingsPlan(householdId, targetMonthKey).catch(() => null)
        : Promise.resolve(null),
      needsOlderTxFetch
        ? repo.fetchSharedTransactions(householdId).catch(() => null)
        : Promise.resolve(null),
    ]).then(([mb, sp, shared]) => {
      if (seq !== fetchSeqRef.current) return;
      setFetchedBudget(mb);
      setFetchedSavingsPlan(sp);
      setFetchedSharedTxs(shared);
      setLoadedMonthKey(targetMonthKey);
      setLoadingForecast(false);
    });
  }, [
    open,
    householdId,
    targetMonthKey,
    currentMonthKey,
    currentMonthBudget,
    budget,
    savingsPlans,
    repo,
  ]);

  const targetMonthBudget = useMemo<MonthlyBudget | null>(() => {
    if (currentMonthBudget && currentMonthBudget.monthKey === targetMonthKey) {
      return currentMonthBudget;
    }
    if (budget && budget.monthKey === targetMonthKey) {
      return budget;
    }
    if (loadedMonthKey === targetMonthKey) {
      return fetchedBudget;
    }
    return null;
  }, [currentMonthBudget, budget, targetMonthKey, loadedMonthKey, fetchedBudget]);

  const targetMonthTransactions = useMemo<Transaction[]>(() => {
    const map = new Map<string, Transaction>();
    for (const tx of recentTransactions) {
      if (tx.monthKey === targetMonthKey) map.set(tx.id, tx);
    }
    if (selectedMonthKey === targetMonthKey) {
      for (const tx of monthTransactions) {
        if (tx.monthKey === targetMonthKey) map.set(tx.id, tx);
      }
    }
    if (loadedMonthKey === targetMonthKey && fetchedSharedTxs) {
      for (const tx of fetchedSharedTxs) {
        if (tx.monthKey === targetMonthKey && !map.has(tx.id)) {
          map.set(tx.id, tx);
        }
      }
    }
    return Array.from(map.values());
  }, [
    recentTransactions,
    selectedMonthKey,
    monthTransactions,
    targetMonthKey,
    loadedMonthKey,
    fetchedSharedTxs,
  ]);

  const targetSavedSavingsPlan = useMemo<MonthlySavingsPlan | null>(() => {
    const inMem = savingsPlans.find((p) => p.monthKey === targetMonthKey);
    if (inMem) return inMem;
    if (loadedMonthKey === targetMonthKey) return fetchedSavingsPlan;
    return null;
  }, [savingsPlans, targetMonthKey, loadedMonthKey, fetchedSavingsPlan]);

  const commonAccountRadar = useMemo(
    () =>
      computeCommonAccountRadar(
        targetMonthKey,
        targetMonthTransactions,
        recurring,
        effectiveSplitPctA,
        {
          todayISO,
          manualBalance: null,
          budget: targetMonthBudget,
          plannedCommonCategoryIds: household?.commonAccountPlannedCategories ?? [],
          categoryRegistry,
          expenseSplitRules: household?.expenseSplitRules ?? null,
          settings: household?.settings ?? null,
          incomeConfig: household?.incomeConfig ?? null,
        }
      ),
    [
      targetMonthKey,
      targetMonthTransactions,
      recurring,
      effectiveSplitPctA,
      todayISO,
      targetMonthBudget,
      household?.commonAccountPlannedCategories,
      household?.expenseSplitRules,
      household?.settings,
      household?.incomeConfig,
      categoryRegistry,
    ]
  );

  const savingsEvaluation = useMemo(() => {
    const resolved = resolveEffectiveMonthSavingsPlan({
      monthKey: targetMonthKey,
      savedPlan: targetSavedSavingsPlan,
      habitualPlan: household?.habitualSavingsPlan,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
    return evaluateMonthlySavingsPlan({
      monthKey: targetMonthKey,
      plan: resolved.plan,
      planSource: resolved.source,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
  }, [
    targetMonthKey,
    targetSavedSavingsPlan,
    household?.habitualSavingsPlan,
    goals,
    goalMovements,
    todayISO,
  ]);

  const isSavingsAccountActive = Boolean(household?.savingsAccountOpeningBalance);

  const isWithdrawal = kind === 'retirada';
  const effectiveOrigin: AccountMovementOrigin = isWithdrawal ? 'member' : contributorOrigin;

  const accountMovementsForSuggestion = useMemo(
    () =>
      editingMovement
        ? accountMovements.filter((m) => m.id !== editingMovement.id)
        : accountMovements,
    [accountMovements, editingMovement]
  );

  const suggestion = useMemo(
    () =>
      computeContributionSuggestion({
        destination,
        contributorUid: effectiveOrigin === 'other' ? '' : contributorUid,
        contributorOrigin: effectiveOrigin,
        monthKey: targetMonthKey,
        commonAccountRadar,
        savingsEvaluation,
        effectiveSplitPctA,
        accountMovements: accountMovementsForSuggestion,
        goalMovements,
        isSavingsAccountActive,
        memberAUid: memberA?.uid || '',
        memberBUid: memberB?.uid || '',
        hasPartner,
      }),
    [
      destination,
      contributorUid,
      effectiveOrigin,
      targetMonthKey,
      commonAccountRadar,
      savingsEvaluation,
      effectiveSplitPctA,
      accountMovementsForSuggestion,
      goalMovements,
      isSavingsAccountActive,
      memberA?.uid,
      memberB?.uid,
      hasPartner,
    ]
  );

  // Auto-prefill amount when context tuple changes (only for new aportacion and never if user edited manually)
  useEffect(() => {
    if (
      !open ||
      isEditing ||
      transferMode ||
      kind !== 'aportacion' ||
      loadingForecast ||
      loadedMonthKey !== targetMonthKey
    ) {
      return;
    }
    const tupleKey = `${destination}|${effectiveOrigin}|${contributorUid}|${targetMonthKey}|${loadedMonthKey ?? ''}`;
    if (tupleKey === lastSuggestionKeyRef.current) return;
    lastSuggestionKeyRef.current = tupleKey;
    if (userEditedAmount) return;

    if (effectiveOrigin === 'other') {
      setAmountInput('');
      return;
    }

    if (suggestion.suggestedAmount !== null && suggestion.suggestedAmount > 0) {
      setAmountInput(formatDecimalInputES(suggestion.suggestedAmount));
    } else {
      setAmountInput('');
    }
  }, [
    open,
    isEditing,
    kind,
    loadingForecast,
    destination,
    effectiveOrigin,
    contributorUid,
    targetMonthKey,
    loadedMonthKey,
    userEditedAmount,
    suggestion.suggestedAmount,
  ]);

  if (!open) return null;

  const parsedAmount = (() => {
    const clean = amountInput.trim().replace(/\s+/g, '').replace(',', '.');
    if (!clean) return NaN;
    return Number(clean);
  })();
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? roundCents(parsedAmount) : null;

  const contributorMember =
    effectiveOrigin === 'member' ? members.find((m) => m.uid === contributorUid) : undefined;
  const contributorName =
    effectiveOrigin === 'other' ? 'Otros' : contributorMember?.displayName || 'Tú';
  const recordedByName =
    members.find((m) => m.uid === currentUid)?.displayName ||
    currentUserProfile?.displayName ||
    'Tú';
  const originalRecordedByName = editingMovement
    ? members.find((m) => m.uid === editingMovement.recordedByUid)?.displayName ||
      (editingMovement.recordedByUid === currentUid ? recordedByName : 'Otro miembro')
    : recordedByName;
  const isOtherOrigin = effectiveOrigin === 'other';
  const isRecordingForPartner = Boolean(
    effectiveOrigin === 'member' && currentUid && contributorUid && contributorUid !== currentUid
  );

  const destinationLabel =
    destination === COMMON_ACCOUNT_ID ? 'Cuenta común · Gastos' : 'Cuenta de ahorro';

  const openingImpact = editingMovement
    ? evaluateContributionEditOpeningImpact({
        original: editingMovement,
        next: {
          account: destination,
          date,
          amount: validAmount ?? editingMovement.amount,
        },
        commonOpeningBalance: household?.commonAccountOpeningBalance,
        savingsOpeningBalance: household?.savingsAccountOpeningBalance,
      })
    : null;

  const resetIdForEditedForm = () => {
    if (isEditing) return;
    movementIdRef.current = generateAccountMovementId();
  };

  const handleSelectDestination = (next: AccountMovementAccount) => {
    if (submitting) return;
    setDestination(next);
    lastSuggestionKeyRef.current = '';
    setErrorMsg(null);
    resetIdForEditedForm();
  };

  const handleSelectContributor = (uid: string) => {
    if (submitting) return;
    setContributorOrigin('member');
    setContributorUid(uid);
    lastSuggestionKeyRef.current = '';
    setErrorMsg(null);
    resetIdForEditedForm();
  };

  const handleSelectOther = () => {
    if (submitting || isWithdrawal) return;
    setContributorOrigin('other');
    if (!userEditedAmount && !isEditing) {
      setAmountInput('');
    }
    lastSuggestionKeyRef.current = '';
    setErrorMsg(null);
    resetIdForEditedForm();
  };

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    lastSuggestionKeyRef.current = '';
    setErrorMsg(null);
    resetIdForEditedForm();
  };

  const handleApplySuggestion = () => {
    if (
      effectiveOrigin === 'member' &&
      suggestion.suggestedAmount !== null &&
      suggestion.suggestedAmount > 0
    ) {
      setAmountInput(formatDecimalInputES(suggestion.suggestedAmount));
      if (!isEditing) {
        setUserEditedAmount(false);
      }
      setErrorMsg(null);
      resetIdForEditedForm();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;
    if (!householdId || !currentUserProfile) {
      setErrorMsg('No se ha encontrado un hogar activo.');
      return;
    }
    if (!isValidLocalDateISO(date)) {
      setErrorMsg('Selecciona una fecha válida.');
      return;
    }
    if (isOriginalMonthClosed && editingMovement) {
      setErrorMsg(
        `${formatMonthLabelES(editingMovement.monthKey)} está cerrado. No se puede modificar una aportación de un mes cerrado.`
      );
      return;
    }
    if (isTargetMonthClosed) {
      setErrorMsg(
        isEditing
          ? `${formatMonthLabelES(targetMonthKey)} está cerrado. No se puede mover una aportación a un mes cerrado.`
          : `${formatMonthLabelES(targetMonthKey)} está cerrado. Reabre el mes si necesitas registrar movimientos en esa fecha.`
      );
      return;
    }
    if (validAmount === null || validAmount <= 0) {
      setErrorMsg('Introduce un importe válido mayor que 0 €.');
      return;
    }
    const effectiveContributor =
      effectiveOrigin === 'other' ? '' : contributorUid || currentUserProfile.uid;
    if (effectiveOrigin === 'member' && !effectiveContributor) {
      setErrorMsg('Selecciona la persona que realiza el movimiento.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (editingMovement) {
        await repo.updateAccountMovement(
          householdId,
          editingMovement.id,
          {
            account: destination,
            amount: validAmount,
            date,
            contributorOrigin: effectiveOrigin,
            contributorUid: effectiveContributor,
            note: note.trim(),
          },
          currentUserProfile
        );
        showToast(
          effectiveOrigin === 'other'
            ? `Ingreso de otros actualizado (${formatEUR(validAmount)}) en ${destinationLabel}`
            : `Aportación actualizada (${formatEUR(validAmount)}) en ${destinationLabel}`
        );
        onClose();
      } else if (transferMode) {
        const transferTo: AccountMovementAccount =
          transferFrom === COMMON_ACCOUNT_ID ? 'ahorro' : COMMON_ACCOUNT_ID;
        await repo.transferBetweenAccounts(
          householdId,
          {
            fromAccount: transferFrom,
            toAccount: transferTo,
            amount: validAmount,
            date,
            note: note.trim(),
          },
          currentUserProfile
        );
        const dirLabel =
          transferFrom === COMMON_ACCOUNT_ID
            ? 'Cuenta común → Cuenta de ahorro'
            : 'Cuenta de ahorro → Cuenta común';
        showToast(`Traspaso de ${formatEUR(validAmount)} (${dirLabel}) registrado`);
        onClose();
      } else {
        await repo.addAccountMovement(
          householdId,
          {
            id: movementIdRef.current,
            account: destination,
            kind,
            amount: validAmount,
            date,
            contributorOrigin: effectiveOrigin,
            contributorUid: effectiveContributor,
            note: note.trim(),
          },
          currentUserProfile
        );
        showToast(
          kind === 'retirada'
            ? `Retirada de ${formatEUR(validAmount)} anotada en ${destinationLabel}`
            : effectiveOrigin === 'other'
              ? `Ingreso de otros de ${formatEUR(validAmount)} anotado en ${destinationLabel}`
              : `Aportación de ${formatEUR(validAmount)} anotada en ${destinationLabel}`
        );
        movementIdRef.current = generateAccountMovementId();
        onClose();
      }
    } catch (err) {
      setErrorMsg(
        toUserFriendlyErrorMessage(
          err,
          editingMovement
            ? 'No se pudieron guardar los cambios. Tu borrador sigue intacto para que puedas reintentar.'
            : 'No se pudo guardar el movimiento. Puedes reintentar sin duplicarlo.'
        )
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const selectableMembers = hasPartner && memberA && memberB
    ? [memberA, memberB]
    : memberA
      ? [memberA]
      : currentUserProfile
        ? [currentUserProfile]
        : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="contribution-modal-title"
      data-testid="record-contribution-modal"
    >
      <div className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-4 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isWithdrawal
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4]'
              }`}
            >
              {isEditing ? (
                <Pencil className="w-5 h-5" />
              ) : transferMode ? (
                <ArrowLeftRight className="w-5 h-5" />
              ) : isWithdrawal ? (
                <ArrowDownCircle className="w-5 h-5" />
              ) : (
                <ArrowUpCircle className="w-5 h-5" />
              )}
            </span>
            <div className="min-w-0">
              <h2 id="contribution-modal-title" className="font-display text-lg font-bold leading-tight">
                {isEditing
                  ? 'Editar aportación'
                  : transferMode
                    ? 'Traspasar entre cuentas'
                    : isWithdrawal
                      ? 'Registrar retirada · Ahorro'
                      : 'Registrar aportación'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isEditing
                  ? 'Corrige el registro conservando su autoría original.'
                  : transferMode
                    ? 'Mueve saldo entre Cuenta común y Cuenta de ahorro en un solo paso.'
                    : isWithdrawal
                      ? 'Anota dinero retirado de la Cuenta de ahorro.'
                      : 'Anota una transferencia ya realizada en tu banco.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toggle Aportación / Traspaso entre cuentas */}
        {!isEditing && !isWithdrawal && (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setTransferMode(false);
                setErrorMsg(null);
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                !transferMode
                  ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Aportación
            </button>
            <button
              type="button"
              onClick={() => {
                setTransferMode(true);
                setAmountInput('');
                setUserEditedAmount(true);
                setErrorMsg(null);
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                transferMode
                  ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Traspaso entre cuentas</span>
            </button>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {/* Transfer direction selector */}
          {transferMode && (
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Dirección del traspaso
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTransferFrom(COMMON_ACCOUNT_ID)}
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-bold transition-colors ${
                    transferFrom === COMMON_ACCOUNT_ID
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span>Cuenta común → Ahorro</span>
                  <PiggyBank className="w-4 h-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => setTransferFrom('ahorro')}
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-bold transition-colors ${
                    transferFrom === 'ahorro'
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span>Ahorro → Cuenta común</span>
                  <Landmark className="w-4 h-4 shrink-0" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Anota automáticamente la salida en la cuenta origen y la entrada en la cuenta destino sin alterar vuestras cuotas mensuales.
              </p>
            </div>
          )}

          {/* Destination selector */}
          {!isWithdrawal && !transferMode && (
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Cuenta destino
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="contribution-dest-cuenta-comun"
                  aria-pressed={destination === COMMON_ACCOUNT_ID}
                  onClick={() => handleSelectDestination(COMMON_ACCOUNT_ID)}
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-left flex items-center gap-2 transition-colors ${
                    destination === COMMON_ACCOUNT_ID
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Landmark className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-bold leading-tight truncate">Cuenta común</span>
                </button>
                <button
                  type="button"
                  data-testid="contribution-dest-ahorro"
                  aria-pressed={destination === 'ahorro'}
                  onClick={() => handleSelectDestination('ahorro')}
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-left flex items-center gap-2 transition-colors ${
                    destination === 'ahorro'
                      ? 'border-[#15803D] bg-[#15803D]/10 text-[#15803D] dark:text-[#4ADE80]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <PiggyBank className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-bold leading-tight truncate">Cuenta ahorro</span>
                </button>
              </div>
            </div>
          )}

          {/* Contributor */}
          {!transferMode && (
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              {isWithdrawal ? 'Quién retira' : 'Quién aporta'}
            </span>
            {selectableMembers.length > 0 && (!isWithdrawal || selectableMembers.length > 1) ? (
              <div className="space-y-1.5">
                <div
                  className={`grid gap-2 ${
                    !isWithdrawal && selectableMembers.length === 2
                      ? 'grid-cols-3'
                      : 'grid-cols-2'
                  }`}
                >
                  {selectableMembers.map((mb) => {
                    const selected = effectiveOrigin === 'member' && contributorUid === mb.uid;
                    const isSelf = mb.uid === currentUid;
                    return (
                      <button
                        key={mb.uid}
                        type="button"
                        data-testid={`contribution-person-${mb.uid}`}
                        aria-pressed={selected}
                        onClick={() => handleSelectContributor(mb.uid)}
                        className={`min-h-[44px] px-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors truncate ${
                          selected
                            ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {mb.displayName}
                        {isSelf ? ' (tú)' : ''}
                      </button>
                    );
                  })}
                  {!isWithdrawal && (
                    <button
                      type="button"
                      data-testid="contribution-person-other"
                      aria-pressed={isOtherOrigin}
                      onClick={handleSelectOther}
                      className={`min-h-[44px] px-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors truncate ${
                        isOtherOrigin
                          ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      Otros
                    </button>
                  )}
                </div>
                {isRecordingForPartner && (
                  <p
                    data-testid="contribution-recorded-by-notice"
                    className="text-[11px] text-[#0E5A64] dark:text-[#5EEAD4] flex items-center gap-1.5"
                  >
                    <UserCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Aporta <strong>{contributorName}</strong> · Registrado por{' '}
                      <strong>{recordedByName}</strong>.
                    </span>
                  </p>
                )}
                {isOtherOrigin && (
                  <p
                    data-testid="contribution-other-notice"
                    className="text-[11px] text-[#0E5A64] dark:text-[#5EEAD4] flex items-center gap-1.5"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Ingreso externo: suma al saldo sin cambiar vuestras cuotas mensuales.
                    </span>
                  </p>
                )}
              </div>
            ) : (
              <div className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                  {contributorName}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Tu cuenta</span>
              </div>
            )}
          </div>
          )}

          {/* Amount + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="contribution-amount"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Importe (€)
              </label>
              <input
                id="contribution-amount"
                data-testid="contribution-amount-input"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setUserEditedAmount(true);
                  setErrorMsg(null);
                  resetIdForEditedForm();
                }}
                placeholder="0,00"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-xl font-bold tabular-nums"
              />
              {!isWithdrawal &&
                !transferMode &&
                !isOtherOrigin &&
                userEditedAmount &&
                suggestion.suggestedAmount !== null &&
                suggestion.suggestedAmount > 0 && (
                  <button
                    type="button"
                    data-testid="contribution-use-suggested-btn"
                    onClick={handleApplySuggestion}
                    className="mt-1 text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline"
                  >
                    Usar sugerido ({formatEUR(suggestion.suggestedAmount)})
                  </button>
                )}
            </div>

            <div>
              <label
                htmlFor="contribution-date"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Fecha ({formatMonthLabelES(targetMonthKey)})
              </label>
              <input
                id="contribution-date"
                data-testid="contribution-date-input"
                type="date"
                required
                value={date}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold"
              />
            </div>
          </div>

          {/* Concise suggestion line */}
          {!isWithdrawal && !transferMode && (
            <p
              data-testid="contribution-suggestion-box"
              className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 rounded-xl px-3 py-2 flex items-start gap-2"
            >
              <Info className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
              <span>
                {loadingForecast
                  ? `Calculando previsión de ${formatMonthLabelES(targetMonthKey)}...`
                  : suggestion.explanation}
              </span>
            </p>
          )}

          {/* Optional note / concept */}
          <div>
            <label
              htmlFor="contribution-note"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              {isOtherOrigin ? 'Concepto (opcional)' : 'Nota (opcional)'}
            </label>
            <input
              id="contribution-note"
              data-testid="contribution-note-input"
              type="text"
              maxLength={MAX_LENGTHS.movementNote}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                resetIdForEditedForm();
              }}
              placeholder={
                transferMode
                  ? 'Ej. Ahorro mensual hacia Depósito Revolut'
                  : isWithdrawal
                    ? 'Ej. Reparación coche o gasto puntual'
                    : isOtherOrigin
                      ? 'Ej. Regalo familiar o devolución'
                      : 'Ej. Transferencia nómina'
              }
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          {/* Closed month block */}
          {isAnyMonthClosed && (
            <div
              role="alert"
              data-testid="contribution-closed-month-alert"
              className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/60 p-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2"
            >
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {isOriginalMonthClosed && editingMovement
                  ? `${formatMonthLabelES(editingMovement.monthKey)} está cerrado y no admite cambios.`
                  : `${formatMonthLabelES(targetMonthKey)} está cerrado. Elige otro mes o desbloquéalo en Mensual.`}
              </span>
            </div>
          )}

          {/* Opening balance boundary / account move warning before confirming */}
          {isEditing && openingImpact?.message && (
            <div
              role={openingImpact.severity === 'warning' ? 'alert' : 'status'}
              data-testid="contribution-opening-impact-warning"
              className={`rounded-xl p-3 text-xs flex items-start gap-2 border ${
                openingImpact.severity === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700/60 text-amber-950 dark:text-amber-200'
                  : 'bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/14 border-[#0E5A64]/25 text-[#0F1F24] dark:text-[#E2F1F3]'
              }`}
            >
              {openingImpact.severity === 'warning' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
              )}
              <span>{openingImpact.message}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="contribution-error-alert"
              className="rounded-xl bg-[#B42318]/10 border border-[#B42318]/30 text-[#B42318] dark:text-[#FCA5A5] p-3 text-xs font-medium flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              data-testid="contribution-submit-btn"
              disabled={submitting || isAnyMonthClosed || validAmount === null}
              className={`flex-1 sm:flex-none min-h-[46px] px-5 rounded-xl text-white text-sm font-bold disabled:opacity-50 transition-colors ${
                isWithdrawal
                  ? 'bg-amber-700 hover:bg-amber-800'
                  : 'bg-[#0E5A64] hover:bg-[#0A464E]'
              }`}
            >
              {submitting
                ? 'Guardando...'
                : isEditing
                  ? `Guardar cambios${validAmount !== null ? ` · ${formatEUR(validAmount)}` : ''}`
                  : transferMode
                    ? `Registrar traspaso${validAmount !== null ? ` · ${formatEUR(validAmount)}` : ''}`
                    : isWithdrawal
                      ? `Guardar retirada${validAmount !== null ? ` · ${formatEUR(validAmount)}` : ''}`
                      : `Guardar aportación${validAmount !== null ? ` · ${formatEUR(validAmount)}` : ''}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
