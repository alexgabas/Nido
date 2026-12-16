import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type DocumentData, type Timestamp } from 'firebase-admin/firestore';
import { buildHouseholdTelegramDigest } from '../src/domain/telegramAlerts';
import type {
  AccountMovement,
  CategoryBudgetLimit,
  CustomCategory,
  GoalMovement,
  Household,
  HouseholdMember,
  MonthlyBudget,
  MonthlySavingsPlan,
  RecurringExpense,
  SavingsGoal,
  Transaction,
} from '../src/types/nido';

interface AppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function toIsoString(val: unknown, fallback = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  return fallback;
}

function getTodaySpainISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function mapTransaction(id: string, d: DocumentData): Transaction {
  return {
    id,
    monthKey: String(d.monthKey ?? ''),
    concept: String(d.concept ?? ''),
    category: (d.category as Transaction['category']) ?? 'otros',
    amount: Number(d.amount) || 0,
    date: String(d.date ?? ''),
    paidBy: String(d.paidBy ?? 'cuenta_comun'),
    recurringId: typeof d.recurringId === 'string' && d.recurringId ? d.recurringId : null,
    chargeConfirmed: typeof d.chargeConfirmed === 'boolean' ? d.chargeConfirmed : undefined,
    splitPctA: Number(d.splitPctA ?? 50),
    isSettlement: Boolean(d.isSettlement),
    settlementTo: String(d.settlementTo ?? ''),
    isPrivate: Boolean(d.isPrivate),
    createdBy: String(d.createdBy ?? ''),
    notes: String(d.notes ?? ''),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

function mapRecurring(id: string, d: DocumentData): RecurringExpense {
  return {
    id,
    concept: String(d.concept ?? ''),
    category: (d.category as RecurringExpense['category']) ?? 'otros',
    amount: Number(d.amount) || 0,
    dayOfMonth: Number(d.dayOfMonth) || 1,
    frequency: (d.frequency as RecurringExpense['frequency']) ?? 'mensual',
    active: d.active !== false,
    startMonth: typeof d.startMonth === 'string' ? d.startMonth : undefined,
    skippedMonths: Array.isArray(d.skippedMonths) ? d.skippedMonths.map(String) : undefined,
    paidByDefault: String(d.paidByDefault ?? 'cuenta_comun'),
    splitOverride:
      typeof d.splitOverride === 'number' && Number.isFinite(d.splitOverride)
        ? d.splitOverride
        : null,
    splitRule: d.splitRule as RecurringExpense['splitRule'],
    renewalDate: typeof d.renewalDate === 'string' && d.renewalDate ? d.renewalDate : undefined,
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

function mapMember(id: string, d: DocumentData): HouseholdMember {
  return {
    uid: String(d.uid || id),
    displayName: String(d.displayName || 'Miembro'),
    photoURL: String(d.photoURL || ''),
    role: d.role === 'member_b' ? 'member_b' : 'member_a',
    uiMode: d.uiMode === 'sencillo' ? 'sencillo' : 'avanzado',
    joinedAt: toIsoString(d.joinedAt),
    updatedAt: toIsoString(d.updatedAt, toIsoString(d.joinedAt)),
  };
}

function mapAccountMovement(id: string, d: DocumentData): AccountMovement {
  return {
    id,
    account: d.account === 'ahorro' ? 'ahorro' : 'cuenta_comun',
    kind: d.kind === 'retirada' ? 'retirada' : 'aportacion',
    amount: Number(d.amount) || 0,
    date: String(d.date ?? ''),
    monthKey: String(d.monthKey ?? ''),
    contributorOrigin: d.contributorOrigin === 'other' ? 'other' : 'member',
    contributorUid: String(d.contributorUid ?? ''),
    recordedByUid: String(d.recordedByUid ?? ''),
    updatedByUid: typeof d.updatedByUid === 'string' ? d.updatedByUid : undefined,
    note: String(d.note ?? ''),
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
  };
}

async function sendTelegramHtmlMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Error Telegram API (${res.status}): ${errText.slice(0, 200)}`);
  }
}

async function main() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const rawChatIds = process.env.TELEGRAM_CHAT_ID?.trim() || '';
  const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';

  if (!botToken || !rawChatIds) {
    console.log('TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID no configurados; se omite ejecución.');
    return;
  }
  if (!serviceAccountRaw) {
    throw new Error(
      'Falta el secreto de cuenta de servicio Firebase (FIREBASE_SERVICE_ACCOUNT_JSON).'
    );
  }

  const appletConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const appletConfig = JSON.parse(readFileSync(appletConfigPath, 'utf8')) as AppletConfig;
  const serviceAccount = JSON.parse(serviceAccountRaw) as ServiceAccount;
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    appletConfig.projectId ||
    serviceAccount.projectId ||
    'irontrack-509315';
  const databaseId =
    process.env.FIREBASE_DATABASE_ID?.trim() || appletConfig.firestoreDatabaseId || '(default)';

  const app =
    getApps().length > 0
      ? getApps()[0]
      : initializeApp({ credential: cert(serviceAccount), projectId });

  const db = getFirestore(app, databaseId);
  const todayISO = getTodaySpainISO();
  const currentMonthKey = todayISO.slice(0, 7);
  const forceSend = process.env.FORCE_TEST_MESSAGE === 'true';
  const targetHouseholdId = process.env.NIDO_HOUSEHOLD_ID?.trim() || '';
  const appUrl = process.env.NIDO_APP_URL?.trim() || 'https://irontrack-509315.web.app/';
  const chatIds = rawChatIds
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  console.log(
    `Evaluando avisos diarios de Nido para fecha ${todayISO} (proyecto: ${projectId}, base: ${databaseId}).`
  );

  const hhDocs = targetHouseholdId
    ? [await db.collection('households').doc(targetHouseholdId).get()].filter((s) => s.exists)
    : (await db.collection('households').get()).docs;

  if (hhDocs.length === 0) {
    console.log('No se encontraron hogares en Firestore.');
    return;
  }

  let messagesSent = 0;

  for (const hhSnap of hhDocs) {
    const hhData = hhSnap.data() as Household | undefined;
    if (!hhData) continue;

    const hhRef = hhSnap.ref;
    const [
      membersSnap,
      recurringSnap,
      recentTxSnap,
      accountMovSnap,
      budgetSnap,
      catBudgetsSnap,
      categoriesSnap,
      goalsSnap,
      goalMovSnap,
      savingsPlanSnap,
    ] = await Promise.all([
      hhRef.collection('members').get(),
      hhRef.collection('recurring').get(),
      hhRef.collection('transactions').orderBy('date', 'desc').limit(300).get(),
      hhRef.collection('accountMovements').get(),
      hhRef.collection('budgets').doc(currentMonthKey).get(),
      hhRef.collection('categoryBudgets').where('monthKey', '==', currentMonthKey).get(),
      hhRef.collection('categories').get(),
      hhRef.collection('goals').get(),
      hhRef.collection('goalMovements').get(),
      hhRef.collection('savingsPlans').doc(currentMonthKey).get(),
    ]);

    const members = membersSnap.docs.map((d) => mapMember(d.id, d.data()));
    if (members.length === 0) continue;

    const recurring = recurringSnap.docs.map((d) => mapRecurring(d.id, d.data()));
    // Excluir gastos privados inmediatamente al mapear
    const sharedTransactions: Transaction[] = [];
    for (const d of recentTxSnap.docs) {
      const raw = d.data();
      if (raw.isPrivate === true) continue;
      sharedTransactions.push(mapTransaction(d.id, raw));
    }

    const accountMovements = accountMovSnap.docs.map((d) => mapAccountMovement(d.id, d.data()));

    let currentMonthBudget: MonthlyBudget | null = null;
    if (budgetSnap.exists) {
      const bData = budgetSnap.data() as MonthlyBudget;
      currentMonthBudget = { ...bData, monthKey: currentMonthKey };
    }
    if (!catBudgetsSnap.empty) {
      const baseLimits = { ...(currentMonthBudget?.limits ?? {}) };
      for (const cb of catBudgetsSnap.docs) {
        const cbData = cb.data() as CategoryBudgetLimit;
        if (cbData.categoryId && Number.isFinite(Number(cbData.limit))) {
          baseLimits[cbData.categoryId] = Number(cbData.limit);
        }
      }
      currentMonthBudget = {
        monthKey: currentMonthKey,
        limits: baseLimits,
        updatedBy: currentMonthBudget?.updatedBy ?? '',
        updatedAt: currentMonthBudget?.updatedAt ?? '',
      };
    }

    const customCategories = categoriesSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as CustomCategory
    );
    const goals = goalsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as SavingsGoal);
    const goalMovements = goalMovSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as GoalMovement
    );
    const currentMonthSavingsPlan = savingsPlanSnap.exists
      ? ({ monthKey: currentMonthKey, ...savingsPlanSnap.data() } as MonthlySavingsPlan)
      : null;

    let lastActivityISO: string | null = null;
    for (const tx of sharedTransactions) {
      if (tx.date && (!lastActivityISO || tx.date > lastActivityISO)) {
        lastActivityISO = tx.date;
      }
    }
    for (const mov of accountMovements) {
      if (mov.date && (!lastActivityISO || mov.date > lastActivityISO)) {
        lastActivityISO = mov.date;
      }
    }

    const digest = buildHouseholdTelegramDigest({
      household: hhData,
      members,
      recurring,
      transactions: sharedTransactions,
      accountMovements,
      currentMonthBudget,
      customCategories,
      goals,
      goalMovements,
      currentMonthSavingsPlan,
      todayISO,
      lastTransactionDateISO: lastActivityISO,
      forceSend,
      appUrl,
    });

    if (!digest.shouldSend) {
      console.log(`Hogar ${hhSnap.id}: sin avisos relevantes hoy.`);
      continue;
    }

    for (const chatId of chatIds) {
      await sendTelegramHtmlMessage(botToken, chatId, digest.htmlMessage);
      messagesSent += 1;
    }
    console.log(
      `Hogar ${hhSnap.id}: resumen enviado (motivos: ${digest.reasons.join(', ') || 'prueba manual'}).`
    );
  }

  console.log(`Proceso completado. Mensajes enviados: ${messagesSent}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Error ejecutando alertas de Telegram');
  process.exitCode = 1;
});
