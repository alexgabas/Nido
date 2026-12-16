import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  MessageSquareText,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  ASK_NIDO_EXAMPLE_QUESTIONS,
  buildGeminiExportPrompt,
  DEFAULT_GEMINI_EXPORT_OPTIONS,
  DEFAULT_GEMINI_FORMAT,
  executeAskNidoQuery,
  extractPeriodFromQuestion,
  GEMINI_WEB_URL,
  getAskNidoSelectableCategories,
  type AskNidoAction,
  type AskNidoPersonTarget,
  type AskNidoQueryOverride,
  type AskNidoResponse,
  type GeminiExportOptions,
  type GeminiPromptFormat,
} from '../../domain/askNido';
import { mergeMonthlyAndCustomBudgetLimits, type CategoryRegistry } from '../../domain/categories';
import { formatMonthLabelES, shiftMonthKey } from '../../domain/finance';
import { toUserFriendlyErrorMessage } from '../../services/firebase';
import type { HouseholdRepository } from '../../repositories/HouseholdRepository';
import type {
  CommonAccountManualBalance,
  GoalMovement,
  HabitualSavingsPlan,
  HouseholdExpenseSplitRules,
  HouseholdIncomeConfig,
  HouseholdSettings,
  MonthlyBudget,
  MonthlySavingsPlan,
  RecurringExpense,
  SavingsGoal,
  Transaction,
  UiMode,
} from '../../types/nido';

export interface AskNidoEntryCardProps {
  onOpen: () => void;
  origin?: 'inicio' | 'mensual';
  compact?: boolean;
}

/**
 * Tarjeta compacta de acceso a «Pregúntale a Nido».
 * No lanza consultas, no lee histórico ni abre listeners al renderizarse.
 */
export const AskNidoEntryCard: React.FC<AskNidoEntryCardProps> = ({
  onOpen,
  origin = 'inicio',
  compact = true,
}) => {
  return (
    <section
      aria-label="Pregúntale a Nido"
      data-testid={origin === 'inicio' ? 'ask-nido-inicio-card' : 'ask-nido-card'}
      className={`rounded-2xl bg-white dark:bg-[#132025] border border-[#0E5A64]/25 dark:border-[#2AA1AE]/30 flex items-center justify-between gap-3 ${
        compact ? 'px-3.5 py-2.5 sm:px-4 sm:py-3' : 'p-4 sm:p-5'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-9 h-9 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:bg-[#5EEAD4]/15 dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
          <MessageSquareText className="w-4.5 h-4.5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6] leading-tight truncate">
              Pregúntale a Nido
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
            Consulta gastos, presupuestos y ahorro
          </p>
        </div>
      </div>

      <button
        type="button"
        data-testid={origin === 'inicio' ? 'ask-nido-inicio-open-btn' : 'ask-nido-toggle-btn'}
        onClick={onOpen}
        className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] active:scale-[0.99] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-all"
      >
        <span>Preguntar</span>
        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </section>
  );
};

export interface AskNidoAssistantProps {
  householdId: string | null;
  viewerUid: string | null;
  repo: HouseholdRepository;
  uiMode: UiMode;
  origin: 'inicio' | 'mensual';
  /** Mes por defecto al abrir: mes actual desde Inicio, mes seleccionado desde Mensual. */
  defaultMonthKey: string;
  todayISO: string;
  viewerIsMemberA: boolean;
  memberAUid: string;
  memberBUid: string;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  effectiveSplitPctA: number;
  monthTransactions: readonly Transaction[];
  recentTransactions: readonly Transaction[];
  cachedSharedTransactions: readonly Transaction[] | null;
  closedMonthKeys: ReadonlySet<string>;
  recurring: readonly RecurringExpense[];
  defaultMonthBudget: MonthlyBudget | null;
  plannedCommonCategoryIds: readonly string[];
  manualBalance: CommonAccountManualBalance | null;
  categoryRegistry: CategoryRegistry;
  expenseSplitRules: HouseholdExpenseSplitRules | null;
  settings: HouseholdSettings | null;
  incomeConfig: HouseholdIncomeConfig | null;
  habitualSavingsPlan: HabitualSavingsPlan | null;
  initialGoals?: readonly SavingsGoal[] | null;
  initialGoalMovements?: readonly GoalMovement[] | null;
  onAction: (action: AskNidoAction) => void;
}

export interface AskNidoModalProps extends AskNidoAssistantProps {
  open: boolean;
  onClose: () => void;
}

function badgeTone(kind: 'registrado' | 'previsto' | 'aportado' | 'pendiente' | 'info'): string {
  switch (kind) {
    case 'registrado':
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800/80 dark:text-slate-100 dark:border-slate-700';
    case 'previsto':
      return 'bg-[#0E5A64]/10 text-[#0E5A64] border-[#0E5A64]/25 dark:bg-[#2AA1AE]/20 dark:text-[#5EEAD4] dark:border-[#2AA1AE]/30';
    case 'aportado':
      return 'bg-emerald-100/80 text-emerald-900 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800/70';
    case 'pendiente':
      return 'bg-amber-100/80 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800/70';
    case 'info':
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-900/70 dark:text-slate-200 dark:border-slate-700';
  }
}

export const AskNidoModal: React.FC<AskNidoModalProps> = ({
  open,
  onClose,
  householdId,
  viewerUid,
  repo,
  uiMode,
  origin,
  defaultMonthKey,
  todayISO,
  viewerIsMemberA,
  memberAUid,
  memberBUid,
  shortNameA,
  shortNameB,
  hasPartner,
  effectiveSplitPctA,
  monthTransactions,
  recentTransactions,
  cachedSharedTransactions,
  closedMonthKeys,
  recurring,
  defaultMonthBudget,
  plannedCommonCategoryIds,
  manualBalance,
  categoryRegistry,
  expenseSplitRules,
  settings,
  incomeConfig,
  habitualSavingsPlan,
  initialGoals,
  initialGoalMovements,
  onAction,
}) => {
  const currentMonthKey = todayISO.slice(0, 7);
  const previousMonthKey = shiftMonthKey(currentMonthKey, -1);
  const minRecentMonthKey = shiftMonthKey(currentMonthKey, -11);

  // Periodo activo SOLO dentro del asistente (no muta el mes de la pantalla de origen)
  const [activeMonthKey, setActiveMonthKey] = useState<string>(defaultMonthKey);
  const [customMonthPickerOpen, setCustomMonthPickerOpen] = useState(false);

  // Estado efímero en memoria: NUNCA se guarda en Firestore, localStorage, backups ni logs
  const [question, setQuestion] = useState('');
  const [response, setResponse] = useState<AskNidoResponse | null>(null);
  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Selectores compactos para preguntas rápidas agrupadas
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('supermercado');
  const [selectedPersonTarget, setSelectedPersonTarget] = useState<AskNidoPersonTarget>('self');
  const [personCategoryFilter, setPersonCategoryFilter] = useState<string>('todas');
  const [quickFiltersExpandedInSimple, setQuickFiltersExpandedInSimple] = useState(false);

  // Caché de sesión en memoria para lecturas bajo demanda (solo mientras se usa)
  const [goalsCache, setGoalsCache] = useState<SavingsGoal[] | null>(null);
  const [goalMovementsCache, setGoalMovementsCache] = useState<GoalMovement[] | null>(null);
  const [savingsPlansByMonth, setSavingsPlansByMonth] = useState<
    Record<string, MonthlySavingsPlan | null>
  >({});
  const [otherBudgetsByMonth, setOtherBudgetsByMonth] = useState<
    Record<string, MonthlyBudget | null>
  >({});
  const [fetchedSharedTxs, setFetchedSharedTxs] = useState<Transaction[] | null>(null);
  const loadSeqRef = useRef(0);

  // Análisis externo voluntario: «Consultar en Gemini» (sin API, sin envío automático)
  const [geminiOpen, setGeminiOpen] = useState(false);
  const [geminiFormat, setGeminiFormat] = useState<GeminiPromptFormat>(DEFAULT_GEMINI_FORMAT);
  const [geminiOptions, setGeminiOptions] = useState<GeminiExportOptions>(
    DEFAULT_GEMINI_EXPORT_OPTIONS
  );
  const [geminiDraftText, setGeminiDraftText] = useState('');
  const [geminiLoadingContext, setGeminiLoadingContext] = useState(false);
  const [geminiCopied, setGeminiCopied] = useState(false);

  // Sincronizar periodo inicial cada vez que se abre el asistente
  useEffect(() => {
    if (!open) return;
    setActiveMonthKey(defaultMonthKey);
    setCustomMonthPickerOpen(
      defaultMonthKey !== currentMonthKey && defaultMonthKey !== previousMonthKey
    );
  }, [open, defaultMonthKey, currentMonthKey, previousMonthKey]);

  // Cierre con Escape y bloqueo de scroll del body cuando el modal está abierto
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Aislamiento estricto al cambiar de hogar o usuario (limpia memoria y conversación efímera)
  useEffect(() => {
    loadSeqRef.current += 1;
    setQuestion('');
    setResponse(null);
    setQueryError(null);
    setGoalsCache(null);
    setGoalMovementsCache(null);
    setSavingsPlansByMonth({});
    setOtherBudgetsByMonth({});
    setFetchedSharedTxs(null);
    setGeminiOpen(false);
    setGeminiFormat(DEFAULT_GEMINI_FORMAT);
    setGeminiOptions(DEFAULT_GEMINI_EXPORT_OPTIONS);
    setGeminiDraftText('');
    setGeminiCopied(false);
  }, [householdId, viewerUid]);

  // Si no hay pareja, evitar quedar seleccionado en 'partner'
  useEffect(() => {
    if (!hasPartner && selectedPersonTarget === 'partner') {
      setSelectedPersonTarget('self');
    }
  }, [hasPartner, selectedPersonTarget]);

  // Lista de categorías seleccionables (activas + personalizadas + archivadas con movimientos)
  const selectableCategories = useMemo(() => {
    const pool: Transaction[] = [
      ...(fetchedSharedTxs ?? cachedSharedTransactions ?? []),
      ...recentTransactions,
      ...monthTransactions,
    ];
    return getAskNidoSelectableCategories(categoryRegistry, pool);
  }, [categoryRegistry, fetchedSharedTxs, cachedSharedTransactions, recentTransactions, monthTransactions]);

  useEffect(() => {
    if (selectableCategories.length === 0) return;
    if (!selectableCategories.some((c) => c.id === selectedCategoryId)) {
      setSelectedCategoryId(selectableCategories[0].id);
    }
  }, [selectableCategories, selectedCategoryId]);

  if (!open) return null;

  const viewerName = viewerIsMemberA ? shortNameA : shortNameB;
  const partnerName = viewerIsMemberA ? shortNameB : shortNameA;
  const selectedCategoryObj =
    selectableCategories.find((c) => c.id === selectedCategoryId) ?? selectableCategories[0];
  const selectedCategoryLabel = selectedCategoryObj?.label ?? 'Supermercado';
  const personCatLabel =
    personCategoryFilter !== 'todas'
      ? selectableCategories.find((c) => c.id === personCategoryFilter)?.label ??
        categoryRegistry.getLabel(personCategoryFilter)
      : null;

  const personTargetShortLabel =
    selectedPersonTarget === 'self'
      ? `yo (${viewerName})`
      : selectedPersonTarget === 'partner'
        ? partnerName
        : 'Cuenta común';

  const ensureReadOnlyContextForMonth = async (
    targetMonthKey: string,
    needSavingsGoals: boolean,
    forceSharedHistory = false
  ) => {
    const resolvedGoals = goalsCache ?? (initialGoals ? [...initialGoals] : null);
    const resolvedMovements =
      goalMovementsCache ?? (initialGoalMovements ? [...initialGoalMovements] : null);

    if (!householdId) {
      return {
        goals: resolvedGoals ?? [],
        goalMovements: resolvedMovements ?? [],
        savingsPlan: null as MonthlySavingsPlan | null,
        targetBudget: targetMonthKey === defaultMonthKey ? defaultMonthBudget : null,
        allSharedTxs:
          fetchedSharedTxs ?? (cachedSharedTransactions ? [...cachedSharedTransactions] : null),
      };
    }

    const prevMonthKey = shiftMonthKey(targetMonthKey, -1);
    const needSharedHistory =
      fetchedSharedTxs === null &&
      cachedSharedTransactions === null &&
      (forceSharedHistory ||
        targetMonthKey < minRecentMonthKey ||
        prevMonthKey < minRecentMonthKey ||
        (uiMode === 'sencillo' && targetMonthKey !== defaultMonthKey));

    const needSavingsPlan = !Object.prototype.hasOwnProperty.call(
      savingsPlansByMonth,
      targetMonthKey
    );
    const needOtherBudget =
      targetMonthKey !== defaultMonthKey &&
      !Object.prototype.hasOwnProperty.call(otherBudgetsByMonth, targetMonthKey);
    const needGoalsData =
      needSavingsGoals && (resolvedGoals === null || resolvedMovements === null);

    const [goalsRes, movsRes, planRes, budgetRes, sharedRes] = await Promise.all([
      needGoalsData ? repo.fetchGoals(householdId) : Promise.resolve(resolvedGoals),
      needGoalsData ? repo.fetchGoalMovements(householdId) : Promise.resolve(resolvedMovements),
      needSavingsPlan
        ? repo.fetchSavingsPlan(householdId, targetMonthKey)
        : Promise.resolve(savingsPlansByMonth[targetMonthKey] ?? null),
      needOtherBudget
        ? repo
            .fetchMonthBudgets(householdId, targetMonthKey)
            .then(({ systemBudget, categoryBudgets }) =>
              mergeMonthlyAndCustomBudgetLimits(systemBudget, categoryBudgets, targetMonthKey)
            )
        : Promise.resolve(
            targetMonthKey === defaultMonthKey
              ? defaultMonthBudget
              : otherBudgetsByMonth[targetMonthKey] ?? null
          ),
      needSharedHistory
        ? repo.fetchSharedTransactions(householdId)
        : Promise.resolve(
            fetchedSharedTxs ?? (cachedSharedTransactions ? [...cachedSharedTransactions] : null)
          ),
    ]);

    if (needGoalsData && goalsRes) setGoalsCache(goalsRes);
    if (needGoalsData && movsRes) setGoalMovementsCache(movsRes);
    if (needSavingsPlan) {
      setSavingsPlansByMonth((prev) => ({ ...prev, [targetMonthKey]: planRes ?? null }));
    }
    if (needOtherBudget) {
      setOtherBudgetsByMonth((prev) => ({ ...prev, [targetMonthKey]: budgetRes ?? null }));
    }
    if (needSharedHistory && sharedRes) {
      setFetchedSharedTxs(sharedRes);
    }

    return {
      goals: goalsRes ?? [],
      goalMovements: movsRes ?? [],
      savingsPlan: planRes ?? null,
      targetBudget: targetMonthKey === defaultMonthKey ? defaultMonthBudget : budgetRes ?? null,
      allSharedTxs: sharedRes,
    };
  };

  const buildSharedTxMap = (
    allSharedTxs: readonly Transaction[] | null,
    targetMonthKey: string
  ): Map<string, Transaction[]> => {
    const byId = new Map<string, Transaction>();
    if (allSharedTxs) {
      for (const tx of allSharedTxs) {
        if (!tx.isPrivate && !tx.isSettlement && tx.category !== 'liquidacion') {
          byId.set(tx.id, tx);
        }
      }
    }
    for (const tx of recentTransactions) {
      if (!tx.isPrivate && !tx.isSettlement && tx.category !== 'liquidacion') {
        byId.set(tx.id, tx);
      }
    }
    for (const tx of monthTransactions) {
      if (!tx.isPrivate && !tx.isSettlement && tx.category !== 'liquidacion') {
        byId.set(tx.id, tx);
      }
    }

    const byMonth = new Map<string, Transaction[]>();
    for (const tx of byId.values()) {
      const list = byMonth.get(tx.monthKey);
      if (list) list.push(tx);
      else byMonth.set(tx.monthKey, [tx]);
    }

    // Garantizar presencia del mes consultado y los meses recientes cubiertos (aunque tengan 0 gastos)
    if (!byMonth.has(defaultMonthKey)) byMonth.set(defaultMonthKey, []);
    if (allSharedTxs !== null && !byMonth.has(targetMonthKey)) {
      byMonth.set(targetMonthKey, []);
    }
    if (recentTransactions.length > 0 || uiMode === 'avanzado') {
      let cursor = minRecentMonthKey;
      while (cursor <= currentMonthKey) {
        if (!byMonth.has(cursor)) byMonth.set(cursor, []);
        cursor = shiftMonthKey(cursor, 1);
      }
    }
    return byMonth;
  };

  const runQuery = async (
    rawQuestion: string,
    explicitOverride?: AskNidoQueryOverride
  ) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed) return;

    const seq = ++loadSeqRef.current;
    setQuerying(true);
    setQueryError(null);

    try {
      const period = explicitOverride?.monthKey
        ? { monthKey: explicitOverride.monthKey }
        : extractPeriodFromQuestion(trimmed, activeMonthKey, todayISO);

      const needComparisonHistory =
        explicitOverride?.intent === 'category_vs_prev_month' ||
        explicitOverride?.intent === 'top_category_increase' ||
        period.monthKey !== defaultMonthKey;

      const loaded = await ensureReadOnlyContextForMonth(
        period.monthKey,
        true,
        needComparisonHistory && uiMode === 'sencillo'
      );
      if (seq !== loadSeqRef.current) return;

      const sharedMap = buildSharedTxMap(loaded.allSharedTxs, period.monthKey);

      const result = executeAskNidoQuery({
        question: trimmed,
        selectedMonthKey: activeMonthKey,
        todayISO,
        viewerIsMemberA,
        memberAUid,
        memberBUid,
        shortNameA,
        shortNameB,
        hasPartner,
        effectiveSplitPctA,
        sharedTransactionsByMonth: sharedMap,
        hasSharedHistoryLoaded: loaded.allSharedTxs !== null,
        closedMonthKeys,
        recurring,
        budgetForMonth: (mk) =>
          mk === defaultMonthKey
            ? defaultMonthBudget
            : mk === period.monthKey
              ? loaded.targetBudget
              : otherBudgetsByMonth[mk] ?? null,
        plannedCommonCategoryIds,
        manualBalance,
        categoryRegistry,
        expenseSplitRules,
        settings,
        incomeConfig,
        goals: loaded.goals,
        goalMovements: loaded.goalMovements,
        savingsPlanForMonth: (mk) =>
          mk === period.monthKey ? loaded.savingsPlan : savingsPlansByMonth[mk] ?? null,
        habitualSavingsPlan,
        explicitOverride: explicitOverride ?? null,
      });

      setResponse(result);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setQueryError(
        toUserFriendlyErrorMessage(
          err,
          'No se pudieron leer los datos necesarios para responder esta consulta.'
        )
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setQuerying(false);
      }
    }
  };

  // ─── ACCESOS COMPACTOS POR CATEGORÍA Y POR PERSONA / REPARTO ───────────────

  const runCategoryQuickQuery = (
    intent: 'category_spend_and_budget' | 'category_budget_remaining' | 'category_vs_prev_month'
  ) => {
    const label = selectedCategoryLabel;
    const text =
      intent === 'category_spend_and_budget'
        ? `¿Cuánto hemos gastado en ${label}?`
        : intent === 'category_budget_remaining'
          ? `¿Cuánto queda del presupuesto de ${label}?`
          : `¿Cómo ha cambiado ${label} frente al mes anterior?`;
    setQuestion(text);
    void runQuery(text, {
      intent,
      categoryId: selectedCategoryId,
      monthKey: activeMonthKey,
    });
  };

  const runPersonQuickQuery = (intent: 'person_paid' | 'person_share') => {
    const catId = personCategoryFilter !== 'todas' ? personCategoryFilter : undefined;
    const catSuffix = personCatLabel ? ` en ${personCatLabel}` : '';
    let text = '';
    if (intent === 'person_paid') {
      if (selectedPersonTarget === 'self') {
        text = `¿Cuánto he pagado yo${catSuffix}?`;
      } else if (selectedPersonTarget === 'partner') {
        text = `¿Cuánto ha pagado ${partnerName}${catSuffix}?`;
      } else {
        text = `¿Cuánto se ha pagado desde Cuenta común${catSuffix}?`;
      }
    } else {
      if (selectedPersonTarget === 'self') {
        text = `¿Cuánto me corresponde asumir${catSuffix}?`;
      } else {
        text = `¿Cuánto le corresponde asumir a ${partnerName}${catSuffix}?`;
      }
    }
    setQuestion(text);
    void runQuery(text, {
      intent,
      personTarget: selectedPersonTarget,
      categoryId: catId,
      monthKey: activeMonthKey,
    });
  };

  // ─── CONSULTAR EN GEMINI (PLANTILLAS EDITABLES · SIN API · CERO ENVÍO) ─────

  const rebuildGeminiDraft = async (
    nextFormat: GeminiPromptFormat,
    nextOptions: GeminiExportOptions,
    qText: string,
    targetMonthKey: string
  ) => {
    setGeminiLoadingContext(true);
    try {
      const needSavings = nextFormat === 'detailed' && nextOptions.includeSavingsSummary;
      const needPrevComparison =
        nextFormat === 'detailed' && nextOptions.includePrevMonthComparison;
      const loaded = await ensureReadOnlyContextForMonth(
        targetMonthKey,
        needSavings,
        needPrevComparison && uiMode === 'sencillo'
      );
      const sharedMap = buildSharedTxMap(loaded.allSharedTxs, targetMonthKey);
      const prevMk = shiftMonthKey(targetMonthKey, -1);
      const prevTxs = sharedMap.has(prevMk)
        ? sharedMap.get(prevMk) ?? []
        : loaded.allSharedTxs !== null
          ? []
          : null;

      const text = buildGeminiExportPrompt({
        question: qText,
        format: nextFormat,
        monthKey: targetMonthKey,
        todayISO,
        sharedTransactions: sharedMap.get(targetMonthKey) ?? [],
        previousMonthSharedTransactions: prevTxs,
        previousMonthClosed: closedMonthKeys.has(prevMk),
        isMonthClosed: closedMonthKeys.has(targetMonthKey),
        recurring,
        budget:
          targetMonthKey === defaultMonthKey
            ? defaultMonthBudget
            : loaded.targetBudget,
        effectiveSplitPctA,
        plannedCommonCategoryIds,
        manualBalance,
        categoryRegistry,
        expenseSplitRules,
        settings,
        incomeConfig,
        goals: loaded.goals,
        goalMovements: loaded.goalMovements,
        savedSavingsPlan: loaded.savingsPlan,
        habitualSavingsPlan,
        options: nextOptions,
      });
      setGeminiDraftText(text);
    } finally {
      setGeminiLoadingContext(false);
    }
  };

  const handleToggleGeminiPanel = () => {
    const nextOpen = !geminiOpen;
    setGeminiOpen(nextOpen);
    setGeminiCopied(false);
    if (nextOpen) {
      void rebuildGeminiDraft(geminiFormat, geminiOptions, question, activeMonthKey);
    }
  };

  const handleSelectGeminiFormat = (nextFormat: GeminiPromptFormat) => {
    setGeminiFormat(nextFormat);
    setGeminiCopied(false);
    void rebuildGeminiDraft(nextFormat, geminiOptions, question, activeMonthKey);
  };

  const handleToggleGeminiOption = (key: keyof GeminiExportOptions) => {
    const nextOptions: GeminiExportOptions = {
      ...geminiOptions,
      [key]: !geminiOptions[key],
    };
    setGeminiOptions(nextOptions);
    setGeminiCopied(false);
    void rebuildGeminiDraft(geminiFormat, nextOptions, question, activeMonthKey);
  };

  const handleCopyGeminiText = async () => {
    if (!geminiDraftText.trim()) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(geminiDraftText);
      } else {
        const area = document.createElement('textarea');
        area.value = geminiDraftText;
        area.setAttribute('readonly', 'true');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setGeminiCopied(true);
      window.setTimeout(() => setGeminiCopied(false), 3000);
    } catch {
      setQueryError('No se pudo copiar automáticamente; selecciona el texto y cópialo manualmente.');
    }
  };

  const handlePeriodChange = (nextMonthKey: string, openCustom = false) => {
    if (!/^\d{4}-\d{2}$/.test(nextMonthKey)) return;
    setActiveMonthKey(nextMonthKey);
    setCustomMonthPickerOpen(openCustom);
    if (geminiOpen) {
      void rebuildGeminiDraft(geminiFormat, geminiOptions, question, nextMonthKey);
    }
  };

  const handleActionClick = (act: AskNidoAction) => {
    onClose();
    onAction(act);
  };

  // ─── SUBBLOQUES COMPARTIDOS (ORDEN ADAPTADO A SENCILLO / AVANZADO) ─────────

  const periodSelectorBlock = (
    <div
      data-testid="ask-nido-period-bar"
      className="rounded-xl bg-slate-50 dark:bg-[#0B1417] border border-slate-200 dark:border-slate-800 p-2.5 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
          <Calendar className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" aria-hidden="true" />
          <span data-testid="ask-nido-active-period">
            Periodo: {formatMonthLabelES(activeMonthKey)}
          </span>
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {origin === 'inicio'
            ? 'Abierto desde Inicio'
            : 'Abierto desde Mensual'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Elegir periodo de consulta">
        <button
          type="button"
          data-testid="ask-period-current"
          aria-pressed={!customMonthPickerOpen && activeMonthKey === currentMonthKey}
          onClick={() => handlePeriodChange(currentMonthKey, false)}
          className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
            !customMonthPickerOpen && activeMonthKey === currentMonthKey
              ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
              : 'bg-white dark:bg-[#132025] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Mes actual
        </button>

        <button
          type="button"
          data-testid="ask-period-previous"
          aria-pressed={!customMonthPickerOpen && activeMonthKey === previousMonthKey}
          onClick={() => handlePeriodChange(previousMonthKey, false)}
          className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
            !customMonthPickerOpen && activeMonthKey === previousMonthKey
              ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
              : 'bg-white dark:bg-[#132025] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Mes anterior
        </button>

        <button
          type="button"
          data-testid="ask-period-other-toggle"
          aria-pressed={customMonthPickerOpen}
          onClick={() => setCustomMonthPickerOpen((v) => !v)}
          className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
            customMonthPickerOpen
              ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
              : 'bg-white dark:bg-[#132025] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          Otro mes
        </button>

        {customMonthPickerOpen && (
          <label className="inline-flex items-center">
            <span className="sr-only">Elegir mes específico</span>
            <input
              type="month"
              data-testid="ask-period-month-input"
              value={activeMonthKey}
              onChange={(e) => {
                if (e.target.value) handlePeriodChange(e.target.value, true);
              }}
              className="min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6]"
            />
          </label>
        )}
      </div>
    </div>
  );

  const quickExamplesBlock = (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Consultas rápidas del mes y metas
      </p>
      <div className="flex flex-wrap gap-2">
        {ASK_NIDO_EXAMPLE_QUESTIONS.map((example, idx) => (
          <button
            key={example}
            type="button"
            data-testid={`ask-nido-example-${idx + 1}`}
            onClick={() => {
              setQuestion(example);
              void runQuery(example, { monthKey: activeMonthKey });
            }}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60 hover:bg-[#0E5A64]/8 dark:hover:bg-[#2AA1AE]/15 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6] transition-colors"
          >
            {example}
          </button>
        ))}
      </div>
    </div>
  );

  const freeInputBlock = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void runQuery(question);
      }}
      className="flex flex-col sm:flex-row gap-2"
    >
      <label className="sr-only" htmlFor="ask-nido-input">
        Escribe tu consulta sobre tus datos en Nido
      </label>
      <input
        id="ask-nido-input"
        data-testid="ask-nido-input"
        type="text"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="Ej. ¿Cuánto he pagado yo en Supermercado?"
        className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-sm text-[#0F1F24] dark:text-[#F0F5F6] placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E5A64]"
      />
      <button
        type="submit"
        data-testid="ask-nido-submit-btn"
        disabled={querying || !question.trim()}
        className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
      >
        {querying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        <span>{querying ? 'Consultando...' : 'Consultar'}</span>
      </button>
    </form>
  );

  const groupedFastQueriesBlock = (
    <div
      data-testid="ask-nido-grouped-queries"
      className="grid grid-cols-1 md:grid-cols-2 gap-3"
    >
      {/* Grupo 1: Por categoría */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C171B] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="ask-nido-cat-select"
            className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]"
          >
            Por categoría
          </label>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Incluye personalizadas
          </span>
        </div>

        <select
          id="ask-nido-cat-select"
          data-testid="ask-nido-category-select"
          value={selectedCategoryId}
          onChange={(e) => setSelectedCategoryId(e.target.value)}
          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6]"
        >
          {selectableCategories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.label}
              {cat.archived ? ' (archivada)' : cat.isCustom ? ' (personalizada)' : ''}
            </option>
          ))}
        </select>

        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-testid="ask-cat-spent-btn"
            onClick={() => runCategoryQuickQuery('category_spend_and_budget')}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/45 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
          >
            ¿Cuánto hemos gastado en <strong>{selectedCategoryLabel}</strong>?
          </button>
          <button
            type="button"
            data-testid="ask-cat-budget-btn"
            onClick={() => runCategoryQuickQuery('category_budget_remaining')}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/45 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
          >
            ¿Cuánto queda del presupuesto de <strong>{selectedCategoryLabel}</strong>?
          </button>
          <button
            type="button"
            data-testid="ask-cat-prev-btn"
            onClick={() => runCategoryQuickQuery('category_vs_prev_month')}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/45 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
          >
            ¿Cómo ha cambiado <strong>{selectedCategoryLabel}</strong> frente al mes anterior?
          </button>
        </div>
      </div>

      {/* Grupo 2: Por persona y reparto */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0C171B] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
            <Users className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" aria-hidden="true" />
            <span>Por persona y reparto</span>
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Pagado vs asumido
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label htmlFor="ask-nido-person-select" className="sr-only">
              Elegir persona o cuenta
            </label>
            <select
              id="ask-nido-person-select"
              data-testid="ask-nido-person-select"
              value={selectedPersonTarget}
              onChange={(e) => setSelectedPersonTarget(e.target.value as AskNidoPersonTarget)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6]"
            >
              <option value="self">Yo ({viewerName})</option>
              {hasPartner && <option value="partner">{partnerName}</option>}
              <option value="common">Cuenta común</option>
            </select>
          </div>

          <div>
            <label htmlFor="ask-nido-person-cat-select" className="sr-only">
              Filtrar consulta por categoría
            </label>
            <select
              id="ask-nido-person-cat-select"
              data-testid="ask-nido-person-category-select"
              value={personCategoryFilter}
              onChange={(e) => setPersonCategoryFilter(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6]"
            >
              <option value="todas">Todas las categorías</option>
              {selectableCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label}
                  {cat.archived ? ' (archivada)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-testid="ask-person-paid-btn"
            onClick={() => runPersonQuickQuery('person_paid')}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/45 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
          >
            {selectedPersonTarget === 'self'
              ? `¿Cuánto he pagado yo${personCatLabel ? ` en ${personCatLabel}` : ''}?`
              : selectedPersonTarget === 'partner'
                ? `¿Cuánto ha pagado ${partnerName}${personCatLabel ? ` en ${personCatLabel}` : ''}?`
                : `¿Cuánto se ha pagado desde Cuenta común${personCatLabel ? ` en ${personCatLabel}` : ''}?`}
          </button>

          {selectedPersonTarget !== 'common' ? (
            <button
              type="button"
              data-testid="ask-person-share-btn"
              onClick={() => runPersonQuickQuery('person_share')}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/45 text-left text-xs font-medium text-[#0F1F24] dark:text-[#F0F5F6]"
            >
              {selectedPersonTarget === 'self'
                ? `¿Cuánto me corresponde asumir${personCatLabel ? ` en ${personCatLabel}` : ''}?`
                : `¿Cuánto le corresponde asumir a ${partnerName}${personCatLabel ? ` en ${personCatLabel}` : ''}?`}
            </button>
          ) : (
            <p className="px-2 py-1 text-[11px] text-slate-500 dark:text-slate-400">
              Los pagos desde Cuenta común no se atribuyen como pago individual de {viewerName} ni de{' '}
              {partnerName}; su reparto se consulta eligiendo una persona.
            </p>
          )}
        </div>
      </div>
    </div>
  );

  const responseBlock = response && (
    <div
      data-testid="ask-nido-response"
      data-response-kind={response.kind}
      data-response-intent={response.intent}
      className="rounded-2xl border border-[#0E5A64]/30 bg-slate-50/90 dark:bg-[#0C171B] p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
        <span className="text-[#0E5A64] dark:text-[#5EEAD4]">
          Periodo: {response.periodLabel}
        </span>
        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
          <Zap className="w-3 h-3" aria-hidden="true" />
          <span>Rápido (sin IA) · Solo lectura</span>
        </span>
      </div>

      <p
        data-testid="ask-nido-headline"
        className="text-sm sm:text-base font-bold text-[#0F1F24] dark:text-[#F0F5F6] leading-snug"
      >
        {response.headline}
      </p>

      {response.badges.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {response.badges.map((b) => (
            <div
              key={`${b.label}-${b.value}`}
              className={`px-2.5 py-1.5 rounded-xl border text-xs tabular-nums ${badgeTone(b.kind)}`}
            >
              <span className="opacity-80">{b.label}: </span>
              <strong>{b.value}</strong>
            </div>
          ))}
        </div>
      )}

      {response.lines.length > 0 && (
        <div className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
          {response.lines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      )}

      {response.clarificationOptions && response.clarificationOptions.length > 0 && (
        <div data-testid="ask-nido-clarifications" className="pt-1 flex flex-wrap gap-2">
          {response.clarificationOptions.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => void runQuery(question || opt.label, opt.override)}
              className="min-h-[44px] px-3 rounded-xl border border-[#0E5A64]/40 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/10 inline-flex items-center gap-1.5"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}

      {response.actions.length > 0 && (
        <div data-testid="ask-nido-actions" className="pt-1 flex flex-wrap gap-2">
          {response.actions.map((act) => (
            <button
              key={`${act.type}-${act.label}`}
              type="button"
              onClick={() => handleActionClick(act)}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/8 inline-flex items-center gap-1.5"
            >
              <span>{act.label}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const geminiSectionBlock = (
    <div
      data-testid="ask-gemini-section"
      className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="ask-gemini-prepare-toggle"
          aria-expanded={geminiOpen}
          onClick={handleToggleGeminiPanel}
          className="min-h-[44px] px-3.5 rounded-xl border border-[#0E5A64]/35 dark:border-[#5EEAD4]/40 bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/12 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/12 inline-flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Consultar en Gemini</span>
          {geminiOpen ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Opcional · La respuesta se obtiene en Gemini, fuera de Nido
        </span>
      </div>

      {geminiOpen && (
        <div
          data-testid="ask-gemini-panel"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60 p-3.5 space-y-3"
        >
          <div className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200">
            <ShieldCheck
              className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p>
              Prepara un texto editable con <strong>solo los agregados que elijas</strong>. Por
              defecto excluye nombres reales, salarios, conceptos individuales, notas, extractos,
              gastos privados y el histórico completo. La respuesta se obtiene en Gemini, fuera de
              Nido; Nido no envía datos ni guarda estas consultas.
            </p>
          </div>

          {/* Dos formatos de plantilla de texto (no nombres de modelo) */}
          <div
            role="group"
            aria-label="Tipo de consulta preparada para Gemini"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2"
          >
            <button
              type="button"
              data-testid="ask-gemini-format-quick"
              aria-pressed={geminiFormat === 'quick'}
              onClick={() => handleSelectGeminiFormat('quick')}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-colors ${
                geminiFormat === 'quick'
                  ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
                  : 'bg-white dark:bg-[#0B1417] text-[#0F1F24] dark:text-[#F0F5F6] border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="block text-xs font-bold">Respuesta rápida</span>
              <span
                className={`block text-[11px] ${
                  geminiFormat === 'quick' ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Mínimo contexto agregado y respuesta breve
              </span>
            </button>

            <button
              type="button"
              data-testid="ask-gemini-format-detailed"
              aria-pressed={geminiFormat === 'detailed'}
              onClick={() => handleSelectGeminiFormat('detailed')}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-colors ${
                geminiFormat === 'detailed'
                  ? 'bg-[#0E5A64] text-white border-[#0E5A64]'
                  : 'bg-white dark:bg-[#0B1417] text-[#0F1F24] dark:text-[#F0F5F6] border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="block text-xs font-bold">Análisis detallado</span>
              <span
                className={`block text-[11px] ${
                  geminiFormat === 'detailed'
                    ? 'text-white/85'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Agregados elegidos del periodo y explicación de diferencias
              </span>
            </button>
          </div>

          {geminiFormat === 'detailed' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {(
                [
                  ['includeMonthSummary', 'Resumen agregado del mes'],
                  ['includeCategoryTotals', 'Totales agregados por categoría'],
                  ['includePrevMonthComparison', 'Comparativa agregada frente al mes anterior'],
                  ['includeCommonAccountForecast', 'Previsión agregada de Cuenta común'],
                  ['includeSavingsSummary', 'Resumen agregado de ahorro y metas (anonimizado)'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1417] flex items-center gap-2.5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={geminiOptions[key]}
                    onChange={() => handleToggleGeminiOption(key)}
                    className="w-4 h-4 accent-[#0E5A64]"
                  />
                  <span className="font-medium text-[#0F1F24] dark:text-[#F0F5F6]">{label}</span>
                </label>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ask-gemini-textarea"
                className="text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Texto exacto y editable antes de copiar
              </label>
              {geminiLoadingContext && (
                <span className="text-[11px] text-slate-500">Actualizando agregados...</span>
              )}
            </div>
            <textarea
              id="ask-gemini-textarea"
              data-testid="ask-gemini-textarea"
              rows={geminiFormat === 'quick' ? 6 : 8}
              value={geminiDraftText}
              onChange={(e) => setGeminiDraftText(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs font-mono text-[#0F1F24] dark:text-[#F0F5F6] leading-relaxed"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Copiar no envía nada desde Nido. «Abrir Gemini» abre Gemini limpio sin pasar ningún
              dato en la URL.
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="ask-gemini-copy-btn"
                onClick={() => void handleCopyGeminiText()}
                disabled={!geminiDraftText.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {geminiCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{geminiCopied ? 'Consulta copiada' : 'Copiar consulta'}</span>
              </button>

              <a
                href={GEMINI_WEB_URL}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="ask-gemini-open-link"
                className="min-h-[44px] px-4 rounded-xl border border-[#0E5A64] dark:border-[#5EEAD4] text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/8 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <span>Abrir Gemini</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-nido-modal-title"
      data-testid="ask-nido-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-3xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Cabecera fija del asistente */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:bg-[#5EEAD4]/15 dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
              <MessageSquareText className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="ask-nido-modal-title"
                  className="font-display text-base sm:text-lg font-bold text-[#0F1F24] dark:text-[#F0F5F6] leading-tight"
                >
                  Pregúntale a Nido
                </h2>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  Rápido · Solo lectura
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                Cifras verificables de tus gastos, presupuestos y ahorro sin modificar datos.
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="ask-nido-close-btn"
            aria-label="Cerrar Pregúntale a Nido"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Contenido desplazable */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {periodSelectorBlock}

          {uiMode === 'sencillo' ? (
            <>
              {/* Modo Sencillo: preguntas rápidas y entrada libre primero */}
              {quickExamplesBlock}
              {freeInputBlock}

              {queryError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{queryError}</span>
                </div>
              )}

              {responseBlock}

              {/* Accesos agrupados por categoría y persona disponibles también en Sencillo */}
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="ask-sencillo-filters-toggle"
                  aria-expanded={quickFiltersExpandedInSimple}
                  onClick={() => setQuickFiltersExpandedInSimple((v) => !v)}
                  className="min-h-[44px] w-full px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1417] text-xs font-semibold text-[#0F1F24] dark:text-[#F0F5F6] flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span>Consultar por categoría o por persona ({personTargetShortLabel})</span>
                  {quickFiltersExpandedInSimple ? (
                    <ChevronUp className="w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0" />
                  )}
                </button>
                {quickFiltersExpandedInSimple && groupedFastQueriesBlock}
              </div>

              {geminiSectionBlock}
            </>
          ) : (
            <>
              {/* Modo Avanzado: filtros por categoría/persona y desglose más a mano */}
              {freeInputBlock}

              {queryError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{queryError}</span>
                </div>
              )}

              {responseBlock}

              {groupedFastQueriesBlock}
              {quickExamplesBlock}
              {geminiSectionBlock}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface AskNidoCardProps {
  householdId: string | null;
  viewerUid: string | null;
  repo: HouseholdRepository;
  uiMode?: UiMode;
  selectedMonthKey: string;
  todayISO: string;
  viewerIsMemberA: boolean;
  memberAUid: string;
  memberBUid: string;
  shortNameA: string;
  shortNameB: string;
  hasPartner: boolean;
  effectiveSplitPctA: number;
  monthTransactions: readonly Transaction[];
  recentTransactions: readonly Transaction[];
  cachedSharedTransactions: readonly Transaction[] | null;
  closedMonthKeys: ReadonlySet<string>;
  recurring: readonly RecurringExpense[];
  selectedMonthBudget: MonthlyBudget | null;
  plannedCommonCategoryIds: readonly string[];
  manualBalance: CommonAccountManualBalance | null;
  categoryRegistry: CategoryRegistry;
  expenseSplitRules: HouseholdExpenseSplitRules | null;
  settings: HouseholdSettings | null;
  incomeConfig: HouseholdIncomeConfig | null;
  habitualSavingsPlan: HabitualSavingsPlan | null;
  onAction: (action: AskNidoAction) => void;
}

/**
 * Acceso compacto desde Mensual que reutiliza exactamente el mismo modal «Pregúntale a Nido».
 */
export const AskNidoCard: React.FC<AskNidoCardProps> = ({
  uiMode = 'avanzado',
  selectedMonthKey,
  selectedMonthBudget,
  ...rest
}) => {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <>
      <AskNidoEntryCard origin="mensual" compact={false} onOpen={() => setModalOpen(true)} />
      <AskNidoModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        origin="mensual"
        uiMode={uiMode}
        defaultMonthKey={selectedMonthKey}
        defaultMonthBudget={selectedMonthBudget}
        {...rest}
      />
    </>
  );
};
