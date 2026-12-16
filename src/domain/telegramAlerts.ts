import { buildCategoryRegistry } from './categories';
import { computeCommonAccountRadar } from './commonAccountRadar';
import {
  computeEffectiveSplitPctA,
  formatDateES,
  formatEUR,
  formatMonthLabelES,
  getUpcomingChargesWithinDays,
  getUpcomingContractRenewals,
  localDaysBetween,
  roundCents,
} from './finance';
import {
  computeMonthlyHouseholdContributions,
  evaluateMonthlySavingsPlan,
  resolveEffectiveMonthSavingsPlan,
} from './savingsPlan';
import type {
  AccountMovement,
  CustomCategory,
  GoalMovement,
  Household,
  HouseholdMember,
  MonthlyBudget,
  MonthlySavingsPlan,
  RecurringExpense,
  SavingsGoal,
  Transaction,
} from '../types/nido';

export interface TelegramDigestInput {
  household: Pick<
    Household,
    | 'name'
    | 'settings'
    | 'incomeConfig'
    | 'expenseSplitRules'
    | 'commonAccountPlannedCategories'
    | 'commonAccountManualBalance'
    | 'savingsAccountOpeningBalance'
    | 'habitualSavingsPlan'
  >;
  members: readonly HouseholdMember[];
  recurring: RecurringExpense[];
  transactions: Transaction[];
  accountMovements?: readonly AccountMovement[];
  currentMonthBudget?: MonthlyBudget | null;
  customCategories?: CustomCategory[];
  goals?: readonly SavingsGoal[];
  goalMovements?: readonly GoalMovement[];
  currentMonthSavingsPlan?: MonthlySavingsPlan | null;
  todayISO: string;
  lastTransactionDateISO?: string | null;
  forceSend?: boolean;
  appUrl?: string;
}

export interface TelegramDigestResult {
  shouldSend: boolean;
  htmlMessage: string;
  reasons: string[];
  itemCounts: {
    upcomingCharges: number;
    pendingContributions: number;
    contractRenewals: number;
    staleCsvDays: number | null;
  };
}

const RENEWAL_MILESTONE_DAYS = new Set([30, 15, 7, 3, 1, 0]);
const DEFAULT_APP_URL = 'https://irontrack-509315.web.app/';

export function escapeTelegramHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatShortMemberName(member: HouseholdMember | undefined, fallback: string): string {
  const first = member?.displayName?.trim().split(/\s+/)[0];
  return escapeTelegramHtml(first || fallback);
}

function formatDayCountdownLabel(daysUntil: number): string {
  if (daysUntil <= 0) return 'Hoy';
  if (daysUntil === 1) return 'Mañana';
  return `En ${daysUntil} días`;
}

export function buildHouseholdTelegramDigest(input: TelegramDigestInput): TelegramDigestResult {
  const {
    household,
    members,
    recurring,
    transactions,
    accountMovements = [],
    currentMonthBudget = null,
    customCategories = [],
    goals = [],
    goalMovements = [],
    currentMonthSavingsPlan = null,
    todayISO,
    lastTransactionDateISO = null,
    forceSend = false,
    appUrl = DEFAULT_APP_URL,
  } = input;

  const monthKey = todayISO.slice(0, 7);
  const dayOfMonth = Number(todayISO.slice(8, 10)) || 0;

  // Privacidad estricta: jamás leer ni filtrar gastos privados en resúmenes automáticos
  const sharedTransactions = transactions.filter((tx) => !tx.isPrivate);
  const monthSharedTransactions = sharedTransactions.filter((tx) => tx.monthKey === monthKey);

  const memberA = members.find((m) => m.role === 'member_a') ?? members[0];
  const memberB =
    members.find((m) => m.uid !== memberA?.uid && m.role === 'member_b') ??
    members.find((m) => m.uid !== memberA?.uid);

  const nameA = formatShortMemberName(memberA, 'Persona 1');
  const nameB = formatShortMemberName(memberB, 'Pareja');
  const effectiveSplitPctA = computeEffectiveSplitPctA(household.settings);

  // 1) Cobros recurrentes inminentes (0..3 días)
  const upcomingCharges = getUpcomingChargesWithinDays(recurring, todayISO, 3, sharedTransactions);

  // 2) Aportaciones previstas pendientes (días 1 al 7 del mes)
  const isContributionWindow = dayOfMonth >= 1 && dayOfMonth <= 7;
  const pendingContributionLines: string[] = [];

  if (isContributionWindow || forceSend) {
    const categoryRegistry = buildCategoryRegistry(customCategories);
    const radar = computeCommonAccountRadar(
      monthKey,
      monthSharedTransactions,
      recurring,
      effectiveSplitPctA,
      {
        todayISO,
        manualBalance: household.commonAccountManualBalance ?? null,
        budget: currentMonthBudget,
        plannedCommonCategoryIds: household.commonAccountPlannedCategories ?? undefined,
        categoryRegistry,
        expenseSplitRules: household.expenseSplitRules ?? null,
        settings: household.settings ?? null,
        incomeConfig: household.incomeConfig ?? null,
      }
    );

    const resolvedSavings = resolveEffectiveMonthSavingsPlan({
      monthKey,
      savedPlan: currentMonthSavingsPlan,
      habitualPlan: household.habitualSavingsPlan ?? null,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
    const savingsEval = evaluateMonthlySavingsPlan({
      monthKey,
      plan: resolvedSavings.plan,
      planSource: resolvedSavings.source,
      goals,
      movements: goalMovements,
      refDateISO: todayISO,
    });
    const contributions = computeMonthlyHouseholdContributions({
      monthKey,
      commonAccountRadar: radar,
      savingsEvaluation: savingsEval,
      effectiveSplitPctA,
      goalMovements,
      accountMovements,
      isSavingsAccountActive: Boolean(household.savingsAccountOpeningBalance),
      memberAUid: memberA?.uid ?? '',
      memberBUid: memberB?.uid ?? '',
    });

    if (contributions.expenses.pendingA > 0.5) {
      pendingContributionLines.push(
        `• <b>${nameA}</b> · Cuenta común: falta <b>${escapeTelegramHtml(formatEUR(contributions.expenses.pendingA))}</b>`
      );
    }
    if (memberB && contributions.expenses.pendingB > 0.5) {
      pendingContributionLines.push(
        `• <b>${nameB}</b> · Cuenta común: falta <b>${escapeTelegramHtml(formatEUR(contributions.expenses.pendingB))}</b>`
      );
    }
    if (contributions.savings.pendingA > 0.5) {
      pendingContributionLines.push(
        `• <b>${nameA}</b> · Cuenta de ahorro: falta <b>${escapeTelegramHtml(formatEUR(contributions.savings.pendingA))}</b>`
      );
    }
    if (memberB && contributions.savings.pendingB > 0.5) {
      pendingContributionLines.push(
        `• <b>${nameB}</b> · Cuenta de ahorro: falta <b>${escapeTelegramHtml(formatEUR(contributions.savings.pendingB))}</b>`
      );
    }
  }

  // 3) Renovaciones y fin de permanencia (hitos 30, 15, 7, 3, 1, 0 días; o todos si forceSend)
  const upcomingRenewals = getUpcomingContractRenewals(recurring, todayISO, 30);
  const renewalsToNotify = forceSend
    ? upcomingRenewals
    : upcomingRenewals.filter((item) => RENEWAL_MILESTONE_DAYS.has(item.daysUntil));

  // 4) Recordatorio opcional de subir CSV Revolut si han pasado >= 10 días sin movimientos registrados
  let staleCsvDays: number | null = null;
  if (lastTransactionDateISO && /^\d{4}-\d{2}-\d{2}$/.test(lastTransactionDateISO)) {
    const diff = localDaysBetween(lastTransactionDateISO, todayISO);
    if (Number.isFinite(diff) && diff >= 0) {
      staleCsvDays = diff;
    }
  }

  const reasons: string[] = [];
  if (upcomingCharges.length > 0) reasons.push('upcoming_charges');
  if (isContributionWindow && pendingContributionLines.length > 0) {
    reasons.push('pending_contributions');
  }
  if (renewalsToNotify.length > 0) reasons.push('contract_renewals');
  if (staleCsvDays !== null && staleCsvDays >= 10) reasons.push('stale_csv');

  if (reasons.length === 0 && !forceSend) {
    return {
      shouldSend: false,
      htmlMessage: '',
      reasons: [],
      itemCounts: {
        upcomingCharges: 0,
        pendingContributions: 0,
        contractRenewals: 0,
        staleCsvDays,
      },
    };
  }

  const safeHouseholdName = escapeTelegramHtml(household.name?.trim() || 'Nido');
  const sections: string[] = [];

  if (upcomingCharges.length > 0) {
    const rows = upcomingCharges.map(
      (c) =>
        `• <b>${formatDayCountdownLabel(c.daysUntil)}</b> (${escapeTelegramHtml(formatDateES(c.dueDate))}): ${escapeTelegramHtml(c.concept)} — <b>${escapeTelegramHtml(formatEUR(c.amount))}</b>`
    );
    sections.push(`💳 <b>Próximos cobros en Cuenta común</b>\n${rows.join('\n')}`);
  }

  if ((isContributionWindow || forceSend) && pendingContributionLines.length > 0) {
    sections.push(
      `🏡 <b>Aportaciones previstas (${escapeTelegramHtml(formatMonthLabelES(monthKey))})</b>\n${pendingContributionLines.join('\n')}`
    );
  }

  if (renewalsToNotify.length > 0) {
    const rows = renewalsToNotify.map(
      (r) =>
        `• <b>${formatDayCountdownLabel(r.daysUntil)}</b> (${escapeTelegramHtml(formatDateES(r.renewalDate))}): ${escapeTelegramHtml(r.concept)} (${escapeTelegramHtml(formatEUR(r.amount))})`
    );
    sections.push(`📅 <b>Renovaciones / fin de permanencia</b>\n${rows.join('\n')}`);
  }

  if (staleCsvDays !== null && staleCsvDays >= 10) {
    sections.push(
      `📄 <b>Extracto Revolut</b>\nLleváis <b>${staleCsvDays} días</b> sin movimientos nuevos: podéis subir el CSV de Revolut en 10 segundos sin duplicar nada.`
    );
  }

  const monthSpendTotal = roundCents(
    monthSharedTransactions
      .filter((tx) => !tx.isSettlement && tx.category !== 'liquidacion')
      .reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0)
  );

  if (sections.length === 0 && forceSend) {
    sections.push(
      `✅ Todo al día hoy (${escapeTelegramHtml(formatDateES(todayISO))}). No hay cobros en los próximos 3 días ni renovaciones urgentes.\nGasto compartido acumulado en ${escapeTelegramHtml(formatMonthLabelES(monthKey))}: <b>${escapeTelegramHtml(formatEUR(monthSpendTotal))}</b>.`
    );
  }

  const headerTitle =
    reasons.length === 0 && forceSend
      ? `🏠 <b>Nido · Prueba de avisos (${safeHouseholdName})</b>`
      : `🏠 <b>Nido · Resumen diario (${safeHouseholdName})</b>`;

  const htmlMessage = `${headerTitle}\n\n${sections.join('\n\n')}\n\n👉 <a href="${escapeTelegramHtml(appUrl)}">Abrir Nido</a>`;

  return {
    shouldSend: true,
    htmlMessage,
    reasons,
    itemCounts: {
      upcomingCharges: upcomingCharges.length,
      pendingContributions: pendingContributionLines.length,
      contractRenewals: renewalsToNotify.length,
      staleCsvDays,
    },
  };
}
