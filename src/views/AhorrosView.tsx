import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowDownCircle,
  ArrowUp,
  ArrowUpCircle,
  Calendar,
  Download,
  FileSpreadsheet,
  Pencil,
  PiggyBank,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DonutChart } from '../components/Charts';
import { MonthlySavingsPlanSection } from '../components/ahorros/MonthlySavingsPlanSection';
import { SavingsAccountCard } from '../components/ahorros/SavingsAccountCard';
import { useNido } from '../context/NidoContext';
import { computeSavingsAccountState } from '../domain/accountBalances';
import { downloadTextFile, generateSpanishCSV } from '../domain/backup';
import { mergeMonthlyAndCustomBudgetLimits } from '../domain/categories';
import { computeCommonAccountRadar } from '../domain/commonAccountRadar';
import {
  computeEmergencyTarget,
  computeGoalProgress,
  computeSavingsByMember,
  computeSavingsCapacity,
  formatDateES,
  formatEUR,
  formatMonthLabelES,
  formatPctES,
  getCurrentMonthKeyLocal,
  getTodayLocalISO,
  roundCents,
} from '../domain/finance';
import { GOAL_TYPE_LABELS } from '../domain/presets';
import {
  computeMonthlyHouseholdContributions,
  evaluateMonthlySavingsPlan,
  formatDecimalInputES,
  resolveEffectiveMonthSavingsPlan,
} from '../domain/savingsPlan';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import { loadAndExportNidoPDF } from '../services/pdfExportLoader';
import type {
  AccountSameDayPolicy,
  GoalMovement,
  GoalType,
  MonthlyBudget,
  SavingsGoal,
  SavingsPlanAdjustmentKind,
  SavingsPlanAllocation,
} from '../types/nido';

export const AhorrosView: React.FC = () => {
  const {
    household,
    householdId,
    members,
    memberA,
    memberB,
    currentUserProfile,
    effectiveSplitPctA,
    uiMode,
    goals,
    goalsLoaded,
    goalMovements,
    accountMovements,
    openContributionModal,
    savingsPlans,
    savingsPlansLoading,
    savingsPlansError,
    recurring,
    recentTransactions,
    monthClosures,
    currentMonthBudget,
    categoryRegistry,
    setActiveTab,
    setSelectedMonthKey,
    pendingSavingsMovementFocusId,
    clearPendingSavingsMovementFocus,
    repo,
    showToast,
  } = useNido();

  const todayISO = getTodayLocalISO();
  const currentMonthKey = getCurrentMonthKeyLocal();

  // Monthly savings plan state
  const [planMonthKey, setPlanMonthKey] = useState(currentMonthKey);
  const [planEditorOpen, setPlanEditorOpen] = useState(false);
  const [otherMonthBudget, setOtherMonthBudget] = useState<{
    monthKey: string;
    budget: MonthlyBudget | null;
  } | null>(null);

  useEffect(() => {
    if (!householdId || planMonthKey === currentMonthKey) return;
    let cancelled = false;
    void repo
      .fetchMonthBudgets(householdId, planMonthKey)
      .then(({ systemBudget, categoryBudgets }) => {
        if (cancelled) return;
        setOtherMonthBudget({
          monthKey: planMonthKey,
          budget: mergeMonthlyAndCustomBudgetLimits(systemBudget, categoryBudgets, planMonthKey),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setOtherMonthBudget({ monthKey: planMonthKey, budget: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [householdId, planMonthKey, currentMonthKey, repo]);

  const shortNameA = memberA?.displayName?.split(' ')[0] || 'Persona 1';
  const shortNameB = memberB?.displayName?.split(' ')[0] || 'Persona 2';
  const hasPartner = Boolean(memberB && memberB.uid !== memberA?.uid);

  // Movement modal
  const [moveGoal, setMoveGoal] = useState<SavingsGoal | null>(null);
  const [moveDirection, setMoveDirection] = useState<'add' | 'withdraw'>('add');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveBy, setMoveBy] = useState(currentUserProfile?.uid || memberA?.uid || '');
  const [moveNote, setMoveNote] = useState('');
  const [moveDate, setMoveDate] = useState(todayISO);

  // Goal create/edit modal (Avanzado)
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalDate, setGoalDate] = useState('');
  const [goalType, setGoalType] = useState<GoalType>('custom');
  const [goalColor, setGoalColor] = useState('#0E5A64');

  const [celebratedGoalName, setCelebratedGoalName] = useState<string | null>(null);
  const [deleteGoalTarget, setDeleteGoalTarget] = useState<SavingsGoal | null>(null);
  const [deletingGoal, setDeletingGoal] = useState(false);
  const [deleteMovementTarget, setDeleteMovementTarget] = useState<{
    id: string;
    goalName: string;
    amount: number;
  } | null>(null);
  const [savingsSubTab, setSavingsSubTab] = useState<'metas' | 'plan' | 'historial'>('metas');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingSavingsMovementFocusId) {
      setSavingsSubTab('metas');
    }
  }, [pendingSavingsMovementFocusId]);

  useEffect(() => {
    if (uiMode === 'sencillo' && savingsSubTab === 'historial') {
      setSavingsSubTab('metas');
    }
  }, [uiMode, savingsSubTab]);

  const activeGoals = useMemo(() => goals.filter((g) => !g.archived), [goals]);
  const archivedGoals = useMemo(() => goals.filter((g) => g.archived), [goals]);
  const closedMonthKeys = useMemo(
    () => new Set(monthClosures.map((c) => c.monthKey)),
    [monthClosures]
  );

  const memberLabel = (uid: string) =>
    members.find((mb) => mb.uid === uid)?.displayName?.split(' ')[0] || uid;

  const savingsAccountState = useMemo(
    () =>
      computeSavingsAccountState({
        openingBalance: household?.savingsAccountOpeningBalance ?? null,
        accountMovements,
        goals,
        goalMovements,
        habitualPlan: household?.habitualSavingsPlan ?? null,
        savingsPlans,
        monthKey: planMonthKey,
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
      savingsPlans,
      planMonthKey,
      todayISO,
      memberA?.uid,
      memberB?.uid,
    ]
  );

  const isSavingsAccountActive = savingsAccountState.isConfigured;

  const goalsProgress = useMemo(
    () => activeGoals.map((g) => computeGoalProgress(g, goalMovements, todayISO)),
    [activeGoals, goalMovements, todayISO]
  );

  // Cuando la Cuenta de ahorro única está activa, el total ahorrado es SIEMPRE su saldo registrado
  // (nunca el saldo + la suma de metas).
  const totalSaved = useMemo(() => {
    if (isSavingsAccountActive && savingsAccountState.registeredBalance !== null) {
      return savingsAccountState.registeredBalance;
    }
    return roundCents(goalsProgress.reduce((s, p) => s + p.savedAmount, 0));
  }, [isSavingsAccountActive, savingsAccountState.registeredBalance, goalsProgress]);

  const totalTarget = useMemo(
    () => roundCents(activeGoals.reduce((s, g) => s + Math.max(0, Number(g.targetAmount) || 0), 0)),
    [activeGoals]
  );

  const selectedPlan = useMemo(
    () => savingsPlans.find((p) => p.monthKey === planMonthKey) ?? null,
    [savingsPlans, planMonthKey]
  );

  const resolvedMonthPlan = useMemo(
    () =>
      resolveEffectiveMonthSavingsPlan({
        monthKey: planMonthKey,
        savedPlan: selectedPlan,
        habitualPlan: household?.habitualSavingsPlan,
        goals,
        movements: goalMovements,
        refDateISO: todayISO,
      }),
    [planMonthKey, selectedPlan, household?.habitualSavingsPlan, goals, goalMovements, todayISO]
  );

  const effectivePlanMovements = useMemo<GoalMovement[]>(() => {
    if (!isSavingsAccountActive) return goalMovements;
    const planAllocs = resolvedMonthPlan.plan?.allocations ?? [];
    const monthDeposits = savingsAccountState.monthlyContributedTotal;
    if (monthDeposits <= 0 || planAllocs.length === 0) return [];
    let pool = monthDeposits;
    const synthetic: GoalMovement[] = [];
    for (const alloc of planAllocs) {
      if (pool <= 0) break;
      const take = roundCents(Math.min(pool, Math.max(0, alloc.plannedAmount)));
      if (take > 0) {
        synthetic.push({
          id: `synth_${planMonthKey}_${alloc.goalId}`,
          goalId: alloc.goalId,
          date: `${planMonthKey}-01`,
          amount: take,
          by: memberA?.uid || '',
          note: 'Aportación a Cuenta de ahorro',
          createdAt: '',
        });
        pool = roundCents(pool - take);
      }
    }
    return synthetic;
  }, [
    isSavingsAccountActive,
    goalMovements,
    resolvedMonthPlan.plan,
    savingsAccountState.monthlyContributedTotal,
    planMonthKey,
    memberA?.uid,
  ]);

  const planEvaluation = useMemo(
    () =>
      evaluateMonthlySavingsPlan({
        monthKey: planMonthKey,
        plan: resolvedMonthPlan.plan,
        planSource: resolvedMonthPlan.source,
        goals,
        movements: effectivePlanMovements,
        refDateISO: todayISO,
      }),
    [planMonthKey, resolvedMonthPlan, goals, effectivePlanMovements, todayISO]
  );

  const planMonthBudget =
    planMonthKey === currentMonthKey
      ? currentMonthBudget
      : otherMonthBudget?.monthKey === planMonthKey
        ? otherMonthBudget.budget
        : null;

  const monthTxsForPlan = useMemo(
    () => recentTransactions.filter((t) => t.monthKey === planMonthKey),
    [recentTransactions, planMonthKey]
  );

  const commonAccountRadar = useMemo(
    () =>
      computeCommonAccountRadar(planMonthKey, monthTxsForPlan, recurring, effectiveSplitPctA, {
        todayISO,
        manualBalance: household?.commonAccountManualBalance ?? null,
        budget: planMonthBudget,
        plannedCommonCategoryIds: household?.commonAccountPlannedCategories ?? [],
        categoryRegistry,
        expenseSplitRules: household?.expenseSplitRules ?? null,
        settings: household?.settings ?? null,
        incomeConfig: household?.incomeConfig ?? null,
      }),
    [
      planMonthKey,
      monthTxsForPlan,
      recurring,
      effectiveSplitPctA,
      todayISO,
      household?.commonAccountManualBalance,
      household?.commonAccountPlannedCategories,
      household?.expenseSplitRules,
      household?.settings,
      household?.incomeConfig,
      planMonthBudget,
      categoryRegistry,
    ]
  );

  const monthlyContributions = useMemo(
    () =>
      computeMonthlyHouseholdContributions({
        monthKey: planMonthKey,
        commonAccountRadar,
        savingsEvaluation: planEvaluation,
        effectiveSplitPctA,
        goalMovements,
        accountMovements,
        isSavingsAccountActive,
        memberAUid: memberA?.uid || '',
        memberBUid: memberB?.uid || '',
      }),
    [
      planMonthKey,
      commonAccountRadar,
      planEvaluation,
      effectiveSplitPctA,
      goalMovements,
      accountMovements,
      isSavingsAccountActive,
      memberA?.uid,
      memberB?.uid,
    ]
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
        : null,
    [household, recurring, recentTransactions, monthClosures, currentMonthKey, currentMonthBudget]
  );

  const totalMonthlySuggested = useMemo(
    () =>
      roundCents(
        goalsProgress.reduce(
          (sum, gp) => sum + (!gp.isCompleted && gp.monthlyNeeded !== null ? gp.monthlyNeeded : 0),
          0
        )
      ),
    [goalsProgress]
  );

  const suggestionsExceedCapacity = Boolean(
    savingsCapacity?.hasIncomeConfigured &&
      totalMonthlySuggested > 0 &&
      totalMonthlySuggested > savingsCapacity.capacity
  );

  const emergency3x = useMemo(() => computeEmergencyTarget(recurring, 3), [recurring]);
  const emergency6x = useMemo(() => computeEmergencyTarget(recurring, 6), [recurring]);
  const emergencyGoal = activeGoals.find((g) => g.type === 'emergencia') ?? null;

  const memberShares = useMemo(() => {
    if (isSavingsAccountActive) {
      const syntheticMovs = savingsAccountState.movementsSinceReference.map((m) => ({
        id: m.id,
        goalId: 'savings_account',
        amount: m.kind === 'aportacion' ? m.amount : -m.amount,
        by: m.contributorUid,
        date: m.date,
        note: m.note,
        createdAt: m.createdAt,
      }));
      return computeSavingsByMember(syntheticMovs, memberA, memberB, effectiveSplitPctA);
    }
    return computeSavingsByMember(goalMovements, memberA, memberB, effectiveSplitPctA);
  }, [
    isSavingsAccountActive,
    savingsAccountState.movementsSinceReference,
    goalMovements,
    memberA,
    memberB,
    effectiveSplitPctA,
  ]);

  const donutSlices = useMemo(() => {
    if (isSavingsAccountActive) {
      const slices = savingsAccountState.goalAllocations.map((ga) => ({
        label: ga.goal.name,
        value: ga.allocatedAmount,
        color: ga.goal.color || '#0E5A64',
      }));
      if (savingsAccountState.unassignedSavings > 0) {
        slices.push({
          label: 'Ahorro sin asignar',
          value: savingsAccountState.unassignedSavings,
          color: '#64748B',
        });
      }
      return slices;
    }
    return goalsProgress.map((gp) => ({
      label: gp.goal.name,
      value: gp.savedAmount,
      color: gp.goal.color || '#0E5A64',
    }));
  }, [
    isSavingsAccountActive,
    savingsAccountState.goalAllocations,
    savingsAccountState.unassignedSavings,
    goalsProgress,
  ]);

  const handleSaveSavingsOpeningBalance = async (
    opening: { amount: number; referenceDate: string; sameDayPolicy: AccountSameDayPolicy } | null
  ) => {
    if (!householdId || !currentUserProfile) return;
    try {
      await repo.saveSavingsAccountOpeningBalance(householdId, opening, currentUserProfile);
      showToast(
        opening === null
          ? 'Cuenta de ahorro única desactivada (histórico conservado)'
          : 'Cuenta de ahorro activada con tu saldo inicial'
      );
    } catch (err) {
      const msg = toUserFriendlyErrorMessage(
        err,
        'No se pudo guardar el saldo inicial de la Cuenta de ahorro.'
      );
      showToast(msg);
      throw new Error(msg);
    }
  };

  const handleDeleteSavingsAccountMovement = async (movementId: string) => {
    if (!householdId || !currentUserProfile) {
      throw new Error('No se ha encontrado un hogar activo.');
    }
    await repo.deleteAccountMovement(householdId, movementId, currentUserProfile);
    showToast('Movimiento eliminado');
  };

  const handleMoveGoalPriority = async (goalId: string, direction: 'up' | 'down') => {
    if (!householdId || !currentUserProfile) return;
    const currentOrder = savingsAccountState.goalAllocations.map((ga) => ga.goal.id);
    const idx = currentOrder.indexOf(goalId);
    if (idx < 0) return;
    const nextIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= currentOrder.length) return;
    const reordered = [...currentOrder];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, moved);
    const currentMonthlyAmount = household?.habitualSavingsPlan?.monthlyAmount ?? 0;
    try {
      await repo.saveHabitualSavingsPlan(
        householdId,
        {
          monthlyAmount: currentMonthlyAmount,
          priorityGoalIds: reordered,
        },
        currentUserProfile
      );
      showToast('Orden de prioridad actualizado (sin cambiar el saldo ni los movimientos)');
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo actualizar la prioridad.'));
    }
  };

  const openMovementModal = (
    goal: SavingsGoal,
    direction: 'add' | 'withdraw',
    initialAmount = '',
    initialNote = '',
    initialDate = todayISO
  ) => {
    if (isSavingsAccountActive) {
      openContributionModal({
        initialDestination: 'ahorro',
        initialKind: direction === 'withdraw' ? 'retirada' : 'aportacion',
        initialDate,
      });
      return;
    }
    setMoveGoal(goal);
    setMoveDirection(direction);
    setMoveAmount(initialAmount);
    setMoveBy(currentUserProfile?.uid || memberA?.uid || '');
    setMoveNote(initialNote);
    setMoveDate(initialDate);
  };

  const handleContributePending = (
    goal: SavingsGoal,
    pendingAmount: number,
    targetMonthKey = planMonthKey
  ) => {
    const safeDay = String(Math.min(28, Number(todayISO.slice(8, 10)) || 1)).padStart(2, '0');
    const targetDate =
      targetMonthKey === currentMonthKey ? todayISO : `${targetMonthKey}-${safeDay}`;
    if (isSavingsAccountActive) {
      openContributionModal({
        initialDestination: 'ahorro',
        initialKind: 'aportacion',
        initialDate: targetDate,
      });
      return;
    }
    openMovementModal(
      goal,
      'add',
      formatDecimalInputES(pendingAmount),
      `Plan de ahorro ${formatMonthLabelES(targetMonthKey)}`,
      targetDate
    );
  };

  const handleSaveSavingsPlan = async (payload: {
    monthKey: string;
    targetAmount: number;
    allocations: SavingsPlanAllocation[];
    adjustmentKind?: SavingsPlanAdjustmentKind;
    extraAmount?: number;
  }) => {
    if (!householdId || !currentUserProfile) {
      throw new Error('No se ha encontrado un hogar activo para guardar el plan.');
    }
    try {
      await repo.saveSavingsPlan(householdId, payload, currentUserProfile);
      showToast(
        payload.adjustmentKind === 'extra'
          ? `Ahorro extra de ${formatMonthLabelES(payload.monthKey)} guardado (no registra aportaciones)`
          : `Plan de ahorro de ${formatMonthLabelES(payload.monthKey)} guardado (no registra aportaciones)`
      );
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo guardar el plan de ahorro mensual.'));
      throw err;
    }
  };

  const handleDeleteSavingsPlan = async (monthKey: string) => {
    if (!householdId || !currentUserProfile) {
      throw new Error('No se ha encontrado un hogar activo.');
    }
    try {
      await repo.deleteSavingsPlan(householdId, monthKey, currentUserProfile);
      showToast(
        household?.habitualSavingsPlan && household.habitualSavingsPlan.monthlyAmount > 0
          ? `${formatMonthLabelES(monthKey)} vuelve al plan habitual`
          : `Plan de ahorro de ${formatMonthLabelES(monthKey)} eliminado`
      );
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo quitar el ajuste de este mes.'));
      throw err;
    }
  };

  const handleSaveHabitualPlan = async (
    plan: { monthlyAmount: number; priorityGoalIds: string[] } | null
  ) => {
    if (!householdId || !currentUserProfile) {
      throw new Error('No se ha encontrado un hogar activo.');
    }
    try {
      await repo.saveHabitualSavingsPlan(householdId, plan, currentUserProfile);
      showToast(
        plan
          ? `Plan habitual guardado (${formatEUR(plan.monthlyAmount)}/mes · no registra aportaciones)`
          : 'Plan habitual eliminado'
      );
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo guardar el plan habitual de ahorro.'));
      throw err;
    }
  };

  const handleOpenPlanEditorFromHeader = () => {
    setPlanEditorOpen(true);
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => {
      document.getElementById('savings-plan-section')?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      });
    }, 60);
  };

  const handleOpenMensualFromContributions = () => {
    setSelectedMonthKey(planMonthKey);
    setActiveTab('mensual');
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveGoal || !householdId || !currentUserProfile) return;
    const rawAmt = Number(moveAmount.replace(',', '.'));
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) return;
    const signed =
      moveDirection === 'add'
        ? Math.round(rawAmt * 100) / 100
        : -Math.round(rawAmt * 100) / 100;

    const currentProg = computeGoalProgress(moveGoal, goalMovements, todayISO);
    const willComplete =
      !currentProg.isCompleted &&
      moveGoal.targetAmount > 0 &&
      currentProg.savedAmount + signed >= moveGoal.targetAmount;

    try {
      await repo.addGoalMovement(
        householdId,
        {
          goalId: moveGoal.id,
          amount: signed,
          by: moveBy || currentUserProfile.uid,
          date: /^\d{4}-\d{2}-\d{2}$/.test(moveDate) ? moveDate : todayISO,
          note: moveNote.trim(),
        },
        moveGoal.name,
        currentUserProfile
      );

      const completedName = moveGoal.name;
      setMoveGoal(null);
      if (willComplete) {
        setCelebratedGoalName(completedName);
        window.setTimeout(() => setCelebratedGoalName(null), 5000);
      } else {
        showToast(signed > 0 ? 'Aportación guardada' : 'Retirada guardada');
      }
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo registrar el movimiento de ahorro.'));
    }
  };

  const openGoalEditor = (goal: SavingsGoal | null) => {
    setEditingGoal(goal);
    setGoalName(goal?.name ?? '');
    setGoalTarget(goal ? String(goal.targetAmount) : '');
    setGoalDate(goal?.targetDate ?? '');
    setGoalType(goal?.type ?? 'custom');
    setGoalColor(goal?.color ?? '#0E5A64');
    setGoalModalOpen(true);
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!householdId || !currentUserProfile) return;
    const target = Math.max(0, Number(goalTarget.replace(',', '.')) || 0);
    try {
      await repo.upsertGoal(
        householdId,
        {
          id: editingGoal?.id,
          name: goalName.trim(),
          icon: editingGoal?.icon ?? 'piggy-bank',
          color: goalColor,
          targetAmount: Math.round(target * 100) / 100,
          targetDate: goalDate,
          type: goalType,
          archived: false,
        },
        currentUserProfile
      );
      setGoalModalOpen(false);
      showToast('Meta de ahorro guardada');
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo guardar la meta de ahorro.'));
    }
  };

  const applyEmergencyTarget = async (amount: number) => {
    if (!householdId || !currentUserProfile || !emergencyGoal) return;
    try {
      await repo.upsertGoal(
        householdId,
        {
          ...emergencyGoal,
          targetAmount: amount,
        },
        currentUserProfile
      );
      showToast(`Colchón de emergencia actualizado a ${formatEUR(amount)}`);
    } catch (err) {
      showToast(toUserFriendlyErrorMessage(err, 'No se pudo actualizar el colchón de emergencia.'));
    }
  };

  const handleExportCSV = () => {
    if (isSavingsAccountActive) {
      const savingsRows = accountMovements
        .filter((m) => m.account === 'ahorro')
        .map((m) => [
          formatDateES(m.date),
          m.kind === 'retirada' ? 'Retirada' : 'Aportación',
          m.contributorOrigin === 'other'
            ? 'Otros'
            : members.find((mb) => mb.uid === m.contributorUid)?.displayName?.split(' ')[0] ||
              m.contributorUid,
          m.note,
          m.kind === 'retirada' ? -Math.abs(m.amount) : Math.abs(m.amount),
        ]);
      const csv = generateSpanishCSV(
        ['Fecha', 'Tipo', 'Origen', 'Nota', 'Importe (€)'],
        savingsRows
      );
      downloadTextFile(`nido-cuenta-ahorro-${todayISO}.csv`, csv, 'text/csv;charset=utf-8;');
      showToast('CSV de Cuenta de ahorro descargado');
      return;
    }
    const csv = generateSpanishCSV(
      ['Fecha', 'Meta', 'Persona', 'Nota', 'Importe (€)'],
      goalMovements.map((m) => [
        formatDateES(m.date),
        goals.find((g) => g.id === m.goalId)?.name || 'Meta',
        members.find((mb) => mb.uid === m.by)?.displayName?.split(' ')[0] || m.by,
        m.note,
        m.amount,
      ])
    );
    downloadTextFile(`nido-ahorros-${todayISO}.csv`, csv, 'text/csv;charset=utf-8;');
    showToast('CSV de ahorros descargado');
  };

  const handleExportPDF = async () => {
    if (!household || exportingPdf) return;
    setExportingPdf(true);
    setPdfExportError(null);
    try {
      await loadAndExportNidoPDF({
        scope: 'ahorros',
        household,
        members,
        fromDate: todayISO.slice(0, 4) + '-01-01',
        toDate: todayISO,
        transactions: [],
        initialCosts: [],
        items: [],
        goals,
        goalMovements,
      });
      showToast('PDF de ahorros descargado');
    } catch (err) {
      setPdfExportError(
        toUserFriendlyErrorMessage(
          err,
          'No se pudo cargar el módulo PDF. Comprueba tu conexión e inténtalo de nuevo.'
        )
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const movementModal = moveGoal && (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-modal-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <h2 id="move-modal-title" className="font-display text-lg font-bold">
          {moveDirection === 'add' ? 'Aportar a' : 'Retirar de'} {moveGoal.name}
        </h2>
        <form onSubmit={handleSaveMovement} className="space-y-4">
          <div>
            <label htmlFor="move-amount" className="block text-xs font-medium mb-1">
              Importe (€)
            </label>
            <input
              id="move-amount"
              type="text"
              inputMode="decimal"
              required
              autoFocus
              value={moveAmount}
              onChange={(e) => setMoveAmount(e.target.value)}
              placeholder="100,00"
              className="w-full min-h-[50px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-2xl font-bold"
            />
          </div>

          <div>
            <span className="block text-xs font-medium mb-1.5">Quién</span>
            <div className="grid grid-cols-2 gap-2">
              {memberA && (
                <button
                  type="button"
                  onClick={() => setMoveBy(memberA.uid)}
                  className={`min-h-[48px] px-3 rounded-xl text-sm font-semibold border transition-colors truncate ${
                    moveBy === memberA.uid
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {memberA.displayName}
                </button>
              )}
              {memberB && (
                <button
                  type="button"
                  onClick={() => setMoveBy(memberB.uid)}
                  className={`min-h-[48px] px-3 rounded-xl text-sm font-semibold border transition-colors truncate ${
                    moveBy === memberB.uid
                      ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {memberB.displayName}
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="move-note" className="block text-xs font-medium mb-1">
              Nota (opcional)
            </label>
            <input
              id="move-note"
              type="text"
              maxLength={240}
              value={moveNote}
              onChange={(e) => setMoveNote(e.target.value)}
              placeholder="Ej. Ahorro de este mes"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          {moveDate !== todayISO && (
            <div>
              <label htmlFor="move-date" className="block text-xs font-medium mb-1">
                Fecha de la aportación
              </label>
              <input
                id="move-date"
                type="date"
                required
                value={moveDate}
                onChange={(e) => setMoveDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMoveGoal(null)}
              className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[46px] px-5 rounded-xl bg-[#0E5A64] text-white text-sm font-semibold"
            >
              Confirmar
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  // ─── MODO SENCILLO: CUENTA DE AHORRO + METAS ───────────────────────────────
  if (uiMode === 'sencillo') {
    return (
      <div className="space-y-4 max-w-2xl mx-auto">
        <header className="space-y-0.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">Ahorros</h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Saldo compartido, metas y plan mensual.
          </p>
        </header>

        <div
          role="tablist"
          aria-label="Secciones de Ahorros"
          className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={savingsSubTab !== 'plan'}
            onClick={() => setSavingsSubTab('metas')}
            className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
              savingsSubTab !== 'plan'
                ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Cuenta y metas ({activeGoals.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={savingsSubTab === 'plan'}
            onClick={() => setSavingsSubTab('plan')}
            className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
              savingsSubTab === 'plan'
                ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Plan mensual
          </button>
        </div>

        {celebratedGoalName && (
          <div
            role="status"
            className="rounded-2xl bg-[#15803D] text-white p-4 flex items-center gap-3 shadow-md"
          >
            <Sparkles className="w-6 h-6 shrink-0" />
            <div>
              <p className="font-display font-bold text-base">
                ¡Meta «{celebratedGoalName}» completada!
              </p>
              <p className="text-xs text-white/90">Habéis llegado al objetivo.</p>
            </div>
          </div>
        )}

        {savingsSubTab === 'plan' ? (
          <div className="space-y-4">
            <MonthlySavingsPlanSection
              uiMode="sencillo"
              planMonthKey={planMonthKey}
              onChangeMonthKey={setPlanMonthKey}
              goals={goals}
              goalsLoaded={goalsLoaded}
              goalMovements={effectivePlanMovements}
              savingsPlans={savingsPlans}
              savingsPlansLoading={savingsPlansLoading}
              savingsPlansError={savingsPlansError}
              habitualPlan={household?.habitualSavingsPlan}
              evaluation={planEvaluation}
              effectivePlan={resolvedMonthPlan.plan}
              effectiveSplitPctA={effectiveSplitPctA}
              shortNameA={shortNameA}
              shortNameB={shortNameB}
              hasPartner={hasPartner}
              savingsCapacityRef={savingsCapacity?.capacity ?? 0}
              hasIncomeConfigured={Boolean(savingsCapacity?.hasIncomeConfigured)}
              editorOpen={planEditorOpen}
              onSetEditorOpen={setPlanEditorOpen}
              onSavePlan={handleSaveSavingsPlan}
              onDeletePlan={handleDeleteSavingsPlan}
              onSaveHabitualPlan={handleSaveHabitualPlan}
              onContributePending={handleContributePending}
            />

            {totalMonthlySuggested > 0 && (
              <section
                aria-label="Resumen de aportaciones mensuales"
                className={`rounded-2xl border p-4 text-xs sm:text-sm flex items-start gap-2.5 ${
                  suggestionsExceedCapacity
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                    : 'bg-white dark:bg-[#132025] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {suggestionsExceedCapacity && (
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                )}
                <p className="tabular-nums">
                  {suggestionsExceedCapacity && savingsCapacity
                    ? savingsCapacity.capacity > 0
                      ? `Las metas con fecha suman ${formatEUR(totalMonthlySuggested)}/mes y superan lo que os sobra al mes (${formatEUR(savingsCapacity.capacity)}).`
                      : `Las metas con fecha suman ${formatEUR(totalMonthlySuggested)}/mes, pero este mes vais justos.`
                    : `Para cumplir vuestras fechas objetivo haría falta apartar ${formatEUR(totalMonthlySuggested)}/mes.`}
                </p>
              </section>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <SavingsAccountCard
              state={savingsAccountState}
              plannedMonthAmount={planEvaluation.targetAmount}
              monthLabel={formatMonthLabelES(planMonthKey)}
              uiMode="sencillo"
              shortNameA={shortNameA}
              shortNameB={shortNameB}
              hasPartner={hasPartner}
              goals={goals}
              goalMovements={goalMovements}
              accountMovements={accountMovements}
              habitualPlan={household?.habitualSavingsPlan}
              savingsPlans={savingsPlans}
              closedMonthKeys={closedMonthKeys}
              memberLabel={memberLabel}
              onSaveOpeningBalance={handleSaveSavingsOpeningBalance}
              onEditAccountMovement={(movement) =>
                openContributionModal({ editingMovement: movement })
              }
              onDeleteAccountMovement={handleDeleteSavingsAccountMovement}
              onOpenDeposit={() =>
                openContributionModal({ initialDestination: 'ahorro', initialKind: 'aportacion' })
              }
              onOpenWithdraw={() =>
                openContributionModal({ initialDestination: 'ahorro', initialKind: 'retirada' })
              }
            />

            {/* Goal Cards */}
            {activeGoals.length === 0 ? (
              <div className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
                <p className="text-base font-bold">No tenéis metas de ahorro todavía</p>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Cambia al Modo Avanzado desde tu perfil arriba a la derecha para crear vuestras metas.
                </p>
              </div>
            ) : isSavingsAccountActive ? (
              <div className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 px-1">
                  Reparto automático del saldo según vuestro orden de prioridad.
            </p>
            {savingsAccountState.goalAllocations.map((ga) => (
              <article
                key={ga.goal.id}
                data-testid={`goal-card-${ga.goal.id}`}
                className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        #{ga.priority + 1}
                      </span>
                      <h2 className="font-display text-lg font-bold">{ga.goal.name}</h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {ga.isCompleted
                        ? 'Cubierta con el saldo actual'
                        : ga.remainingToTarget > 0
                          ? `Faltan ${formatEUR(ga.remainingToTarget)} para completar`
                          : GOAL_TYPE_LABELS[ga.goal.type]}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      data-testid={`goal-allocated-${ga.goal.id}`}
                      className="font-display text-xl font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]"
                    >
                      {formatEUR(ga.allocatedAmount)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Asignado con el saldo
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700 ease-out"
                      style={{
                        width: `${ga.pct}%`,
                        backgroundColor: ga.isCompleted ? '#15803D' : ga.goal.color || '#0E5A64',
                      }}
                    />
                  </div>
                  {ga.hasTargetAmount && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatEUR(ga.allocatedAmount)} / {formatEUR(ga.targetAmount)}
                    </p>
                  )}
                </div>
              </article>
            ))}

            {savingsAccountState.unassignedSavings > 0 && (
              <article
                data-testid="unassigned-savings-card"
                className="rounded-3xl bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/12 border border-[#0E5A64]/25 p-5 flex items-center justify-between gap-3"
              >
                <div>
                  <h2 className="font-display text-base font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
                    Ahorro sin asignar
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Todas vuestras metas activas están cubiertas con el saldo actual.
                  </p>
                </div>
                <p className="font-display text-xl font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4] shrink-0">
                  {formatEUR(savingsAccountState.unassignedSavings)}
                </p>
              </article>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {goalsProgress.map(({ goal, savedAmount, pct, remaining, monthlyNeeded, isCompleted }) => {
              const planRow = planEvaluation.rowsByGoalId.get(goal.id);
              const showPlanStrip = Boolean(
                planRow && (planRow.plannedAmount > 0 || planRow.withdrawnAmount > 0)
              );
              return (
                <article
                  key={goal.id}
                  data-testid={`goal-card-${goal.id}`}
                  className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-display text-lg font-bold">{goal.name}</h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {isCompleted
                          ? 'Objetivo conseguido'
                          : remaining > 0
                            ? `Faltan ${formatEUR(remaining)}`
                            : GOAL_TYPE_LABELS[goal.type]}
                      </p>
                    </div>
                    <p className="font-display text-xl font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]">
                      {formatEUR(savedAmount)}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-700 ease-out"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: isCompleted ? '#15803D' : goal.color || '#0E5A64',
                        }}
                      />
                    </div>
                    {goal.targetAmount > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Objetivo: {formatEUR(goal.targetAmount)}
                      </p>
                    )}
                    {!isCompleted && monthlyNeeded !== null && (
                      <p className="text-xs font-medium text-[#0E5A64] dark:text-[#5EEAD4] tabular-nums">
                        Sugerencia: {formatEUR(monthlyNeeded)}/mes
                      </p>
                    )}
                  </div>

                  {showPlanStrip && planRow && (
                    <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 space-y-1 text-xs">
                      <p className="font-semibold text-slate-700 dark:text-slate-200">
                        Plan de {formatMonthLabelES(planMonthKey)}
                      </p>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums text-slate-600 dark:text-slate-300">
                        <span>
                          Planificado: <strong>{formatEUR(planRow.plannedAmount)}</strong>
                        </span>
                        <span>
                          Aportado:{' '}
                          <strong className="text-[#15803D] dark:text-[#4ADE80]">
                            {formatEUR(planRow.contributedAmount)}
                          </strong>
                        </span>
                        <span>
                          Pendiente de aportar:{' '}
                          <strong className="text-[#0E5A64] dark:text-[#5EEAD4]">
                            {formatEUR(planRow.pendingAmount)}
                          </strong>
                        </span>
                      </div>
                      {planRow.excessAmount > 0 && (
                        <p className="text-[11px] font-semibold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                          Exceso sobre el plan: +{formatEUR(planRow.excessAmount)}
                        </p>
                      )}
                      {planRow.withdrawnAmount > 0 && (
                        <p className="text-[11px] font-semibold text-[#B42318] dark:text-[#FCA5A5] tabular-nums">
                          Retirado en el mes (aparte): {formatEUR(planRow.withdrawnAmount)}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-2 pt-1">
                    {planRow && planRow.pendingAmount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleContributePending(goal, planRow.pendingAmount)}
                        className="w-full min-h-[46px] px-4 rounded-2xl bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4] border border-[#0E5A64]/25 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5"
                      >
                        <ArrowUpCircle className="w-4 h-4" />
                        <span>Aportar pendiente ({formatEUR(planRow.pendingAmount)})</span>
                      </button>
                    )}
                    {!isCompleted && monthlyNeeded !== null && (!planRow || planRow.pendingAmount <= 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          openMovementModal(
                            goal,
                            'add',
                            formatDecimalInputES(monthlyNeeded),
                            'Aportación mensual sugerida'
                          )
                        }
                        className="w-full min-h-[46px] px-4 rounded-2xl bg-[#15803D]/12 text-[#15803D] dark:text-[#4ADE80] border border-[#15803D]/25 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>Aportar lo sugerido ({formatEUR(monthlyNeeded)})</span>
                      </button>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => openMovementModal(goal, 'add')}
                        className="min-h-[48px] px-4 rounded-2xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                      >
                        <ArrowUpCircle className="w-5 h-5" />
                        <span>Aportar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openMovementModal(goal, 'withdraw')}
                        className="min-h-[48px] px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-sm font-bold flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <ArrowDownCircle className="w-5 h-5" />
                        <span>Retirar</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
          </div>
        )}

        {movementModal}
      </div>
    );
  }

  // ─── MODO AVANZADO ──────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
            Ahorros y metas
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Cuenta compartida, objetivos por prioridad y plan mensual.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025] text-xs font-semibold flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportPDF()}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>{exportingPdf ? 'PDF...' : 'PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => openGoalEditor(null)}
            className="min-h-[42px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Nueva meta</span>
          </button>
        </div>
      </div>

      {/* 3 clean sub-tabs for Avanzado */}
      <div
        role="tablist"
        aria-label="Secciones de Ahorros"
        className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
      >
        {(
          [
            { id: 'metas', label: `Cuenta y metas (${activeGoals.length})` },
            { id: 'plan', label: 'Plan mensual' },
            { id: 'historial', label: `Historial (${goalMovements.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={savingsSubTab === tab.id}
            onClick={() => setSavingsSubTab(tab.id)}
            className={`min-h-[42px] px-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors truncate ${
              savingsSubTab === tab.id
                ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {pdfExportError && (
        <div
          role="alert"
          className="rounded-xl bg-[#B42318]/10 text-[#B42318] dark:text-[#FCA5A5] px-4 py-3 text-xs font-medium flex flex-wrap items-center justify-between gap-2"
        >
          <span>{pdfExportError}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportPDF()}
              className="min-h-[44px] px-3 rounded-lg bg-[#0E5A64] text-white font-semibold disabled:opacity-50"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => setPdfExportError(null)}
              className="min-h-[44px] px-2.5 rounded-lg border border-current/30 font-semibold"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {celebratedGoalName && (
        <div
          role="status"
          className="rounded-2xl bg-[#15803D] text-white p-4 flex items-center gap-3 shadow-md"
        >
          <Sparkles className="w-6 h-6 shrink-0" />
          <div>
            <p className="font-display font-bold text-base">
              ¡Meta «{celebratedGoalName}» completada!
            </p>
            <p className="text-xs text-white/90">Habéis alcanzado el 100 % del objetivo previsto.</p>
          </div>
        </div>
      )}

      {/* SUB-TAB PLAN */}
      {savingsSubTab === 'plan' && (
        <div className="space-y-4">
          <MonthlySavingsPlanSection
            uiMode="avanzado"
            planMonthKey={planMonthKey}
            onChangeMonthKey={setPlanMonthKey}
            goals={goals}
            goalsLoaded={goalsLoaded}
            goalMovements={effectivePlanMovements}
            savingsPlans={savingsPlans}
            savingsPlansLoading={savingsPlansLoading}
            savingsPlansError={savingsPlansError}
            habitualPlan={household?.habitualSavingsPlan}
            evaluation={planEvaluation}
            effectivePlan={resolvedMonthPlan.plan}
            effectiveSplitPctA={effectiveSplitPctA}
            shortNameA={shortNameA}
            shortNameB={shortNameB}
            hasPartner={hasPartner}
            savingsCapacityRef={savingsCapacity?.capacity ?? 0}
            hasIncomeConfigured={Boolean(savingsCapacity?.hasIncomeConfigured)}
            editorOpen={planEditorOpen}
            onSetEditorOpen={setPlanEditorOpen}
            onSavePlan={handleSaveSavingsPlan}
            onDeletePlan={handleDeleteSavingsPlan}
            onSaveHabitualPlan={handleSaveHabitualPlan}
            onContributePending={handleContributePending}
          />

          {totalMonthlySuggested > 0 && (
            <section
              aria-label="Resumen de aportaciones mensuales"
              className={`rounded-2xl border p-4 text-xs sm:text-sm flex items-start gap-2.5 ${
                suggestionsExceedCapacity
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  : 'bg-white dark:bg-[#132025] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {suggestionsExceedCapacity && (
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              )}
              <p className="tabular-nums">
                {suggestionsExceedCapacity && savingsCapacity
                  ? savingsCapacity.capacity > 0
                    ? `Las metas con fecha suman ${formatEUR(totalMonthlySuggested)}/mes y superan vuestra capacidad mensual (${formatEUR(savingsCapacity.capacity)}).`
                    : `Las metas con fecha suman ${formatEUR(totalMonthlySuggested)}/mes, pero este mes vais justos.`
                  : `Para cumplir vuestras fechas objetivo haría falta apartar ${formatEUR(totalMonthlySuggested)}/mes.`}
              </p>
            </section>
          )}
        </div>
      )}

      {/* SUB-TAB METAS */}
      {savingsSubTab === 'metas' && (
        <div className="space-y-5">
          <SavingsAccountCard
            state={savingsAccountState}
            plannedMonthAmount={planEvaluation.targetAmount}
            monthLabel={formatMonthLabelES(planMonthKey)}
            uiMode="avanzado"
            shortNameA={shortNameA}
            shortNameB={shortNameB}
            hasPartner={hasPartner}
            goals={goals}
            goalMovements={goalMovements}
            accountMovements={accountMovements}
            habitualPlan={household?.habitualSavingsPlan}
            savingsPlans={savingsPlans}
            closedMonthKeys={closedMonthKeys}
            memberLabel={memberLabel}
            onSaveOpeningBalance={handleSaveSavingsOpeningBalance}
            onEditAccountMovement={(movement) =>
              openContributionModal({ editingMovement: movement })
            }
            onDeleteAccountMovement={handleDeleteSavingsAccountMovement}
            onOpenDeposit={() =>
              openContributionModal({ initialDestination: 'ahorro', initialKind: 'aportacion' })
            }
            onOpenWithdraw={() =>
              openContributionModal({ initialDestination: 'ahorro', initialKind: 'retirada' })
            }
            focusMovementId={pendingSavingsMovementFocusId}
            onClearFocusMovementId={clearPendingSavingsMovementFocus}
          />

          {/* Consolidated Overview + Donut + Member Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold">Reparto del ahorro total</h2>
            <span className="font-display text-xl font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4]">
              {formatEUR(totalSaved)}
            </span>
          </div>
          <DonutChart
            slices={donutSlices}
            centerLabel="Total ahorrado"
            centerValue={formatEUR(totalSaved)}
          />
        </section>

        <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h2 className="font-display text-base font-bold">Aportaciones por persona</h2>
          <div className="space-y-3">
            {memberShares.map((ms) => (
              <div key={ms.uid} className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold">{ms.displayName}</span>
                  <span className="font-mono-num font-bold">{formatEUR(ms.totalContributed)}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Aportado: {ms.actualPct}%</span>
                  <span>Reparto acordado: {ms.agreedPct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-[#0E5A64] dark:bg-[#2AA1AE] rounded-full transition-all duration-500"
                    style={{ width: `${ms.actualPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {emergencyGoal && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4]">
                <ShieldCheck className="w-4 h-4" />
                <span>Sugerencia colchón (gastos fijos activos)</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void applyEmergencyTarget(emergency3x)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
                >
                  <span className="block text-slate-500 dark:text-slate-400">3 meses</span>
                  <span className="font-mono-num text-sm">{formatEUR(emergency3x)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void applyEmergencyTarget(emergency6x)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
                >
                  <span className="block text-slate-500 dark:text-slate-400">6 meses</span>
                  <span className="font-mono-num text-sm">{formatEUR(emergency6x)}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Suggestions total vs savings capacity banner */}
      {totalMonthlySuggested > 0 && (
        <section
          aria-label="Sugerencias mensuales frente a capacidad de ahorro"
          className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm ${
            suggestionsExceedCapacity
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
              : 'bg-white dark:bg-[#132025] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {suggestionsExceedCapacity && (
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            )}
            <p className="tabular-nums">
              Suma de sugerencias mensuales:{' '}
              <strong>{formatEUR(totalMonthlySuggested)}/mes</strong>
              {savingsCapacity?.hasIncomeConfigured ? (
                <>
                  {' · '}Capacidad de ahorro: <strong>{formatEUR(savingsCapacity.capacity)}/mes</strong>
                  {suggestionsExceedCapacity
                    ? ' (las sugerencias superan la capacidad disponible; amplía fechas objetivo o revisa gastos fijos).'
                    : ' (dentro de vuestra capacidad de ahorro).'}
                </>
              ) : (
                ' · Configura vuestros ingresos en Inicio o Ajustes para comparar con la capacidad de ahorro.'
              )}
            </p>
          </div>
        </section>
      )}


      {/* Goal Cards */}
      {activeGoals.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
          <p className="text-sm font-semibold">Todavía no tenéis metas de ahorro</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Crea una meta para el colchón de emergencia o vuestro próximo viaje.
          </p>
        </div>
      ) : isSavingsAccountActive ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Las metas se llenan por orden de prioridad con el saldo disponible de la Cuenta de
              ahorro ({formatEUR(totalSaved)}). Cambiar el orden redistribuye la vista actual sin
              modificar el saldo ni crear movimientos.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {savingsAccountState.goalAllocations.map((ga, idx) => (
              <article
                key={ga.goal.id}
                data-testid={`goal-card-${ga.goal.id}`}
                className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-display text-lg font-bold flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300">
                        #{ga.priority + 1}
                      </span>
                      <span>{ga.goal.name}</span>
                      {ga.isCompleted && (
                        <span className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                          · Cubierta
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {GOAL_TYPE_LABELS[ga.goal.type]}
                      {ga.goal.targetDate ? ` · Objetivo ${formatDateES(ga.goal.targetDate)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={`Subir prioridad de ${ga.goal.name}`}
                      onClick={() => void handleMoveGoalPriority(ga.goal.id, 'up')}
                      className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === savingsAccountState.goalAllocations.length - 1}
                      aria-label={`Bajar prioridad de ${ga.goal.name}`}
                      onClick={() => void handleMoveGoalPriority(ga.goal.id, 'down')}
                      className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Editar meta ${ga.goal.name}`}
                      onClick={() => openGoalEditor(ga.goal)}
                      className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Archivar o eliminar meta ${ga.goal.name}`}
                      onClick={() => setDeleteGoalTarget(ga.goal)}
                      className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      data-testid={`goal-allocated-${ga.goal.id}`}
                      className="font-display text-2xl font-bold tabular-nums"
                    >
                      {formatEUR(ga.allocatedAmount)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      de {formatEUR(ga.targetAmount)} ({formatPctES(ga.pct)})
                    </span>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700 ease-out"
                      style={{
                        width: `${ga.pct}%`,
                        backgroundColor: ga.isCompleted ? '#15803D' : ga.goal.color || '#0E5A64',
                      }}
                    />
                  </div>
                  {ga.remainingToTarget > 0 ? (
                    <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      Asignado con el saldo actual · Faltan {formatEUR(ga.remainingToTarget)}
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                      Asignado con el saldo actual · Objetivo cubierto
                    </p>
                  )}
                </div>
              </article>
            ))}

            {savingsAccountState.unassignedSavings > 0 && (
              <article
                data-testid="unassigned-savings-card"
                className="rounded-2xl bg-[#0E5A64]/6 dark:bg-[#2AA1AE]/12 border border-[#0E5A64]/25 p-5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <h3 className="font-display text-lg font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
                    Ahorro sin asignar
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Sobrante disponible en la Cuenta de ahorro una vez cubiertas todas las metas
                    activas.
                  </p>
                </div>
                <p className="font-display text-2xl font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4]">
                  {formatEUR(savingsAccountState.unassignedSavings)}
                </p>
              </article>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goalsProgress.map(({ goal, savedAmount, pct, remaining, monthlyNeeded, isCompleted }) => {
            const planRow = planEvaluation.rowsByGoalId.get(goal.id);
            const showPlanStrip = Boolean(
              planRow && (planRow.plannedAmount > 0 || planRow.withdrawnAmount > 0)
            );
            return (
              <article
                key={goal.id}
                data-testid={`goal-card-${goal.id}`}
                className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-bold flex items-center gap-2">
                      <span>{goal.name}</span>
                      {isCompleted && (
                        <span className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                          · Completada
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {GOAL_TYPE_LABELS[goal.type]}
                      {goal.targetDate ? ` · Objetivo ${formatDateES(goal.targetDate)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Editar meta ${goal.name}`}
                      onClick={() => openGoalEditor(goal)}
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Archivar o eliminar meta ${goal.name}`}
                      onClick={() => setDeleteGoalTarget(goal)}
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="font-display text-2xl font-bold tabular-nums">
                      {formatEUR(savedAmount)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      de {formatEUR(goal.targetAmount)} ({formatPctES(pct)})
                    </span>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700 ease-out"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: isCompleted ? '#15803D' : goal.color || '#0E5A64',
                      }}
                    />
                  </div>
                  {remaining > 0 ? (
                    <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      Faltan {formatEUR(remaining)}
                      {monthlyNeeded !== null ? ` → Sugerido: ${formatEUR(monthlyNeeded)}/mes` : ''}
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                      Objetivo alcanzado
                    </p>
                  )}
                </div>

                {showPlanStrip && planRow && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2 space-y-1 text-xs">
                    <p className="font-semibold text-slate-700 dark:text-slate-200">
                      Plan de {formatMonthLabelES(planMonthKey)}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums text-slate-600 dark:text-slate-300">
                      <span>
                        Planificado: <strong>{formatEUR(planRow.plannedAmount)}</strong>
                      </span>
                      <span>
                        Aportado:{' '}
                        <strong className="text-[#15803D] dark:text-[#4ADE80]">
                          {formatEUR(planRow.contributedAmount)}
                        </strong>
                      </span>
                      <span>
                        Pendiente de aportar:{' '}
                        <strong className="text-[#0E5A64] dark:text-[#5EEAD4]">
                          {formatEUR(planRow.pendingAmount)}
                        </strong>
                      </span>
                    </div>
                    {planRow.excessAmount > 0 && (
                      <p className="text-[11px] font-semibold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                        Exceso sobre el plan: +{formatEUR(planRow.excessAmount)}
                      </p>
                    )}
                    {planRow.withdrawnAmount > 0 && (
                      <p className="text-[11px] font-semibold text-[#B42318] dark:text-[#FCA5A5] tabular-nums">
                        Retirado en el mes (aparte): {formatEUR(planRow.withdrawnAmount)}
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  {planRow && planRow.pendingAmount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleContributePending(goal, planRow.pendingAmount)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4] border border-[#0E5A64]/25 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#0E5A64]/18"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                      <span>Aportar pendiente ({formatEUR(planRow.pendingAmount)})</span>
                    </button>
                  )}
                  {!isCompleted && monthlyNeeded !== null && (!planRow || planRow.pendingAmount <= 0) && (
                    <button
                      type="button"
                      onClick={() =>
                        openMovementModal(
                          goal,
                          'add',
                          formatDecimalInputES(monthlyNeeded),
                          'Aportación mensual sugerida'
                        )
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#15803D]/12 text-[#15803D] dark:text-[#4ADE80] border border-[#15803D]/25 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#15803D]/18"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Aportar lo sugerido ({formatEUR(monthlyNeeded)})</span>
                    </button>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openMovementModal(goal, 'add')}
                      className="min-h-[44px] px-3 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      <span>Aportar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openMovementModal(goal, 'withdraw')}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <ArrowDownCircle className="w-4 h-4" />
                      <span>Retirar</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Archived Goals (Modo Avanzado) */}
      {archivedGoals.length > 0 && (
        <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            <Archive className="w-4 h-4" />
            <h2 className="font-display text-sm font-bold">
              Metas archivadas ({archivedGoals.length})
            </h2>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {archivedGoals.map((ag) => {
              const prog = computeGoalProgress(ag, goalMovements, todayISO);
              return (
                <li
                  key={ag.id}
                  className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                >
                  <div>
                    <p className="font-semibold">{ag.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Acumulado: {formatEUR(prog.savedAmount)} de {formatEUR(ag.targetAmount)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!householdId || !currentUserProfile) return;
                        try {
                          await repo.upsertGoal(
                            householdId,
                            { ...ag, archived: false },
                            currentUserProfile
                          );
                          showToast(`Meta "${ag.name}" reactivada`);
                        } catch (err) {
                          showToast(toUserFriendlyErrorMessage(err, 'No se pudo reactivar la meta.'));
                        }
                      }}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reactivar</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Borrar definitivamente ${ag.name}`}
                      onClick={() => setDeleteGoalTarget(ag)}
                      className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
        </div>
      )}

      {/* SUB-TAB HISTORIAL: Recent Goal Movements Table (with ConfirmDialog on delete) */}
      {savingsSubTab === 'historial' && (
      <section className="rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-bold">
            {isSavingsAccountActive
              ? `Histórico anterior por metas (${goalMovements.length})`
              : `Historial de movimientos (${goalMovements.length})`}
          </h2>
          {isSavingsAccountActive && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Consulta histórica previa a la Cuenta de ahorro. Los movimientos actuales están en «Cuenta y metas».
            </p>
          )}
        </div>
        {goalMovements.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Todavía no hay movimientos por metas registrados.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Fecha</th>
                  <th className="py-2 pr-3 font-semibold">Meta</th>
                  <th className="py-2 pr-3 font-semibold">Persona</th>
                  <th className="py-2 pr-3 font-semibold">Nota</th>
                  <th className="py-2 pr-3 font-semibold text-right">Importe</th>
                  <th className="py-2 font-semibold text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {goalMovements.slice(0, 20).map((m) => {
                  const goalNameForMov = goals.find((g) => g.id === m.goalId)?.name || 'Meta';
                  const personName =
                    members.find((mb) => mb.uid === m.by)?.displayName?.split(' ')[0] || m.by;
                  return (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                        {formatDateES(m.date)}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">{goalNameForMov}</td>
                      <td className="py-2.5 pr-3">{personName}</td>
                      <td className="py-2.5 pr-3 text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                        {m.note || '—'}
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right font-mono-num font-bold whitespace-nowrap ${
                          m.amount >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B42318] dark:text-[#FCA5A5]'
                        }`}
                      >
                        {m.amount >= 0 ? `+${formatEUR(m.amount)}` : formatEUR(m.amount)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          aria-label={`Eliminar movimiento de ${goalNameForMov}`}
                          onClick={() =>
                            setDeleteMovementTarget({
                              id: m.id,
                              goalName: goalNameForMov,
                              amount: m.amount,
                            })
                          }
                          className="min-h-[44px] min-w-[44px] rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-400 hover:text-[#B42318] dark:hover:text-[#FCA5A5]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      <ConfirmDialog
        open={Boolean(deleteMovementTarget)}
        title="Eliminar movimiento"
        description={
          deleteMovementTarget
            ? `¿Seguro que quieres eliminar este movimiento de ${formatEUR(Math.abs(deleteMovementTarget.amount))} en «${deleteMovementTarget.goalName}»?`
            : ''
        }
        confirmLabel="Eliminar"
        onCancel={() => setDeleteMovementTarget(null)}
        onConfirm={async () => {
          if (!deleteMovementTarget || !householdId || !currentUserProfile) return;
          const target = deleteMovementTarget;
          setDeleteMovementTarget(null);
          try {
            await repo.deleteGoalMovement(
              householdId,
              target.id,
              target.goalName,
              currentUserProfile
            );
            showToast('Movimiento eliminado');
          } catch (err) {
            showToast(toUserFriendlyErrorMessage(err, 'No se pudo eliminar el movimiento.'));
          }
        }}
      />

      {movementModal}

      {/* Create/Edit Goal Modal */}
      {goalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="goal-modal-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 id="goal-modal-title" className="font-display text-lg font-bold">
              {editingGoal ? 'Editar meta' : 'Nueva meta de ahorro'}
            </h2>
            <form onSubmit={handleSaveGoal} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={goalName}
                  onChange={(e) => setGoalName(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Objetivo (€)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Fecha objetivo (opcional)</label>
                  <input
                    type="date"
                    value={goalDate}
                    onChange={(e) => setGoalDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Tipo</label>
                  <select
                    value={goalType}
                    onChange={(e) => setGoalType(e.target.value as GoalType)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  >
                    {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((t) => (
                      <option key={t} value={t}>
                        {GOAL_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Color</label>
                  <input
                    type="color"
                    value={goalColor}
                    onChange={(e) => setGoalColor(e.target.value)}
                    className="w-full min-h-[44px] p-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setGoalModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-[#0E5A64] text-white text-sm font-semibold"
                >
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteGoalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-goal-dialog-title"
        >
          {(() => {
            const associatedCount = goalMovements.filter(
              (m) => m.goalId === deleteGoalTarget.id
            ).length;
            const handleArchive = async () => {
              if (!householdId || !currentUserProfile) return;
              setDeletingGoal(true);
              try {
                await repo.upsertGoal(
                  householdId,
                  { ...deleteGoalTarget, archived: true },
                  currentUserProfile
                );
                setDeleteGoalTarget(null);
                showToast('Meta archivada (sus movimientos se conservan)');
              } catch (err) {
                showToast(toUserFriendlyErrorMessage(err, 'No se pudo archivar la meta.'));
              } finally {
                setDeletingGoal(false);
              }
            };
            const handleDeleteAll = async () => {
              if (!householdId || !currentUserProfile) return;
              setDeletingGoal(true);
              try {
                await repo.deleteGoalWithMovements(
                  householdId,
                  deleteGoalTarget.id,
                  deleteGoalTarget.name,
                  currentUserProfile
                );
                setDeleteGoalTarget(null);
                showToast('Meta y sus movimientos eliminados');
              } catch (err) {
                showToast(
                  toUserFriendlyErrorMessage(err, 'No se pudo eliminar la meta y sus movimientos.')
                );
              } finally {
                setDeletingGoal(false);
              }
            };

            return (
              <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                <div className="space-y-2">
                  <h2 id="delete-goal-dialog-title" className="font-display text-lg font-bold">
                    ¿Qué quieres hacer con «{deleteGoalTarget.name}»?
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {associatedCount > 0
                      ? `Esta meta tiene ${associatedCount} movimiento${associatedCount === 1 ? '' : 's'} guardado${associatedCount === 1 ? '' : 's'}. Si la archivas, conservas el historial y podrás reactivarla más adelante.`
                      : 'Si la archivas, la conservas en el historial; si la borras, desaparecerá de forma permanente.'}
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  {!deleteGoalTarget.archived && (
                    <button
                      type="button"
                      disabled={deletingGoal}
                      onClick={() => void handleArchive()}
                      className="w-full min-h-[46px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <Archive className="w-4 h-4" />
                      <span>Archivar (recomendado)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={deletingGoal}
                    onClick={() => void handleDeleteAll()}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-[#B42318] hover:bg-[#912018] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>
                      {associatedCount > 0
                        ? `Borrar con sus ${associatedCount} movimientos`
                        : 'Borrar meta definitivamente'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingGoal}
                    onClick={() => setDeleteGoalTarget(null)}
                    className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
