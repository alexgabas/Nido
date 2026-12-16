import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  FileSpreadsheet,
  History,
  Package,
  PackageCheck,
  Pencil,
  PiggyBank,
  Scale,
  Share2,
  ShoppingCart,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { CategoryTag } from '../components/CategoryTag';
import { DonutChart, MonthlyBarChart } from '../components/Charts';
import { MyMonthlyContributionsBlock } from '../components/inicio/MyMonthlyContributionsBlock';
import { AskNidoModal } from '../components/mensual/AskNidoCard';
import { ONBOARDING_SEEN_KEY, OnboardingWalkthrough } from '../components/OnboardingWalkthrough';
import { useNido } from '../context/NidoContext';
import type { AskNidoAction } from '../domain/askNido';
import {
  buildLastBackupStorageKey,
  daysSinceLastBackup,
  loadLastBackupRequestedAt,
  shouldShowBackupReminder,
} from '../domain/backup';
import {
  calculateCoupleBalance,
  computeFurnitureSummary,
  computeSavingsCapacity,
  formatCoupleBalanceSecondPerson,
  formatDateES,
  formatEUR,
  formatLocalDateISO,
  formatMonthLabelES,
  formatMonthShortES,
  getBudgetThresholdAlerts,
  getTodayLocalISO,
  getUpcomingCharges,
  getUpcomingChargesWithinDays,
  isRecurringTemplatePending,
  localDaysBetween,
  roundCents,
  shiftMonthKey,
} from '../domain/finance';
import {
  computeCommonAccountBalance,
  computeMyMonthlyContributions,
  computeSavingsAccountState,
} from '../domain/accountBalances';
import { computeCommonAccountRadar } from '../domain/commonAccountRadar';
import { shouldShowPreviousMonthCloseReminder } from '../domain/guidedMonthClose';
import { computeMonthlyPlanSummary } from '../domain/monthlyPlanning';
import { isMudanzaCompleted } from '../domain/mudanzaStage';
import {
  CSV_SYNC_UPDATED_EVENT,
  daysSinceLastCsvSync,
  loadLastCsvSyncDate,
} from '../domain/revolutCsvSync';
import {
  evaluateMonthlySavingsPlan,
  resolveEffectiveMonthSavingsPlan,
} from '../domain/savingsPlan';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import {
  COMMON_ACCOUNT_ID,
  type AccountMovementAccount,
  type ExpenseCategory,
  type MonthlySavingsPlan,
} from '../types/nido';

export const InicioView: React.FC = () => {
  const {
    household,
    householdId,
    members,
    memberA,
    memberB,
    currentMember,
    currentUserProfile,
    effectiveSplitPctA,
    isDemoMode,
    uiMode,
    setActiveTab,
    selectedMonthKey,
    setSelectedMonthKey,
    navigateToMensualFromAskNido,
    openHabitualSetupInAvanzado,
    openGuidedMonthClose,
    openCsvImportModal,
    currentMonthBudget,
    recurring,
    currentMonthTransactions,
    recentTransactions,
    monthClosures,
    checklist,
    furnitureItems,
    goals,
    goalMovements,
    accountMovements,
    openContributionModal,
    shoppingItems,
    activity,
    categoryRegistry,
    openShoppingList,
    pendingShoppingCleanupIds,
    pendingShoppingCheckouts,
    localPendingCheckout,
    resumingShoppingCheckout,
    retryShoppingCleanup,
    dismissShoppingCleanup,
    resumePendingShoppingCheckout,
    dismissPendingCheckoutRecovery,
    repo,
    showToast,
  } = useNido();

  const [incomeModalOpen, setIncomeModalOpen] = useState(false);
  const [draftIncomeA, setDraftIncomeA] = useState('');
  const [draftIncomeB, setDraftIncomeB] = useState('');
  const [savingIncomes, setSavingIncomes] = useState(false);
  const [incomeError, setIncomeError] = useState<string | null>(null);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [askNidoOpen, setAskNidoOpen] = useState(false);
  const [dismissedCloseReminderMonth, setDismissedCloseReminderMonth] = useState<string | null>(null);
  const [lastCsvSyncISO, setLastCsvSyncISO] = useState<string | null>(() =>
    loadLastCsvSyncDate(householdId)
  );

  useEffect(() => {
    setLastCsvSyncISO(loadLastCsvSyncDate(householdId));
    const onCsvUpdated = () => setLastCsvSyncISO(loadLastCsvSyncDate(householdId));
    window.addEventListener(CSV_SYNC_UPDATED_EVENT, onCsvUpdated);
    return () => window.removeEventListener(CSV_SYNC_UPDATED_EVENT, onCsvUpdated);
  }, [householdId]);

  useEffect(() => {
    if (isDemoMode || !household?.id) return;
    try {
      const seen = window.localStorage.getItem(ONBOARDING_SEEN_KEY);
      if (!seen) {
        setWalkthroughOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [isDemoMode, household?.id]);

  const handleShareInvite = async () => {
    if (!household?.inviteCode) return;
    const text = `Únete a "${household.name}" en Nido con el código: ${household.inviteCode}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Invitación a ${household.name} en Nido`,
          text,
          url: window.location.origin,
        });
        showToast('Código compartido');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(household.inviteCode);
      showToast(`Código ${household.inviteCode} copiado`);
    } catch {
      showToast(`Código: ${household.inviteCode}`);
    }
  };

  const [todayISO, setTodayISO] = useState<string>(() => getTodayLocalISO());
  const currentMonthKey = todayISO.slice(0, 7);

  // Actualiza el día/mes local si el usuario vuelve a Inicio en un nuevo día o cambio de mes
  useEffect(() => {
    const syncLocalDate = () => {
      const next = getTodayLocalISO();
      setTodayISO((prev) => (prev === next ? prev : next));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncLocalDate();
    };
    window.addEventListener('focus', syncLocalDate);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', syncLocalDate);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Lectura puntual bajo demanda del plan de ahorro del mes actual (1 documento, sin listener permanente)
  const [currentMonthSavedSavingsPlan, setCurrentMonthSavedSavingsPlan] =
    useState<MonthlySavingsPlan | null>(null);
  const [loadingCurrentSavingsPlan, setLoadingCurrentSavingsPlan] = useState(false);
  const [savingsPlanLoadError, setSavingsPlanLoadError] = useState(false);

  useEffect(() => {
    if (!householdId) {
      setCurrentMonthSavedSavingsPlan(null);
      setLoadingCurrentSavingsPlan(false);
      setSavingsPlanLoadError(false);
      return;
    }
    let cancelled = false;
    setLoadingCurrentSavingsPlan(true);
    setSavingsPlanLoadError(false);
    repo
      .fetchSavingsPlan(householdId, currentMonthKey)
      .then((plan) => {
        if (cancelled) return;
        setCurrentMonthSavedSavingsPlan(plan);
        setLoadingCurrentSavingsPlan(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCurrentMonthSavedSavingsPlan(null);
        setLoadingCurrentSavingsPlan(false);
        setSavingsPlanLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [householdId, currentMonthKey, repo]);

  const currentMonthTx = useMemo(
    () =>
      uiMode === 'sencillo'
        ? currentMonthTransactions
        : recentTransactions.filter((t) => t.monthKey === currentMonthKey),
    [uiMode, currentMonthTransactions, recentTransactions, currentMonthKey]
  );

  const balance = useMemo(
    () => calculateCoupleBalance(currentMonthTx, memberA, memberB),
    [currentMonthTx, memberA, memberB]
  );

  const secondPersonBalanceText = useMemo(
    () => formatCoupleBalanceSecondPerson(balance, currentMember, memberA, memberB),
    [balance, currentMember, memberA, memberB]
  );

  const activeGoals = useMemo(() => goals.filter((g) => !g.archived), [goals]);

  const commonAccountBalance = useMemo(
    () =>
      computeCommonAccountBalance({
        openingBalance: household?.commonAccountOpeningBalance ?? null,
        transactions: recentTransactions.length > 0 ? recentTransactions : currentMonthTransactions,
        accountMovements,
        monthKey: currentMonthKey,
        todayISO,
        memberAUid: memberA?.uid || '',
        memberBUid: memberB?.uid || '',
      }),
    [
      household?.commonAccountOpeningBalance,
      recentTransactions,
      currentMonthTransactions,
      accountMovements,
      currentMonthKey,
      todayISO,
      memberA?.uid,
      memberB?.uid,
    ]
  );

  const savingsAccountState = useMemo(
    () =>
      computeSavingsAccountState({
        openingBalance: household?.savingsAccountOpeningBalance ?? null,
        accountMovements,
        goals,
        goalMovements,
        habitualPlan: household?.habitualSavingsPlan ?? null,
        monthKey: currentMonthKey,
        todayISO,
        memberAUid: memberA?.uid || '',
        memberBUid: memberB?.uid || '',
      }),
    [
      household?.savingsAccountOpeningBalance,
      accountMovements,
      goals,
      goalMovements,
      household?.habitualSavingsPlan,
      currentMonthKey,
      todayISO,
      memberA?.uid,
      memberB?.uid,
    ]
  );

  const totalSavings = useMemo(() => {
    if (savingsAccountState.isConfigured && savingsAccountState.registeredBalance !== null) {
      return savingsAccountState.registeredBalance;
    }
    const activeGoalIds = new Set(activeGoals.map((g) => g.id));
    const total = goalMovements
      .filter((m) => activeGoalIds.has(m.goalId))
      .reduce((sum, m) => sum + (Number(m.amount) || 0), 0);
    return roundCents(Math.max(0, total));
  }, [savingsAccountState.isConfigured, savingsAccountState.registeredBalance, activeGoals, goalMovements]);

  const totalSavingsTarget = useMemo(
    () => roundCents(activeGoals.reduce((sum, g) => sum + Math.max(0, Number(g.targetAmount) || 0), 0)),
    [activeGoals]
  );

  const savingsBarPct =
    totalSavingsTarget > 0
      ? Math.min(100, Math.max(0, Math.round((totalSavings / totalSavingsTarget) * 100)))
      : 0;

  // Resumen mensual coherente y previsión de Cuenta común (mismo cálculo en Sencillo y Avanzado)
  const monthlyPlanSummary = useMemo(
    () =>
      computeMonthlyPlanSummary({
        monthKey: currentMonthKey,
        transactions: currentMonthTx,
        recurring,
        budget:
          currentMonthBudget && currentMonthBudget.monthKey === currentMonthKey
            ? currentMonthBudget
            : null,
        categoryRegistry,
      }),
    [currentMonthKey, currentMonthTx, recurring, currentMonthBudget, categoryRegistry]
  );

  const commonAccountSummary = useMemo(
    () =>
      computeCommonAccountRadar(
        currentMonthKey,
        currentMonthTx,
        recurring,
        effectiveSplitPctA,
        {
          todayISO,
          manualBalance: household?.commonAccountManualBalance ?? null,
          budget:
            currentMonthBudget && currentMonthBudget.monthKey === currentMonthKey
              ? currentMonthBudget
              : null,
          plannedCommonCategoryIds: household?.commonAccountPlannedCategories ?? [],
          categoryRegistry,
          expenseSplitRules: household?.expenseSplitRules ?? null,
          settings: household?.settings ?? null,
          incomeConfig: household?.incomeConfig ?? null,
        }
      ),
    [
      currentMonthKey,
      currentMonthTx,
      recurring,
      effectiveSplitPctA,
      todayISO,
      household?.commonAccountManualBalance,
      household?.commonAccountPlannedCategories,
      household?.expenseSplitRules,
      household?.settings,
      household?.incomeConfig,
      currentMonthBudget,
      categoryRegistry,
    ]
  );

  const currentMonthSavingsEvaluation = useMemo(() => {
    const resolved = resolveEffectiveMonthSavingsPlan({
      monthKey: currentMonthKey,
      savedPlan: currentMonthSavedSavingsPlan,
      habitualPlan: household?.habitualSavingsPlan,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
    return evaluateMonthlySavingsPlan({
      monthKey: currentMonthKey,
      plan: resolved.plan,
      planSource: resolved.source,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
  }, [
    currentMonthKey,
    currentMonthSavedSavingsPlan,
    household?.habitualSavingsPlan,
    goals,
    goalMovements,
    todayISO,
  ]);

  const currentUid = currentUserProfile?.uid || currentMember?.uid || memberA?.uid || '';

  const myMonthlyContributions = useMemo(
    () =>
      computeMyMonthlyContributions({
        todayISO,
        monthKey: currentMonthKey,
        memberUid: currentUid,
        memberAUid: memberA?.uid || '',
        memberBUid: memberB?.uid || '',
        hasPartner: Boolean(memberB?.uid),
        effectiveSplitPctA,
        commonAccountRadar: commonAccountSummary,
        savingsEvaluation: currentMonthSavingsEvaluation,
        accountMovements,
      }),
    [
      todayISO,
      currentMonthKey,
      currentUid,
      memberA?.uid,
      memberB?.uid,
      effectiveSplitPctA,
      commonAccountSummary,
      currentMonthSavingsEvaluation,
      accountMovements,
    ]
  );

  const handleOpenMyContribution = (destination: AccountMovementAccount) => {
    openContributionModal({
      initialDestination: destination,
      initialContributorUid: currentUid || undefined,
    });
  };

  const spendBarPct =
    monthlyPlanSummary.estimatedCloseTotal > 0
      ? Math.min(
          100,
          Math.round(
            (monthlyPlanSummary.registeredTotal / monthlyPlanSummary.estimatedCloseTotal) * 100
          )
        )
      : 0;

  const upcomingCharges = useMemo(
    () => getUpcomingCharges(recurring, todayISO, 3),
    [recurring, todayISO]
  );

  const budgetAlerts = useMemo(
    () => getBudgetThresholdAlerts(currentMonthTx, currentMonthBudget, 80),
    [currentMonthTx, currentMonthBudget]
  );

  const upcoming3Days = useMemo(
    () => getUpcomingChargesWithinDays(recurring, todayISO, 3, currentMonthTx),
    [recurring, todayISO, currentMonthTx]
  );

  const prevMonthCloseReminder = useMemo(
    () =>
      shouldShowPreviousMonthCloseReminder({
        todayISO,
        monthClosures,
        recentTransactions,
        recurring,
      }),
    [todayISO, monthClosures, recentTransactions, recurring]
  );

  const hasAlerts = budgetAlerts.length > 0 || upcoming3Days.length > 0;

  const formatDaysUntilLabel = (days: number) => {
    if (days === 0) return 'Hoy';
    if (days === 1) return 'Mañana';
    return `En ${days} días`;
  };

  const last12MonthsBars = useMemo(() => {
    const keys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      keys.push(shiftMonthKey(currentMonthKey, -i));
    }
    const sums = new Map<string, number>();
    for (const tx of recentTransactions) {
      if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
      sums.set(tx.monthKey, (sums.get(tx.monthKey) ?? 0) + tx.amount);
    }
    return keys.map((mk) => ({
      label: formatMonthShortES(mk),
      value: roundCents(sums.get(mk) ?? 0),
      highlight: mk === currentMonthKey,
    }));
  }, [recentTransactions, currentMonthKey]);

  const categoryDonutSlices = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const tx of currentMonthTx) {
      if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
      const cat = tx.category as ExpenseCategory;
      map.set(cat, (map.get(cat) ?? 0) + tx.amount);
    }
    return Array.from(map.entries())
      .map(([cat, value]) => ({
        label: categoryRegistry.getLabel(cat),
        value: roundCents(value),
        color: categoryRegistry.getColor(cat),
        icon: categoryRegistry.getIcon(cat),
      }))
      .sort((a, b) => b.value - a.value);
  }, [currentMonthTx, categoryRegistry]);

  const furnitureSummary = useMemo(
    () => computeFurnitureSummary(furnitureItems),
    [furnitureItems]
  );

  const pendingFurnitureCount = useMemo(
    () => furnitureItems.filter((f) => f.status === 'pendiente' || f.status === 'en_carrito').length,
    [furnitureItems]
  );
  const pendingChecklistCount = useMemo(
    () => checklist.filter((c) => !c.done).length,
    [checklist]
  );
  const currentMonthExpenseCount = useMemo(
    () => currentMonthTx.filter((t) => !t.isPrivate && !t.isSettlement).length,
    [currentMonthTx]
  );

  const savingsCapacity = useMemo(
    () =>
      household
        ? computeSavingsCapacity(household.settings, recurring, {
            transactions: recentTransactions,
            monthClosures,
            currentMonthKey,
            budget: currentMonthBudget,
          })
        : {
            incomeA: 0,
            incomeB: 0,
            totalIncome: 0,
            activeFixedMonthly: 0,
            historyAvg3Months: 0,
            historyMonthsUsed: 0,
            hasHistory: false,
            variableBudgetsMonthly: 0,
            habitualSpend: 0,
            fixedMonthly: 0,
            variableMonthly: 0,
            capacity: 0,
            hasIncomeConfigured: false,
          },
    [household, recurring, recentTransactions, monthClosures, currentMonthKey, currentMonthBudget]
  );

  const pendingShoppingCount = useMemo(
    () => shoppingItems.filter((item) => !item.done).length,
    [shoppingItems]
  );
  const mudanzaCompleted = isMudanzaCompleted(household);

  const openIncomeModal = () => {
    setDraftIncomeA(household?.settings.incomeA ? String(household.settings.incomeA) : '');
    setDraftIncomeB(household?.settings.incomeB ? String(household.settings.incomeB) : '');
    setIncomeError(null);
    setIncomeModalOpen(true);
  };

  const handleSaveIncomes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!household || !householdId || !currentUserProfile) return;
    const incA = roundCents(Math.max(0, Number(draftIncomeA.replace(',', '.')) || 0));
    const incB = roundCents(Math.max(0, Number(draftIncomeB.replace(',', '.')) || 0));
    setSavingIncomes(true);
    setIncomeError(null);
    try {
      const prevA = roundCents(Math.max(0, Number(household.settings.incomeA) || 0));
      const prevB = roundCents(Math.max(0, Number(household.settings.incomeB) || 0));
      const nextIncomeConfig = household.incomeConfig
        ? {
            ...household.incomeConfig,
            memberA:
              incA !== prevA
                ? {
                    ...household.incomeConfig.memberA,
                    mode: 'rapida' as const,
                    quickMonthlyNet: incA,
                  }
                : household.incomeConfig.memberA,
            memberB:
              incB !== prevB
                ? {
                    ...household.incomeConfig.memberB,
                    mode: 'rapida' as const,
                    quickMonthlyNet: incB,
                  }
                : household.incomeConfig.memberB,
            updatedBy: currentUserProfile.uid,
            updatedAt: new Date().toISOString(),
          }
        : undefined;
      await repo.updateSettings(
        householdId,
        {
          ...household.settings,
          incomeA: incA,
          incomeB: incB,
        },
        currentUserProfile,
        'Actualizó los ingresos mensuales del hogar',
        nextIncomeConfig ? { incomeConfig: nextIncomeConfig } : undefined
      );
      setIncomeModalOpen(false);
      showToast('Ingresos guardados');
    } catch (err) {
      setIncomeError(toUserFriendlyErrorMessage(err, 'No se pudieron guardar los ingresos.'));
    } finally {
      setSavingIncomes(false);
    }
  };

  const shortNameA = memberA?.displayName?.split(' ')[0] || 'Persona A';
  const shortNameB = memberB?.displayName?.split(' ')[0] || 'Pareja';
  const viewerIsMemberA = memberA ? currentMember?.uid === memberA.uid : true;
  const closedMonthKeys = useMemo(
    () => new Set(monthClosures.map((c) => c.monthKey)),
    [monthClosures]
  );

  const handleAskNidoAction = (action: AskNidoAction) => {
    if (action.type === 'open_ahorros') {
      setActiveTab('ahorros');
      return;
    }
    if (action.type === 'scroll_common_account') {
      navigateToMensualFromAskNido({
        monthKey: action.monthKey ?? currentMonthKey,
        section: 'common_account',
      });
      return;
    }
    if (action.type === 'scroll_templates') {
      navigateToMensualFromAskNido({
        monthKey: action.monthKey ?? currentMonthKey,
        section: 'plantillas',
      });
      return;
    }
    if (action.type === 'open_budget') {
      navigateToMensualFromAskNido({
        monthKey: action.monthKey,
        section: 'budget',
      });
      return;
    }
    if (action.type === 'jump_to_month') {
      navigateToMensualFromAskNido({ monthKey: action.monthKey });
      return;
    }
    if (action.type === 'filter_category') {
      navigateToMensualFromAskNido({
        monthKey: action.monthKey,
        categoryId: action.categoryId,
        section: 'transactions',
      });
      return;
    }
    if (action.type === 'filter_transactions') {
      navigateToMensualFromAskNido({
        monthKey: action.monthKey,
        categoryId: action.categoryId,
        payerId: action.payerId,
        section: 'transactions',
      });
    }
  };

  const askNidoModal = (
    <AskNidoModal
      open={askNidoOpen}
      onClose={() => setAskNidoOpen(false)}
      householdId={householdId}
      viewerUid={currentUserProfile?.uid ?? null}
      repo={repo}
      uiMode={uiMode}
      origin="inicio"
      defaultMonthKey={currentMonthKey}
      todayISO={todayISO}
      viewerIsMemberA={viewerIsMemberA}
      memberAUid={memberA?.uid || ''}
      memberBUid={memberB?.uid || ''}
      shortNameA={shortNameA}
      shortNameB={shortNameB}
      hasPartner={Boolean(memberB)}
      effectiveSplitPctA={effectiveSplitPctA}
      monthTransactions={currentMonthTx}
      recentTransactions={recentTransactions}
      cachedSharedTransactions={null}
      closedMonthKeys={closedMonthKeys}
      recurring={recurring}
      defaultMonthBudget={
        currentMonthBudget && currentMonthBudget.monthKey === currentMonthKey
          ? currentMonthBudget
          : null
      }
      plannedCommonCategoryIds={household?.commonAccountPlannedCategories ?? []}
      manualBalance={household?.commonAccountManualBalance ?? null}
      categoryRegistry={categoryRegistry}
      expenseSplitRules={household?.expenseSplitRules ?? null}
      settings={household?.settings ?? null}
      incomeConfig={household?.incomeConfig ?? null}
      habitualSavingsPlan={household?.habitualSavingsPlan ?? null}
      initialGoals={goals}
      initialGoalMovements={goalMovements}
      onAction={handleAskNidoAction}
    />
  );

  const incomeModal = incomeModalOpen && (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="income-modal-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <h2 id="income-modal-title" className="font-display text-lg font-bold">
          Ingresos netos mensuales
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Sirven para calcular cuánto os sobra al mes después de los gastos fijos.
        </p>
        {incomeError && (
          <div role="alert" className="rounded-xl bg-[#B42318]/10 text-[#B42318] dark:text-[#FCA5A5] p-3 text-xs">
            {incomeError}
          </div>
        )}
        <form onSubmit={handleSaveIncomes} className="space-y-3">
          <div>
            <label htmlFor="inicio-inc-a" className="block text-xs font-medium mb-1">
              Ingresos mensuales · {shortNameA} (€)
            </label>
            <input
              id="inicio-inc-a"
              type="text"
              inputMode="decimal"
              value={draftIncomeA}
              onChange={(e) => setDraftIncomeA(e.target.value)}
              placeholder="0"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-base font-semibold"
            />
          </div>
          <div>
            <label htmlFor="inicio-inc-b" className="block text-xs font-medium mb-1">
              Ingresos mensuales · {shortNameB} (€)
            </label>
            <input
              id="inicio-inc-b"
              type="text"
              inputMode="decimal"
              value={draftIncomeB}
              onChange={(e) => setDraftIncomeB(e.target.value)}
              placeholder="0"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-base font-semibold"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIncomeModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingIncomes}
              className="min-h-[44px] px-5 rounded-xl bg-[#0E5A64] text-white text-sm font-semibold disabled:opacity-50"
            >
              {savingIncomes ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  const partnerMissingBanner = members.length < 2 && Boolean(household?.inviteCode) && (
    <section
      aria-label="Invitar a tu pareja"
      className="rounded-3xl bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/12 border border-[#0E5A64]/25 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0">
        <span className="w-10 h-10 rounded-xl bg-[#0E5A64] text-white flex items-center justify-center shrink-0">
          <Users className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
            Tu pareja aún no se ha unido
          </p>
          <p className="text-xs text-slate-700 dark:text-slate-300">
            Código del hogar:{' '}
            <strong className="font-mono tracking-widest text-[#0E5A64] dark:text-[#5EEAD4]">
              {household?.inviteCode}
            </strong>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setWalkthroughOpen(true)}
          className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Cómo funciona
        </button>
        <button
          type="button"
          onClick={() => void handleShareInvite()}
          className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Share2 className="w-4 h-4" />
          <span>Compartir código</span>
        </button>
      </div>
    </section>
  );

  const firstServerPendingCheckout = pendingShoppingCheckouts[0] ?? null;
  const hasDurablePendingCheckout = Boolean(localPendingCheckout || firstServerPendingCheckout);

  const shoppingCleanupBanner = (hasDurablePendingCheckout ||
    pendingShoppingCleanupIds.length > 0) && (
    <section
      aria-label="Limpieza pendiente de lista de la compra"
      className="rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      {localPendingCheckout ? (
        <>
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              {localPendingCheckout.state === 'committing'
                ? `Hay una compra pendiente de comprobar (${formatEUR(localPendingCheckout.amount)})`
                : `Compra confirmada con limpieza pendiente (${formatEUR(localPendingCheckout.amount)})`}
            </p>
            <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
              {localPendingCheckout.state === 'committing'
                ? 'Se interrumpió el guardado. Comprobaremos en el servidor antes de actuar para no duplicar el gasto.'
                : 'El gasto ya está guardado; puedes completar la retirada de productos sin duplicarlo.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resumingShoppingCheckout}
              onClick={() => void resumePendingShoppingCheckout(localPendingCheckout.checkoutId)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-xs font-bold"
            >
              {resumingShoppingCheckout
                ? 'Comprobando...'
                : localPendingCheckout.state === 'committing'
                  ? 'Comprobar y completar'
                  : 'Reanudar limpieza'}
            </button>
            <button
              type="button"
              disabled={resumingShoppingCheckout}
              onClick={() =>
                void dismissPendingCheckoutRecovery(localPendingCheckout.checkoutId)
              }
              className="min-h-[44px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-950 dark:text-amber-100"
            >
              Descartar
            </button>
          </div>
        </>
      ) : firstServerPendingCheckout ? (
        <>
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              Gasto guardado, pero quedaron {firstServerPendingCheckout.pendingItemIds.length}{' '}
              producto
              {firstServerPendingCheckout.pendingItemIds.length === 1 ? '' : 's'} por retirar de la
              lista
            </p>
            <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
              Puedes reanudar la limpieza desde este dispositivo sin duplicar el gasto.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resumingShoppingCheckout}
              onClick={() => void resumePendingShoppingCheckout(firstServerPendingCheckout.id)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-xs font-bold"
            >
              {resumingShoppingCheckout ? 'Limpiando...' : 'Reanudar limpieza'}
            </button>
            <button
              type="button"
              disabled={resumingShoppingCheckout}
              onClick={() => void dismissPendingCheckoutRecovery(firstServerPendingCheckout.id)}
              className="min-h-[44px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-950 dark:text-amber-100"
            >
              Descartar
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              Gasto guardado, pero quedaron {pendingShoppingCleanupIds.length} producto
              {pendingShoppingCleanupIds.length === 1 ? '' : 's'} por retirar de la lista
            </p>
            <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
              Puedes reintentar la limpieza ahora sin duplicar el gasto.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void retryShoppingCleanup()}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold"
            >
              Reintentar limpiar comprados
            </button>
            <button
              type="button"
              onClick={dismissShoppingCleanup}
              className="min-h-[44px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 text-xs font-semibold text-amber-950 dark:text-amber-100"
            >
              Descartar
            </button>
          </div>
        </>
      )}
    </section>
  );

  const previousMonthCloseBanner =
    prevMonthCloseReminder.show &&
    dismissedCloseReminderMonth !== prevMonthCloseReminder.prevMonthKey && (
      <section
        aria-label="Recordatorio de cierre del mes anterior"
        className="rounded-2xl bg-white dark:bg-[#132025] border border-[#0E5A64]/25 dark:border-[#2AA1AE]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <CalendarCheck2 className="w-5 h-5" />
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
              {formatMonthLabelES(prevMonthCloseReminder.prevMonthKey)} aún no está cerrado
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Revisa pendientes, cuentas entre vosotros y guarda el cierre en pocos pasos.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openGuidedMonthClose(prevMonthCloseReminder.prevMonthKey)}
            className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <span>Cerrar {formatMonthLabelES(prevMonthCloseReminder.prevMonthKey)}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDismissedCloseReminderMonth(prevMonthCloseReminder.prevMonthKey)}
            aria-label="Ocultar recordatorio de cierre"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </section>
    );

  // ─── MODO SENCILLO ──────────────────────────────────────────────────────────
  if (uiMode === 'sencillo') {
    const viewerName = currentMember?.displayName?.trim() || memberA?.displayName?.trim() || '';
    const csvDaysAgo = daysSinceLastCsvSync(lastCsvSyncISO, todayISO);
    const spendExceeded =
      monthlyPlanSummary.hasAnyBudget &&
      monthlyPlanSummary.budgetCoverage === 'complete' &&
      monthlyPlanSummary.registeredTotal > monthlyPlanSummary.configuredBudgetTotal;

    return (
      <div className="space-y-4 max-w-2xl mx-auto">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0E5A64] dark:text-[#5EEAD4]">
              {formatMonthLabelES(currentMonthKey)}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight truncate">
              {viewerName ? `Hola, ${viewerName}` : 'Resumen del hogar'}
            </h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openCsvImportModal()}
              title="Sincronizar extracto CSV de Revolut"
              className="min-h-[42px] px-3 rounded-xl border border-[#0E5A64]/30 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5 shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>CSV</span>
              {csvDaysAgo !== null && csvDaysAgo >= 7 && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-500"
                  aria-label="Sincronización CSV pendiente"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => setAskNidoOpen(true)}
              className="min-h-[42px] px-3 rounded-xl border border-[#0E5A64]/30 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5 shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Preguntar</span>
            </button>
          </div>
        </header>

        {partnerMissingBanner}
        {shoppingCleanupBanner}
        {previousMonthCloseBanner}
        {csvDaysAgo !== null && csvDaysAgo >= 7 && (
          <button
            type="button"
            onClick={() => openCsvImportModal()}
            className="w-full rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 transition-colors"
          >
            <span className="inline-flex items-center gap-2 font-medium text-left">
              <FileSpreadsheet className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" />
              <span>
                Último CSV hace {csvDaysAgo} días · Sube el extracto de Revolut para poner todo al día sin duplicados.
              </span>
            </span>
            <span className="font-bold shrink-0 text-[#0E5A64] dark:text-[#5EEAD4]">Subir CSV</span>
          </button>
        )}

        {/* Block 1 (Above the fold): Combined Monthly Spend + Couple Balance Hero */}
        <section
          aria-label="Resumen del mes"
          className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs"
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Gasto del mes
                </p>
                <p className="font-display text-3xl font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6] mt-0.5">
                  {formatEUR(monthlyPlanSummary.registeredTotal)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
                  setActiveTab('mensual');
                }}
                className="min-h-[40px] px-2.5 -mr-1 text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <span>Ver mes</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {currentMonthExpenseCount === 0 && monthlyPlanSummary.pendingPlannedTotal === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Sin gastos todavía. Pulsa el botón + para apuntar el primero.
              </p>
            ) : (
              monthlyPlanSummary.estimatedCloseTotal > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    <span>
                      Previsto cierre:{' '}
                      <strong className="text-[#0F1F24] dark:text-[#F0F5F6]">
                        {formatEUR(monthlyPlanSummary.estimatedCloseTotal)}
                      </strong>
                    </span>
                    {monthlyPlanSummary.pendingPlannedTotal > 0 && (
                      <span>Pendiente: {formatEUR(monthlyPlanSummary.pendingPlannedTotal)}</span>
                    )}
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        spendExceeded ? 'bg-[#B42318]' : 'bg-[#0E5A64] dark:bg-[#2AA1AE]'
                      }`}
                      style={{ width: `${spendBarPct}%` }}
                    />
                  </div>
                </div>
              )
            )}
          </div>

          {/* Couple Balance & Common Account Balance strip */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  balance.owesDirection === 'peace'
                    ? 'bg-[#15803D]/12 text-[#15803D] dark:text-[#4ADE80]'
                    : 'bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                }`}
              >
                {balance.owesDirection === 'peace' ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <Scale className="w-5 h-5" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Cuentas entre vosotros
                </p>
                <p
                  className={`font-display text-base font-bold leading-snug ${
                    balance.owesDirection === 'peace'
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : 'text-[#0F1F24] dark:text-[#F0F5F6]'
                  }`}
                >
                  {secondPersonBalanceText}
                </p>
              </div>
            </div>

            {commonAccountBalance.isConfigured && commonAccountBalance.registeredBalance !== null && (
              <div className="text-right">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Saldo común</p>
                <p className="font-mono-num text-sm font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
                  {formatEUR(commonAccountBalance.registeredBalance)}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Block 2: Tu cuota este mes */}
        <MyMonthlyContributionsBlock
          summary={myMonthlyContributions}
          loadingSavingsPlan={loadingCurrentSavingsPlan}
          savingsPlanLoadError={savingsPlanLoadError}
          primaryButtonTestId="inicio-sencillo-record-contribution-btn"
          onOpenContribution={handleOpenMyContribution}
        />

        {/* Block 3: Savings + Monthly Capacity combined cleanly */}
        <section
          aria-label="Ahorro y capacidad mensual"
          className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3.5 shadow-xs"
        >
          <button
            type="button"
            onClick={() => setActiveTab('ahorros')}
            className="w-full text-left space-y-2.5 group"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {savingsAccountState.isConfigured ? 'Cuenta de ahorro' : 'Vuestro ahorro total'}
                </p>
                <p className="font-display text-2xl font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80]">
                  {formatEUR(totalSavings)}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4] group-hover:underline">
                <span>Ver metas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>

            {activeGoals.length > 0 && totalSavingsTarget > 0 && (
              <div className="space-y-1">
                <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#15803D] dark:bg-[#4ADE80] transition-all duration-500"
                    style={{ width: `${savingsBarPct}%` }}
                  />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  de {formatEUR(totalSavingsTarget)} en {activeGoals.length} metas
                </p>
              </div>
            )}
          </button>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <p className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300">
              {!savingsCapacity.hasIncomeConfigured ? (
                'Añade vuestros ingresos para ver cuánto os sobra al mes'
              ) : savingsCapacity.capacity > 0 ? (
                <>
                  Margen mensual estimado:{' '}
                  <strong className="font-mono-num text-[#15803D] dark:text-[#4ADE80]">
                    {formatEUR(savingsCapacity.capacity)}
                  </strong>
                </>
              ) : (
                <span className="text-[#B42318] dark:text-[#FCA5A5] font-semibold">
                  Este mes vais justos según ingresos
                </span>
              )}
            </p>
            <button
              type="button"
              onClick={openIncomeModal}
              aria-label={savingsCapacity.hasIncomeConfigured ? 'Editar ingresos' : 'Añadir ingresos'}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{savingsCapacity.hasIncomeConfigured ? 'Ingresos' : 'Añadir'}</span>
            </button>
          </div>
        </section>

        {/* Avisos en Inicio (Modo Sencillo, sin porcentajes técnicos) */}
        {hasAlerts && (
          <section
            aria-label="Avisos importantes"
            className="rounded-3xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <Bell className="w-5 h-5 shrink-0" />
              <h2 className="font-display text-base font-bold">Avisos</h2>
            </div>

            <ul className="space-y-2.5 text-sm text-amber-950 dark:text-amber-100">
              {budgetAlerts.map((alert) => (
                <li key={alert.category} className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-800 dark:text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    {alert.exceeded ? (
                      <>
                        Os habéis pasado en{' '}
                        <strong>{categoryRegistry.getLabel(alert.category)}</strong> por{' '}
                        <span className="tabular-nums font-semibold">
                          {formatEUR(alert.overAmount)}
                        </span>
                      </>
                    ) : alert.atLimit ? (
                      <>
                        Habéis llegado al límite en{' '}
                        <strong>{categoryRegistry.getLabel(alert.category)}</strong>
                      </>
                    ) : (
                      <>
                        Estáis cerca del límite en{' '}
                        <strong>{categoryRegistry.getLabel(alert.category)}</strong>
                      </>
                    )}
                  </span>
                </li>
              ))}
              {upcoming3Days.map((charge) => (
                <li key={charge.recurringId} className="flex items-start gap-2">
                  <CalendarClock className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
                  <span>
                    <strong>{formatDaysUntilLabel(charge.daysUntil)}</strong> toca pagar{' '}
                    <strong>{charge.concept}</strong> ({formatEUR(charge.amount)}).
                  </span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => {
                if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
                setActiveTab('mensual');
              }}
              className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#132025] border border-amber-300 dark:border-amber-700 text-xs font-bold text-amber-900 dark:text-amber-200 inline-flex items-center gap-1.5"
            >
              <span>Revisar en Mensual</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        )}

        {(() => {
          const hasPendingHabitual =
            recurring.length === 0 || recurring.some((r) => isRecurringTemplatePending(r));
          if (!hasPendingHabitual) return null;
          return (
            <section
              aria-label="Revisar gastos habituales"
              className="rounded-3xl bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/10 border border-[#0E5A64]/20 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/15 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <CalendarClock className="w-5 h-5" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    Revisad vuestros gastos habituales para no olvidar nada
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {recurring.length === 0
                      ? 'Añadid alquiler, luz o internet en un par de toques.'
                      : 'Completad su importe cuando podáis; mientras sigan inactivos no cuentan en el saldo ni en el ahorro.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void openHabitualSetupInAvanzado()}
                className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <span>Revisar en modo Avanzado</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </section>
          );
        })()}

        {incomeModal}
        {askNidoModal}
        <OnboardingWalkthrough
          open={walkthroughOpen}
          onClose={() => setWalkthroughOpen(false)}
          inviteCode={household?.inviteCode}
          householdName={household?.name}
        />
      </div>
    );
  }

  // ─── MODO AVANZADO ──────────────────────────────────────────────────────────
  const csvDaysAgo = daysSinceLastCsvSync(lastCsvSyncISO, todayISO);
  const upcomingInAvisosIds = new Set(upcoming3Days.map((c) => c.recurringId));
  const nonDuplicateUpcomingCharges = upcomingCharges.filter(
    (c) => !upcomingInAvisosIds.has(c.recurringId)
  );

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight truncate">
            Resumen de {formatMonthLabelES(currentMonthKey)}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 truncate">
            {household?.name} · {memberA?.displayName || 'Tú'}
            {memberB ? ` y ${memberB.displayName}` : ' (esperando pareja)'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openCsvImportModal()}
            title="Sincronizar extracto CSV de Revolut"
            className="min-h-[42px] px-3 rounded-xl border border-[#0E5A64]/30 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5 shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Sincronizar CSV</span>
            <span className="sm:hidden">CSV</span>
            {csvDaysAgo !== null && csvDaysAgo >= 7 && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500"
                aria-label="Sincronización CSV pendiente"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setAskNidoOpen(true)}
            className="min-h-[42px] px-3.5 rounded-xl border border-[#0E5A64]/30 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5 inline-flex items-center gap-1.5 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Preguntar a Nido</span>
            <span className="sm:hidden">Preguntar</span>
          </button>
        </div>
      </div>

      {partnerMissingBanner}
      {shoppingCleanupBanner}
      {previousMonthCloseBanner}
      {csvDaysAgo !== null && csvDaysAgo >= 7 && (
        <button
          type="button"
          onClick={() => openCsvImportModal()}
          className="w-full rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 transition-colors"
        >
          <span className="inline-flex items-center gap-2 font-medium text-left">
            <FileSpreadsheet className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <span>
              Último extracto CSV hace {csvDaysAgo} días · Sube el extracto de Revolut para actualizar sin duplicados.
            </span>
          </span>
          <span className="font-bold shrink-0 text-[#0E5A64] dark:text-[#5EEAD4]">Subir CSV</span>
        </button>
      )}

      {/* 3 Big KPI Cards */}
      <section aria-label="Cifras principales" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => {
            if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
            setActiveTab('mensual');
          }}
          className="text-left rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-2.5 hover:border-[#0E5A64]/40 transition-colors"
        >
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
            <span className="text-sm font-medium">Gasto registrado este mes</span>
            <Wallet className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(monthlyPlanSummary.registeredTotal)}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-1 tabular-nums">
            <span>
              {monthlyPlanSummary.estimatedCloseTotal > 0
                ? `Est. cierre: ${formatEUR(monthlyPlanSummary.estimatedCloseTotal)}${
                    monthlyPlanSummary.budgetCoverage === 'partial' ? ' (presup. parcial)' : ''
                  }`
                : 'Ver planificación mensual'}
            </span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </p>
          {commonAccountBalance.isConfigured &&
          commonAccountBalance.registeredBalance !== null ? (
            <p className="text-[11px] text-[#0E5A64] dark:text-[#5EEAD4] font-semibold tabular-nums">
              Saldo Cuenta común: {formatEUR(commonAccountBalance.registeredBalance)}
            </p>
          ) : (
            commonAccountSummary.totalMonthlyNeed > 0 && (
              <p className="text-[11px] text-[#0E5A64] dark:text-[#5EEAD4] font-semibold tabular-nums">
                Cuenta común prevista: {formatEUR(commonAccountSummary.totalMonthlyNeed)}
              </p>
            )
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
            setActiveTab('mensual');
          }}
          className="text-left rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3 hover:border-[#0E5A64]/40 transition-colors"
        >
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
            <span className="text-sm font-medium">Quién debe a quién</span>
            <Scale
              className={`w-5 h-5 ${
                balance.owesDirection === 'peace'
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : 'text-[#B42318] dark:text-[#FCA5A5]'
              }`}
            />
          </div>
          <p
            className={`font-display text-2xl sm:text-3xl font-bold tabular-nums ${
              balance.owesDirection === 'peace'
                ? 'text-[#15803D] dark:text-[#4ADE80]'
                : 'text-[#0F1F24] dark:text-[#F0F5F6]'
            }`}
          >
            {balance.owesDirection === 'peace'
              ? 'Estáis en paz'
              : formatEUR(balance.owesAmount)}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {balance.owesDirection === 'peace'
              ? 'Sin saldo pendiente este mes'
              : balance.summaryText}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ahorros')}
          className="text-left rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3 hover:border-[#0E5A64]/40 transition-colors"
        >
          <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
            <span className="text-sm font-medium">
              {savingsAccountState.isConfigured ? 'Cuenta de ahorro' : 'Ahorro total'}
            </span>
            <PiggyBank className="w-5 h-5 text-[#15803D] dark:text-[#4ADE80]" />
          </div>
          <p className="font-display text-3xl font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
            {formatEUR(totalSavings)}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1">
            <span>
              {savingsAccountState.isConfigured
                ? `Saldo registrado · ${activeGoals.length} metas`
                : `${activeGoals.length} metas activas`}
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </p>
        </button>
      </section>

      {/* Bloque integrado: Tu cuota este mes + Capacidad en grid en escritorio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7">
          <MyMonthlyContributionsBlock
            summary={myMonthlyContributions}
            loadingSavingsPlan={loadingCurrentSavingsPlan}
            savingsPlanLoadError={savingsPlanLoadError}
            primaryButtonTestId="inicio-avanzado-record-contribution-btn"
            onOpenContribution={handleOpenMyContribution}
          />
        </div>

        <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Capacidad de ahorro mensual
              </p>
              <button
                type="button"
                onClick={openIncomeModal}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
              >
                <Pencil className="w-3 h-3" />
                <span>{savingsCapacity.hasIncomeConfigured ? 'Ingresos' : 'Añadir'}</span>
              </button>
            </div>
            <p
              className={`font-display text-2xl font-bold tabular-nums ${
                savingsCapacity.capacity >= 0
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : 'text-[#B42318] dark:text-[#FCA5A5]'
              }`}
            >
              {savingsCapacity.hasIncomeConfigured ? formatEUR(savingsCapacity.capacity) : 'Sin ingresos'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Ingresos {formatEUR(savingsCapacity.totalIncome)} − habitual{' '}
              {formatEUR(savingsCapacity.habitualSpend)}
            </p>
          </div>
        </section>
      </div>

      {/* Avisos en Inicio (Modo Avanzado) */}
      {hasAlerts && (
        <section
          aria-label="Avisos del mes"
          className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <Bell className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-sm sm:text-base font-bold">Avisos</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
                setActiveTab('mensual');
              }}
              className="min-h-[38px] px-2 -mr-2 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:underline inline-flex items-center gap-1"
            >
              <span>Ir a Mensual</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {budgetAlerts.map((alert) => (
              <div
                key={alert.category}
                className="rounded-xl bg-white dark:bg-[#132025] border border-amber-200/80 dark:border-amber-800/60 px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    Presupuesto · {categoryRegistry.getLabel(alert.category)}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    {formatEUR(alert.spent)} de {formatEUR(alert.limit)}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold tabular-nums shrink-0 ${
                    alert.exceeded
                      ? 'bg-[#B42318]/12 text-[#B42318] dark:text-[#FCA5A5]'
                      : 'bg-amber-500/15 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  {alert.pct} %
                </span>
              </div>
            ))}

            {upcoming3Days.map((charge) => (
              <div
                key={charge.recurringId}
                className="rounded-xl bg-white dark:bg-[#132025] border border-amber-200/80 dark:border-amber-800/60 px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{charge.concept}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatDaysUntilLabel(charge.daysUntil)} ({formatDateES(charge.dueDate)})
                  </p>
                </div>
                <span className="font-mono-num text-xs font-bold shrink-0">
                  {formatEUR(charge.amount)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 30-day JSON backup reminder (Avanzado, truthful device-local check) */}
      {(() => {
        if (!householdId || !currentUserProfile?.uid) return null;
        const lastBackup = loadLastBackupRequestedAt(
          buildLastBackupStorageKey(householdId, currentUserProfile.uid)
        );
        const createdLocalDate = (() => {
          if (!household?.createdAt) return null;
          const dt = new Date(household.createdAt);
          if (Number.isNaN(dt.getTime())) return null;
          return formatLocalDateISO(dt);
        })();
        const householdAgeDays = createdLocalDate
          ? daysSinceLastBackup(createdLocalDate, todayISO)
          : null;
        const shouldRemind = lastBackup
          ? shouldShowBackupReminder(lastBackup, todayISO, 30)
          : householdAgeDays !== null && householdAgeDays >= 30;
        if (!shouldRemind) return null;
        return (
          <section
            aria-label="Recordatorio de copia de seguridad"
            className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {lastBackup
                ? `Última copia JSON en este dispositivo: ${formatDateES(lastBackup)} (hace más de 30 días).`
                : 'Lleváis más de 30 días sin guardar una copia de seguridad JSON.'}
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('ajustes')}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#0E5A64] text-[#0E5A64] dark:text-[#5EEAD4] dark:border-[#5EEAD4] text-xs font-semibold hover:bg-[#0E5A64]/5 shrink-0"
            >
              Exportar en Ajustes
            </button>
          </section>
        );
      })()}

      {/* Upcoming Charges (excluding items already surfaced in Avisos) */}
      {nonDuplicateUpcomingCharges.length > 0 && (
        <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4]" />
              <h2 className="font-display text-sm sm:text-base font-bold">Próximos cargos previstos</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                if (selectedMonthKey !== currentMonthKey) setSelectedMonthKey(currentMonthKey);
                setActiveTab('mensual');
              }}
              className="min-h-[38px] px-2 -mr-2 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline inline-flex items-center"
            >
              Ver en Mensual
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {nonDuplicateUpcomingCharges.map((charge) => {
              const daysUntil = localDaysBetween(todayISO, charge.dueDate);
              const isSoon = Number.isFinite(daysUntil) && daysUntil >= 0 && daysUntil <= 3;
              return (
                <div
                  key={charge.recurringId}
                  className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <CategoryTag category={charge.category} size="xs" />
                      <p className="text-sm font-semibold truncate">{charge.concept}</p>
                      {isSoon && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-semibold shrink-0">
                          {formatDaysUntilLabel(daysUntil)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatDateES(charge.dueDate)}
                    </p>
                  </div>
                  <span className="font-mono-num text-sm font-bold shrink-0">
                    {formatEUR(charge.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Advanced Analytics & History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h2 className="font-display text-base font-bold">Evolución últimos 12 meses</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Gasto mensual total excluyendo liquidaciones entre vosotros.
          </p>
          <MonthlyBarChart data={last12MonthsBars} />
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h2 className="font-display text-base font-bold">Gasto por categoría este mes</h2>
          <DonutChart
            slices={categoryDonutSlices}
            centerLabel="Total mes"
            centerValue={formatEUR(balance.totalSpent)}
          />
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:col-span-2">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4]" />
            <h2 className="font-display text-base font-bold">Últimos 10 cambios</h2>
          </div>
          {activity.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Sin actividad registrada todavía.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {activity.slice(0, 10).map((entry) => (
                <li key={entry.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[#0F1F24] dark:text-[#F0F5F6]">
                      <span className="font-semibold">{entry.actorName}</span> · {entry.summary}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {formatDateES(entry.timestamp.slice(0, 10))}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {incomeModal}
      {askNidoModal}
      <OnboardingWalkthrough
        open={walkthroughOpen}
        onClose={() => setWalkthroughOpen(false)}
        inviteCode={household?.inviteCode}
        householdName={household?.name}
        onGoToAjustes={() => setActiveTab('ajustes')}
      />
    </div>
  );
};
