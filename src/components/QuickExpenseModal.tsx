import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  SlidersHorizontal,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { useNido } from '../context/NidoContext';
import { resolveSelectorCategories } from '../domain/categories';
import {
  computeSalarySplitInfo,
  formatSplitPair,
  resolveExpenseSplit,
} from '../domain/expenseSplitRules';
import {
  clampSplitPct,
  computeRecurringHistoricalAverage,
  formatDateES,
  formatEUR,
  getTodayLocalISO,
  inferSplitChoice,
  resolveSplitPctForChoice,
} from '../domain/finance';
import {
  collectHouseholdTags,
  composeNotesWithTags,
  extractTagsFromNotes,
  normalizeTagSlug,
  stripTagsFromNotes,
} from '../domain/tags';
import { annualBalanceSessionCache } from '../domain/annualBalance';
import { globalSearchSessionCache } from '../domain/globalSearch';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import {
  COMMON_ACCOUNT_ID,
  type ExpenseCategory,
  type ExpensePrefill,
  type SplitPresetChoice,
  type Transaction,
} from '../types/nido';
import { CategoryIcon } from './CategoryIcon';
import { CategoryVisibilityCustomizer } from './CategoryVisibilityCustomizer';

interface QuickExpenseModalProps {
  open: boolean;
  onClose: () => void;
  editingTx?: Transaction | null;
  prefill?: ExpensePrefill | null;
  onSaved?: (() => Promise<void> | void) | null;
}

const AVANZADO_SPLIT_OPTIONS: Array<{
  id: SplitPresetChoice;
  label: string;
  helper: string;
}> = [
  {
    id: 'segun_reparto',
    label: 'Según regla',
    helper: 'Aplica la regla configurada para esta categoría o el reparto general del hogar.',
  },
  {
    id: 'a_medias',
    label: 'A medias',
    helper: 'Se reparte al 50 % entre ambos miembros del hogar.',
  },
  {
    id: 'solo_yo',
    label: 'Solo yo',
    helper: 'Lo ve tu pareja y suma al total del hogar, pero el 100 % te corresponde a ti.',
  },
  {
    id: 'solo_pareja',
    label: 'Solo pareja',
    helper: 'Suma al total del hogar, pero el 100 % corresponde a tu pareja.',
  },
  {
    id: 'personalizado',
    label: 'Personalizado',
    helper: 'Define manualmente el porcentaje exacto para este gasto.',
  },
];

function getYesterdayLocalISO(): string {
  const now = new Date();
  now.setDate(now.getDate() - 1);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const QuickExpenseModal: React.FC<QuickExpenseModalProps> = ({
  open,
  onClose,
  editingTx = null,
  prefill = null,
  onSaved = null,
}) => {
  const {
    household,
    householdId,
    currentUserProfile,
    currentMember,
    memberA,
    memberB,
    effectiveSplitPctA,
    selectedMonthKey,
    monthClosures,
    recentTransactions,
    monthTransactions,
    categoryRegistry,
    memberCategoryPreferences,
    uiMode,
    repo,
    showToast,
  } = useNido();

  const viewerIsMemberA = currentMember
    ? currentMember.role !== 'member_b'
    : !memberB || currentUserProfile?.uid !== memberB.uid;

  const [showMoreCats, setShowMoreCats] = useState(false);
  const [showCustomizeCategories, setShowCustomizeCategories] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showCustomDatePicker, setShowCustomDatePicker] = useState(false);
  const [splitTouched, setSplitTouched] = useState(false);
  const [amount, setAmount] = useState('');
  const [concept, setConcept] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('supermercado');
  const [paidBy, setPaidBy] = useState<string>(COMMON_ACCOUNT_ID);
  const [date, setDate] = useState(getTodayLocalISO());
  const [splitChoice, setSplitChoice] = useState<SplitPresetChoice>('segun_reparto');
  const [splitPctInput, setSplitPctInput] = useState(() => String(effectiveSplitPctA));
  const [isPrivate, setIsPrivate] = useState(false);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const todayISO = getTodayLocalISO();
  const yesterdayISO = getYesterdayLocalISO();

  const availableHouseholdTags = useMemo(
    () => collectHouseholdTags(recentTransactions).slice(0, 8),
    [recentTransactions]
  );

  const createdByPartner = Boolean(
    editingTx?.id &&
      editingTx.createdBy &&
      currentUserProfile?.uid &&
      editingTx.createdBy !== currentUserProfile.uid
  );

  const selectorCats = useMemo(
    () => resolveSelectorCategories(categoryRegistry, memberCategoryPreferences, category),
    [categoryRegistry, memberCategoryPreferences, category]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setShowMoreCats(false);
    setShowCustomizeCategories(false);
    const today = getTodayLocalISO();
    const yesterday = getYesterdayLocalISO();

    if (editingTx) {
      setSplitTouched(true);
      const editCategory = editingTx.category === 'liquidacion' ? 'otros' : editingTx.category;
      const editCatSplit = resolveExpenseSplit({
        categoryId: editCategory,
        expenseSplitRules: household?.expenseSplitRules,
        settings: household?.settings,
        incomeConfig: household?.incomeConfig,
        fallbackHouseholdSplitPctA: effectiveSplitPctA,
      });
      const clampedSplit = clampSplitPct(editingTx.splitPctA, effectiveSplitPctA);
      const inferredChoice = inferSplitChoice(clampedSplit, viewerIsMemberA, editCatSplit.splitPctA);
      setAmount(String(editingTx.amount).replace('.', ','));
      setConcept(editingTx.concept);
      setCategory(editCategory);
      setPaidBy(editingTx.paidBy === 'comun' ? COMMON_ACCOUNT_ID : editingTx.paidBy);
      setDate(editingTx.date);
      setShowCustomDatePicker(editingTx.date !== today && editingTx.date !== yesterday);
      setSplitPctInput(String(clampedSplit));
      setSplitChoice(inferredChoice);
      setIsPrivate(Boolean(editingTx.isPrivate));
      setNotes(stripTagsFromNotes(editingTx.notes));
      setTags(extractTagsFromNotes(editingTx.notes));
      setTagInput('');
      setShowMoreOptions(
        Boolean(editingTx.isPrivate || editingTx.notes?.trim() || inferredChoice !== 'segun_reparto')
      );
    } else {
      const validPrefillDate =
        prefill?.date && /^\d{4}-\d{2}-\d{2}$/.test(prefill.date) ? prefill.date : null;
      const defaultDate =
        validPrefillDate ??
        (today.startsWith(selectedMonthKey) ? today : `${selectedMonthKey}-01`);
      const initialCategory = prefill?.category ?? 'supermercado';
      const initialCatSplit = resolveExpenseSplit({
        categoryId: initialCategory,
        expenseSplitRules: household?.expenseSplitRules,
        settings: household?.settings,
        incomeConfig: household?.incomeConfig,
        fallbackHouseholdSplitPctA: effectiveSplitPctA,
      });
      const hasExplicitPrefillSplit = prefill?.splitPctA !== undefined;
      const defaultSplit = hasExplicitPrefillSplit
        ? clampSplitPct(prefill.splitPctA, initialCatSplit.splitPctA)
        : initialCatSplit.splitPctA;
      setSplitTouched(hasExplicitPrefillSplit);
      setAmount(prefill?.amount ? prefill.amount.trim().replace('.', ',') : '');
      setConcept(prefill?.concept ?? '');
      setCategory(initialCategory);
      setPaidBy(
        prefill?.paidBy
          ? prefill.paidBy === 'comun'
            ? COMMON_ACCOUNT_ID
            : prefill.paidBy
          : COMMON_ACCOUNT_ID
      );
      setDate(defaultDate);
      setShowCustomDatePicker(defaultDate !== today && defaultDate !== yesterday);
      setSplitChoice(
        hasExplicitPrefillSplit
          ? inferSplitChoice(defaultSplit, viewerIsMemberA, initialCatSplit.splitPctA)
          : 'segun_reparto'
      );
      setSplitPctInput(String(defaultSplit));
      setIsPrivate(false);
      setNotes(stripTagsFromNotes(prefill?.notes ?? ''));
      setTags(extractTagsFromNotes(prefill?.notes ?? ''));
      setTagInput('');
      setShowMoreOptions(Boolean(prefill?.notes?.trim() || hasExplicitPrefillSplit));
    }
  }, [
    open,
    editingTx,
    prefill,
    selectedMonthKey,
    effectiveSplitPctA,
    household?.expenseSplitRules,
    household?.settings,
    household?.incomeConfig,
    viewerIsMemberA,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const targetDate = date || todayISO;
  const targetMonthKey = targetDate.slice(0, 7);
  const isTargetClosed = monthClosures.some((c) => c.monthKey === targetMonthKey);
  const isOriginClosed = Boolean(
    editingTx && monthClosures.some((c) => c.monthKey === editingTx.monthKey)
  );
  const isClosed = isTargetClosed || isOriginClosed;

  const numericAmount = Number(amount.replace(',', '.'));
  const hasValidAmount = Number.isFinite(numericAmount) && numericAmount > 0;
  const linkedRecurringId = editingTx?.recurringId ?? prefill?.recurringId ?? null;
  const recurringHistAvg = linkedRecurringId
    ? computeRecurringHistoricalAverage(
        [...recentTransactions, ...monthTransactions],
        linkedRecurringId,
        3
      )
    : null;

  const salaryInfo = computeSalarySplitInfo(household?.settings, household?.incomeConfig);
  const categoryDefaultSplit = resolveExpenseSplit({
    categoryId: category,
    expenseSplitRules: household?.expenseSplitRules,
    settings: household?.settings,
    incomeConfig: household?.incomeConfig,
    fallbackHouseholdSplitPctA: effectiveSplitPctA,
  });

  const handleCategoryChange = (nextCat: ExpenseCategory) => {
    setCategory(nextCat);
    setError(null);
    if (!editingTx && !splitTouched && prefill?.splitPctA === undefined) {
      const nextResolved = resolveExpenseSplit({
        categoryId: nextCat,
        expenseSplitRules: household?.expenseSplitRules,
        settings: household?.settings,
        incomeConfig: household?.incomeConfig,
        fallbackHouseholdSplitPctA: effectiveSplitPctA,
      });
      setSplitChoice('segun_reparto');
      setSplitPctInput(String(nextResolved.splitPctA));
    }
  };

  const handleSelectSplitChoice = (choice: SplitPresetChoice) => {
    setSplitTouched(true);
    setSplitChoice(choice);
    if (choice !== 'personalizado') {
      const resolved = resolveSplitPctForChoice(
        choice,
        viewerIsMemberA,
        categoryDefaultSplit.splitPctA
      );
      setSplitPctInput(String(resolved));
    }
  };

  const handleTogglePrivate = (nextPrivate: boolean) => {
    if (nextPrivate && createdByPartner) return;
    setIsPrivate(nextPrivate);
    if (nextPrivate && currentUserProfile) {
      setPaidBy(currentUserProfile.uid);
    }
  };

  const saveTransaction = async () => {
    if (!householdId || !currentUserProfile || savingRef.current) return;
    if (!hasValidAmount) {
      setError('Introduce un importe mayor que 0.');
      return;
    }
    const cleanConcept = concept.trim() || categoryRegistry.getLabel(category);
    if (isClosed) {
      setError(
        `El mes ${isOriginClosed ? editingTx?.monthKey : targetMonthKey} está cerrado y no admite cambios.`
      );
      return;
    }

    let safeSplitPctA = clampSplitPct(categoryDefaultSplit.splitPctA, 50);
    if (isPrivate) {
      safeSplitPctA = viewerIsMemberA ? 100 : 0;
    } else if (splitChoice === 'personalizado') {
      const rawSplit = splitPctInput.trim().replace(',', '.');
      if (rawSplit === '') {
        setError('Introduce un porcentaje entre 0 % y 100 %.');
        return;
      }
      const numSplit = Number(rawSplit);
      if (!Number.isFinite(numSplit) || numSplit < 0 || numSplit > 100) {
        setError('El reparto debe estar entre 0 % y 100 %.');
        return;
      }
      safeSplitPctA = clampSplitPct(numSplit, categoryDefaultSplit.splitPctA);
    } else {
      safeSplitPctA = resolveSplitPctForChoice(
        splitChoice,
        viewerIsMemberA,
        categoryDefaultSplit.splitPctA,
        splitPctInput
      );
    }

    const safePaidBy = isPrivate ? (editingTx?.createdBy || currentUserProfile.uid) : paidBy;

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await repo.upsertTransaction(
        householdId,
        {
          id: editingTx?.id,
          monthKey: targetMonthKey,
          concept: cleanConcept,
          category,
          amount: Math.round(numericAmount * 100) / 100,
          date: targetDate,
          paidBy: safePaidBy,
          recurringId: editingTx?.recurringId ?? prefill?.recurringId ?? null,
          splitPctA: safeSplitPctA,
          isSettlement: false,
          settlementTo: '',
          isPrivate,
          createdBy: editingTx?.createdBy || currentUserProfile.uid,
          notes: composeNotesWithTags(notes, tags),
        },
        currentUserProfile
      );
      globalSearchSessionCache.invalidateHousehold(householdId);
      annualBalanceSessionCache.invalidateHousehold(householdId);
      if (onSaved) {
        try {
          await onSaved();
        } catch {
          showToast('Gasto guardado, pero no se pudieron limpiar los artículos marcados.');
          onClose();
          return;
        }
      }
      showToast(editingTx ? 'Gasto actualizado' : 'Gasto guardado');
      onClose();
    } catch (err) {
      setError(toUserFriendlyErrorMessage(err, 'No se pudo guardar el gasto. Inténtalo de nuevo.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveTransaction();
  };

  const fullNameA = memberA?.displayName?.trim() || 'Persona A';
  const fullNameB = memberB?.displayName?.trim() || 'Pareja';
  const shortNameA = fullNameA.split(' ')[0];
  const shortNameB = fullNameB.split(' ')[0];

  const previewSplitPctA = resolveSplitPctForChoice(
    splitChoice,
    viewerIsMemberA,
    categoryDefaultSplit.splitPctA,
    splitPctInput
  );
  const previewSplitPctB = Math.round((100 - previewSplitPctA) * 10) / 10;
  const activeSplitOption = AVANZADO_SPLIT_OPTIONS.find((o) => o.id === splitChoice);
  const splitOptionsToShow =
    uiMode === 'sencillo'
      ? AVANZADO_SPLIT_OPTIONS.filter((o) => o.id === 'segun_reparto' || o.id === 'a_medias' || o.id === 'solo_yo')
      : AVANZADO_SPLIT_OPTIONS;

  const isTodaySelected = targetDate === todayISO && !showCustomDatePicker;
  const isYesterdaySelected = targetDate === yesterdayISO && !showCustomDatePicker;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-expense-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 id="quick-expense-title" className="font-display text-lg font-bold">
            {editingTx ? 'Editar gasto' : 'Añadir gasto'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#DC4C3E]/10 border border-[#DC4C3E]/30 px-3.5 py-2.5 text-xs font-medium text-[#B42318] dark:text-[#FCA5A5] flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Amount + 1-tap Date chips */}
          <div className="space-y-2.5">
            <div className="relative">
              <label htmlFor="qe-amount" className="sr-only">
                Importe en euros
              </label>
              <input
                id="qe-amount"
                type="text"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => {
                  setError(null);
                  setAmount(e.target.value);
                }}
                placeholder="0,00"
                className="w-full min-h-[58px] pl-4 pr-12 rounded-2xl border-2 border-slate-200 dark:border-slate-700 focus:border-[#0E5A64] dark:focus:border-[#5EEAD4] bg-[#F6F8F8] dark:bg-slate-900 font-mono-num text-3xl font-bold text-[#0F1F24] dark:text-[#F0F5F6] outline-none transition-colors"
              />
              <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 font-mono-num text-xl font-bold text-slate-400">
                €
              </span>
            </div>

            {recurringHistAvg && (
              <div className="rounded-xl bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/15 border border-[#0E5A64]/20 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-700 dark:text-slate-200">
                  Media últimos {recurringHistAvg.sampleCount} meses:{' '}
                  <strong className="font-mono-num text-[#0E5A64] dark:text-[#5EEAD4]">
                    {formatEUR(recurringHistAvg.average)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAmount(String(recurringHistAvg.average).replace('.', ','));
                    setError(null);
                  }}
                  className="text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4] underline underline-offset-2 shrink-0"
                >
                  Usar
                </button>
              </div>
            )}

            {/* Quick Date row */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDate(todayISO);
                  setShowCustomDatePicker(false);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                  isTodaySelected
                    ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => {
                  setDate(yesterdayISO);
                  setShowCustomDatePicker(false);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                  isYesterdaySelected
                    ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Ayer
              </button>
              <button
                type="button"
                onClick={() => setShowCustomDatePicker((v) => !v)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                  showCustomDatePicker || (!isTodaySelected && !isYesterdaySelected)
                    ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>
                  {!isTodaySelected && !isYesterdaySelected ? formatDateES(targetDate) : 'Otra fecha'}
                </span>
              </button>
              {showCustomDatePicker && (
                <input
                  id="qe-date"
                  type="date"
                  aria-label="Fecha del gasto"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                />
              )}
            </div>
          </div>

          {/* Category grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Categoría
              </span>
              <button
                type="button"
                onClick={() => setShowCustomizeCategories(true)}
                className="text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline inline-flex items-center gap-1"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Personalizar</span>
              </button>
            </div>

            {selectorCats.selectedOutsideVisible && (
              <button
                type="button"
                onClick={() => handleCategoryChange(selectorCats.selectedOutsideVisible!.id)}
                className="w-full min-h-[40px] px-3 rounded-xl border border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] text-xs font-semibold flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: selectorCats.selectedOutsideVisible.color }}
                  />
                  <CategoryIcon icon={selectorCats.selectedOutsideVisible.icon} className="w-4 h-4 shrink-0" />
                  <span className="truncate">{selectorCats.selectedOutsideVisible.label}</span>
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wide shrink-0">Activa</span>
              </button>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {selectorCats.visibleCategories.map((item) => {
                const active = category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleCategoryChange(item.id)}
                    className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left flex items-center gap-2 transition-colors ${
                      active
                        ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] font-bold'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <CategoryIcon icon={item.icon} className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-xs leading-tight truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {selectorCats.hiddenCategories.length > 0 && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setShowMoreCats((v) => !v)}
                  className="text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1"
                >
                  <span>
                    {showMoreCats
                      ? 'Ver menos categorías'
                      : `Más categorías (${selectorCats.hiddenCategories.length})`}
                  </span>
                  {showMoreCats ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showMoreCats && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                    {selectorCats.hiddenCategories.map((item) => {
                      const active = category === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleCategoryChange(item.id)}
                          className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-left flex items-center gap-1.5 transition-colors ${
                            active
                              ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] font-bold'
                              : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 font-medium'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <CategoryIcon icon={item.icon} className="w-3.5 h-3.5 shrink-0" />
                          <span className="text-xs truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Payer (hidden if private) */}
          {!isPrivate && (
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Quién pagó
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setPaidBy(COMMON_ACCOUNT_ID)}
                  className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    paidBy === COMMON_ACCOUNT_ID
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Común</span>
                </button>
                {memberA && (
                  <button
                    type="button"
                    onClick={() => setPaidBy(memberA.uid)}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold truncate transition-colors ${
                      paidBy === memberA.uid
                        ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {shortNameA}
                  </button>
                )}
                {memberB && (
                  <button
                    type="button"
                    onClick={() => setPaidBy(memberB.uid)}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold truncate transition-colors ${
                      paidBy === memberB.uid
                        ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {shortNameB}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Optional concept */}
          <div>
            <label htmlFor="qe-concept" className="sr-only">
              Concepto (opcional)
            </label>
            <input
              id="qe-concept"
              type="text"
              maxLength={120}
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              placeholder={`Concepto opcional (por defecto: ${categoryRegistry.getLabel(category)})`}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          {/* Collapsible More Options (Private, Split Override, Notes) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F6F8F8]/70 dark:bg-slate-900/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              aria-expanded={showMoreOptions}
              className="w-full min-h-[44px] px-3.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <span className="flex items-center gap-2">
                <span>Más opciones</span>
                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  {isPrivate
                    ? '· Privado'
                    : `· Reparto ${formatSplitPair(previewSplitPctA)}`}
                </span>
              </span>
              {showMoreOptions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showMoreOptions && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                {/* Private toggle */}
                <label
                  className={`flex items-start gap-2.5 text-xs ${
                    createdByPartner ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isPrivate}
                    disabled={createdByPartner}
                    onChange={(e) => handleTogglePrivate(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0E5A64] rounded"
                  />
                  <span>
                    <span className="font-semibold inline-flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                      Gasto privado (no lo ve mi pareja)
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {createdByPartner
                        ? 'Solo la persona que creó el gasto puede marcarlo como privado.'
                        : 'No cuenta en el reparto ni en el presupuesto del hogar.'}
                    </span>
                  </span>
                </label>

                {/* Split preset selector */}
                {!isPrivate && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        Reparto de este gasto
                      </span>
                      <span className="font-mono-num text-[11px] font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
                        {shortNameA} {previewSplitPctA}% · {shortNameB} {previewSplitPctB}%
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {splitOptionsToShow.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectSplitChoice(opt.id)}
                          className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                            splitChoice === opt.id
                              ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {activeSplitOption && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {activeSplitOption.helper}
                      </p>
                    )}
                    {splitChoice === 'segun_reparto' &&
                      categoryDefaultSplit.missingSalaryData &&
                      !salaryInfo.hasValidSalaries && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300">
                          Sin ingresos guardados se aplica 50/50 de forma orientativa.
                        </p>
                      )}
                    {splitChoice === 'personalizado' && (
                      <div className="flex items-center gap-2 pt-1">
                        <label
                          htmlFor="qe-split-pct"
                          className="text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          % {shortNameA}:
                        </label>
                        <input
                          id="qe-split-pct"
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={splitPctInput}
                          onChange={(e) => {
                            setSplitTouched(true);
                            setSplitPctInput(e.target.value);
                          }}
                          className="w-20 min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-sm font-bold"
                        />
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          ({shortNameB}: {previewSplitPctB}%)
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Project / trip #tags */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="qe-tag-input"
                    className="flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    <Tag className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                    <span>Etiquetas de proyecto (ej. #viaje, #reforma)</span>
                  </label>
                  {tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                          className="min-h-[30px] px-2.5 rounded-lg bg-[#0E5A64] text-white text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <span>#{tag}</span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      id="qe-tag-input"
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          const slug = normalizeTagSlug(tagInput);
                          if (slug) {
                            setTags((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
                            setTagInput('');
                          }
                        }
                      }}
                      placeholder="#escapada-paris"
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const slug = normalizeTagSlug(tagInput);
                        if (slug) {
                          setTags((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
                          setTagInput('');
                        }
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Añadir</span>
                    </button>
                  </div>
                  {availableHouseholdTags.some((t) => !tags.includes(t)) && (
                    <div className="flex flex-wrap gap-1">
                      {availableHouseholdTags
                        .filter((t) => !tags.includes(t))
                        .slice(0, 6)
                        .map((suggestedTag) => (
                          <button
                            key={suggestedTag}
                            type="button"
                            onClick={() =>
                              setTags((prev) =>
                                prev.includes(suggestedTag) ? prev : [...prev, suggestedTag]
                              )
                            }
                            className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-[#0E5A64]/10 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4]"
                          >
                            + #{suggestedTag}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Notes */}
                <div>
                  <label
                    htmlFor="qe-notes"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Notas (opcional)
                  </label>
                  <input
                    id="qe-notes"
                    type="text"
                    maxLength={500}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Detalle breve o referencia"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Sticky Submit Button */}
          <div className="pt-1 pb-[env(safe-area-inset-bottom,0px)]">
            <button
              type="submit"
              disabled={saving || isClosed}
              className="w-full min-h-[50px] rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-60 text-white text-sm font-bold transition-colors"
            >
              {saving
                ? 'Guardando...'
                : editingTx
                  ? `Guardar cambios${hasValidAmount ? ` · ${formatEUR(numericAmount)}` : ''}`
                  : `Guardar gasto${hasValidAmount ? ` · ${formatEUR(numericAmount)}` : ''}`}
            </button>
          </div>
        </form>
      </div>

      <CategoryVisibilityCustomizer
        open={showCustomizeCategories}
        onClose={() => setShowCustomizeCategories(false)}
      />
    </div>
  );
};
