import {
  COMMON_ACCOUNT_ID,
  MAX_LENGTHS,
  type AccountMovement,
  type AccountMovementAccount,
  type AccountMovementOrigin,
  type AccountOpeningBalance,
  type CsvCategoryKeywords,
  type CustomCategory,
  type ExpenseCategory,
  type HouseholdMember,
  type Transaction,
} from '../types/nido';
import { isDateIncludedAfterOpening } from './accountBalances';
import {
  classifyBankRowState,
  guessStatementColumnMapping,
  parseStatementCsvLocally,
  repairUtf8Mojibake,
  type CsvBankRowState,
  type CsvStatementColumnMapping,
} from './csvBalanceReview';
import {
  matchCategoryFromKeywords,
  parseBankAmount,
  parseBankDateToISO,
  type CsvDelimiter,
} from './csvImport';
import { fromCents, roundCents, toCents } from './finance';

export type BankSyncActionKind =
  | 'expense'
  | 'contribution'
  | 'withdrawal'
  | 'confirm_scheduled'
  | 'transfer';

export type BankSyncRowStatus =
  | 'new'
  | 'already_in_nido'
  | 'paired_transfer'
  | 'pending_bank'
  | 'reverted_bank'
  | 'error';

export interface RevolutSyncMapping extends CsvStatementColumnMapping {
  startedDateIndex: number | null;
  completedDateIndex: number | null;
  isRevolutFormat: boolean;
}

export interface DetectedContributor {
  origin: AccountMovementOrigin;
  uid: string;
  cardSuffix: string | null;
  matchedBy: 'card_memory' | 'name' | 'single_member' | 'none';
}

export interface ScheduledMatchInfo {
  txId: string;
  concept: string;
  expectedAmount: number;
  expectedDate: string;
  amountDiffers: boolean;
}

export interface BankSyncRow {
  rowIndex: number;
  rawDate: string;
  rawStartedDate: string;
  rawConcept: string;
  rawAmount: string;
  rawProduct: string;
  rawState: string;
  rawType: string;
  dateISO: string | null;
  startedDateISO: string | null;
  monthKey: string | null;
  concept: string;
  signedAmount: number | null;
  absAmount: number;
  amountCents: number;
  feeAmount: number;
  runningBalance: number | null;
  productLabel: string;
  account: AccountMovementAccount;
  bankState: CsvBankRowState;
  status: BankSyncRowStatus;
  statusDetail: string | null;
  action: BankSyncActionKind;
  suggestedCategory: ExpenseCategory;
  detectedContributor: DetectedContributor;
  scheduledMatch: ScheduledMatchInfo | null;
  /** Cuando dos filas del mismo extracto forman un traspaso Actual <-> Depósito. */
  transferPairRowIndex: number | null;
  transferFrom: AccountMovementAccount | null;
  transferTo: AccountMovementAccount | null;
  appliedAlias: boolean;
  error: string | null;
}

export interface BankBalanceSnapshot {
  account: AccountMovementAccount;
  balance: number;
  dateISO: string;
  productLabel: string;
}

export interface ParsedBankSyncSummary {
  isRevolutFormat: boolean;
  delimiter: CsvDelimiter;
  headers: string[];
  mapping: RevolutSyncMapping;
  products: string[];
  rows: BankSyncRow[];
  latestBalances: Partial<Record<AccountMovementAccount, BankBalanceSnapshot>>;
  counts: {
    total: number;
    newExpenses: number;
    newContributions: number;
    newWithdrawals: number;
    confirmScheduled: number;
    transfers: number;
    alreadyInNido: number;
    pendingBank: number;
    revertedBank: number;
    errors: number;
  };
}

const CARD_MEMORY_KEY_PREFIX = 'nido_revolut_card_owners_v1_';

function normalizeText(value: string): string {
  return repairUtf8Mojibake(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isoDateToDayNumber(dateISO: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return null;
  const [y, m, d] = dateISO.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function daysBetweenISO(a: string | null, b: string | null): number {
  if (!a || !b) return 9999;
  const da = isoDateToDayNumber(a);
  const db = isoDateToDayNumber(b);
  if (da === null || db === null) return 9999;
  return Math.abs(da - db);
}

const CONCEPT_STOPWORDS = new Set([
  'pago',
  'con',
  'tarjeta',
  'transferencia',
  'recarga',
  'una',
  'desde',
  'para',
  'por',
  'del',
  'las',
  'los',
  'com',
  'eur',
  'esp',
  'google',
  'pay',
  'apple',
]);

function extractConceptTokens(text: string): string[] {
  return normalizeText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !CONCEPT_STOPWORDS.has(w));
}

function conceptsHaveOverlap(a: string, b: string): boolean {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length >= 4 && normB.includes(normA)) return true;
  if (normB.length >= 4 && normA.includes(normB)) return true;
  const tokensA = extractConceptTokens(a);
  const tokensB = new Set(extractConceptTokens(b));
  return tokensA.some((t) => tokensB.has(t));
}

export function extractCardSuffixFromConcept(concept: string): string | null {
  const m = /\*(\d{4})\b/.exec(concept);
  return m ? `*${m[1]}` : null;
}

export function loadCardOwnerMemory(householdId: string | null | undefined): Record<string, string> {
  if (!householdId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${CARD_MEMORY_KEY_PREFIX}${householdId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveCardOwnerMemory(
  householdId: string | null | undefined,
  cardSuffix: string,
  ownerUidOrOther: string
): void {
  if (!householdId || !cardSuffix || typeof window === 'undefined') return;
  try {
    const current = loadCardOwnerMemory(householdId);
    current[cardSuffix] = ownerUidOrOther;
    window.localStorage.setItem(`${CARD_MEMORY_KEY_PREFIX}${householdId}`, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

export function mapProductToAccount(
  rawProduct: string,
  fallbackAccount: AccountMovementAccount = COMMON_ACCOUNT_ID
): AccountMovementAccount {
  const norm = normalizeText(rawProduct);
  if (!norm) return fallbackAccount;
  if (
    norm.includes('deposito') ||
    norm.includes('deposit') ||
    norm.includes('ahorro') ||
    norm.includes('saving') ||
    norm.includes('pocket') ||
    norm.includes('vault') ||
    norm.includes('bolsillo') ||
    norm.includes('hucha') ||
    norm.includes('remunerad')
  ) {
    return 'ahorro';
  }
  if (
    norm.includes('actual') ||
    norm.includes('current') ||
    norm.includes('corriente') ||
    norm.includes('comun') ||
    norm.includes('joint') ||
    norm.includes('conjunt')
  ) {
    return COMMON_ACCOUNT_ID;
  }
  return fallbackAccount;
}

export function detectRevolutSyncMapping(headers: string[]): RevolutSyncMapping {
  const repaired = headers.map((h) => repairUtf8Mojibake(h));
  const base = guessStatementColumnMapping(repaired);
  const norm = repaired.map((h) => normalizeText(h));

  const startedDateIndex = norm.findIndex(
    (h) =>
      h.includes('fecha de inicio') ||
      h === 'started date' ||
      h.includes('f.operacion') ||
      h.includes('fecha operacion')
  );
  const completedDateIndex = norm.findIndex(
    (h) =>
      h.includes('fecha de finalizacion') ||
      h.includes('fecha finalizacion') ||
      h === 'completed date' ||
      h.includes('fecha valor')
  );

  const isRevolutFormat =
    base.productIndex !== null &&
    (startedDateIndex >= 0 || completedDateIndex >= 0) &&
    base.stateIndex !== null;

  // En Revolut preferimos la fecha de finalización (coincide con el rango exportado y la columna Saldo),
  // con fallback a fecha de inicio si está vacía.
  const preferredDateIndex =
    isRevolutFormat && completedDateIndex >= 0 ? completedDateIndex : base.dateIndex;

  return {
    ...base,
    dateIndex: preferredDateIndex,
    startedDateIndex: startedDateIndex >= 0 ? startedDateIndex : null,
    completedDateIndex: completedDateIndex >= 0 ? completedDateIndex : null,
    isRevolutFormat,
  };
}

function extractNameTokens(displayName: string | null | undefined): string[] {
  if (!displayName) return [];
  return normalizeText(displayName)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
}

export function detectRevolutContributor(
  concept: string,
  memberA: HouseholdMember | null | undefined,
  memberB: HouseholdMember | null | undefined,
  cardOwnerMemory: Record<string, string> = {}
): DetectedContributor {
  const cardSuffix = extractCardSuffixFromConcept(concept);
  if (cardSuffix && cardOwnerMemory[cardSuffix]) {
    const saved = cardOwnerMemory[cardSuffix];
    if (saved === 'other') {
      return { origin: 'other', uid: '', cardSuffix, matchedBy: 'card_memory' };
    }
    if (saved === memberA?.uid || saved === memberB?.uid) {
      return { origin: 'member', uid: saved, cardSuffix, matchedBy: 'card_memory' };
    }
  }

  const normConcept = normalizeText(concept);
  const tokensA = extractNameTokens(memberA?.displayName);
  const tokensB = extractNameTokens(memberB?.displayName);

  // Use word-boundary matching so short names don't falsely match unrelated words
  const countMatches = (tokens: string[]): number =>
    tokens.reduce((acc, token) => {
      const re = new RegExp(`(^|[^a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
      return acc + (re.test(normConcept) ? 1 : 0);
    }, 0);

  const scoreA = countMatches(tokensA);
  const scoreB = countMatches(tokensB);

  if (memberA && scoreA > 0 && scoreA > scoreB) {
    return { origin: 'member', uid: memberA.uid, cardSuffix, matchedBy: 'name' };
  }
  if (memberB && scoreB > 0 && scoreB > scoreA) {
    return { origin: 'member', uid: memberB.uid, cardSuffix, matchedBy: 'name' };
  }

  // Si solo hay un miembro en el hogar y es una recarga/transferencia entrante
  if (memberA && (!memberB || memberB.uid === memberA.uid)) {
    return { origin: 'member', uid: memberA.uid, cardSuffix, matchedBy: 'single_member' };
  }

  return { origin: 'other', uid: '', cardSuffix, matchedBy: 'none' };
}

export interface BuildBankSyncPlanInput {
  rawText: string;
  explicitDelimiter?: CsvDelimiter;
  hasHeader?: boolean;
  mappingOverride?: Partial<RevolutSyncMapping>;
  defaultAccount?: AccountMovementAccount;
  existingTransactions: Transaction[];
  existingAccountMovements: AccountMovement[];
  keywordsMap: CsvCategoryKeywords;
  customCategories?: CustomCategory[];
  memberA?: HouseholdMember | null;
  memberB?: HouseholdMember | null;
  cardOwnerMemory?: Record<string, string>;
  merchantAliasMemory?: Record<string, string>;
}

/**
 * Analiza un extracto CSV bancario (con soporte nativo para Revolut ES/EN) y lo cruza
 * 1 a 1 contra gastos, recibos programados y movimientos de cuenta ya existentes en Nido
 * para evitar duplicados incluso al subir extractos con fechas solapadas.
 */
export function buildBankSyncPlan(input: BuildBankSyncPlanInput): ParsedBankSyncSummary {
  const {
    rawText,
    explicitDelimiter,
    hasHeader = true,
    mappingOverride,
    defaultAccount = COMMON_ACCOUNT_ID,
    existingTransactions,
    existingAccountMovements,
    keywordsMap,
    customCategories = [],
    memberA = null,
    memberB = null,
    cardOwnerMemory = {},
    merchantAliasMemory = {},
  } = input;

  const { delimiter, matrix } = parseStatementCsvLocally(rawText, explicitDelimiter);
  if (matrix.length === 0) {
    const emptyMapping: RevolutSyncMapping = {
      dateIndex: 0,
      conceptIndex: 1,
      amountIndex: 2,
      productIndex: null,
      stateIndex: null,
      balanceIndex: null,
      feeIndex: null,
      typeIndex: null,
      directionIndex: null,
      startedDateIndex: null,
      completedDateIndex: null,
      isRevolutFormat: false,
    };
    return {
      isRevolutFormat: false,
      delimiter,
      headers: [],
      mapping: emptyMapping,
      products: [],
      rows: [],
      latestBalances: {},
      counts: {
        total: 0,
        newExpenses: 0,
        newContributions: 0,
        newWithdrawals: 0,
        confirmScheduled: 0,
        transfers: 0,
        alreadyInNido: 0,
        pendingBank: 0,
        revertedBank: 0,
        errors: 0,
      },
    };
  }

  const firstRow = matrix[0];
  const headers = hasHeader
    ? firstRow.map((h, i) => repairUtf8Mojibake(h).trim() || `Columna ${i + 1}`)
    : firstRow.map((_, i) => `Columna ${i + 1}`);
  const detectedMapping = detectRevolutSyncMapping(headers);
  const mapping: RevolutSyncMapping = {
    ...detectedMapping,
    ...mappingOverride,
  };

  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  // Conjuntos de consumo 1-a-1 para preservar multiplicidad (ej. dos cobros iguales el mismo día)
  const usedTxIds = new Set<string>();
  const usedMovIds = new Set<string>();
  const confirmedExistingTxs = existingTransactions.filter(
    (tx) => !tx.isSettlement && tx.chargeConfirmed !== false
  );
  const unconfirmedScheduledTxs = existingTransactions.filter(
    (tx) => !tx.isSettlement && tx.chargeConfirmed === false && tx.paidBy === COMMON_ACCOUNT_ID
  );

  const productsSet = new Set<string>();
  const latestBalances: Partial<Record<AccountMovementAccount, BankBalanceSnapshot>> = {};

  const rows: BankSyncRow[] = dataRows.map((cols, idx) => {
    const rawPrimaryDate = cols[mapping.dateIndex] ?? '';
    const rawStartedDate =
      mapping.startedDateIndex !== null ? (cols[mapping.startedDateIndex] ?? '') : '';
    const rawCompletedDate =
      mapping.completedDateIndex !== null ? (cols[mapping.completedDateIndex] ?? '') : '';

    const primaryDateISO = parseBankDateToISO(rawPrimaryDate);
    const startedDateISO = parseBankDateToISO(rawStartedDate) ?? primaryDateISO;
    const completedDateISO = parseBankDateToISO(rawCompletedDate);
    const dateISO = primaryDateISO ?? completedDateISO ?? startedDateISO;
    const monthKey = dateISO ? dateISO.slice(0, 7) : null;

    const rawConcept = repairUtf8Mojibake(cols[mapping.conceptIndex] ?? '').trim();
    const cleanedConcept = cleanRawBankConcept(rawConcept);
    const aliasKey = normalizeMerchantAliasKey(rawConcept);
    const aliasValue = aliasKey ? (merchantAliasMemory?.[aliasKey] ?? '').trim() : '';
    const concept = (aliasValue || cleanedConcept || rawConcept).slice(0, MAX_LENGTHS.concept);
    const appliedAlias = Boolean(aliasValue);
    const rawAmount = cols[mapping.amountIndex] ?? '';
    const signedAmount = parseBankAmount(rawAmount);
    const rawFee = mapping.feeIndex !== null ? (cols[mapping.feeIndex] ?? '') : '';
    const parsedFee = rawFee ? Math.abs(parseBankAmount(rawFee) ?? 0) : 0;

    // Si hay comisión positiva en Revolut (p. ej. cambio divisa), el impacto real de salida suma la comisión
    let effectiveSignedAmount = signedAmount;
    if (effectiveSignedAmount !== null && parsedFee > 0) {
      effectiveSignedAmount = roundCents(effectiveSignedAmount - parsedFee);
    }

    const absAmount = effectiveSignedAmount !== null ? roundCents(Math.abs(effectiveSignedAmount)) : 0;
    const amountCents = toCents(absAmount);

    const rawProduct =
      mapping.productIndex !== null ? repairUtf8Mojibake(cols[mapping.productIndex] ?? '').trim() : '';
    if (rawProduct) productsSet.add(rawProduct);
    const account = mapProductToAccount(rawProduct, defaultAccount);

    const rawState =
      mapping.stateIndex !== null ? repairUtf8Mojibake(cols[mapping.stateIndex] ?? '').trim() : '';
    const bankState = classifyBankRowState(rawState);

    const rawType =
      mapping.typeIndex !== null ? repairUtf8Mojibake(cols[mapping.typeIndex] ?? '').trim() : '';

    const rawBalance = mapping.balanceIndex !== null ? (cols[mapping.balanceIndex] ?? '') : '';
    const runningBalance = rawBalance ? parseBankAmount(rawBalance) : null;

    if (bankState === 'completed' && dateISO && runningBalance !== null) {
      const prev = latestBalances[account];
      if (!prev || dateISO >= prev.dateISO) {
        latestBalances[account] = {
          account,
          balance: runningBalance,
          dateISO,
          productLabel: rawProduct || (account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro'),
        };
      }
    }

    let error: string | null = null;
    if (!dateISO) error = 'Fecha no reconocida';
    else if (!concept) error = 'Concepto vacío';
    else if (effectiveSignedAmount === null || amountCents === 0) error = 'Importe inválido o cero';

    const suggestedCategory = matchCategoryFromKeywords(concept, keywordsMap, customCategories);
    const detectedContributor = detectRevolutContributor(
      concept,
      memberA,
      memberB,
      cardOwnerMemory
    );

    const baseRow: BankSyncRow = {
      rowIndex: idx,
      rawDate: rawPrimaryDate || rawStartedDate,
      rawStartedDate,
      rawConcept,
      rawAmount,
      rawProduct,
      rawState,
      rawType,
      dateISO,
      startedDateISO,
      monthKey,
      concept,
      signedAmount: effectiveSignedAmount,
      absAmount,
      amountCents,
      feeAmount: parsedFee,
      runningBalance,
      productLabel: rawProduct || (account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro'),
      account,
      bankState,
      status: 'new',
      statusDetail: null,
      action:
        effectiveSignedAmount !== null && effectiveSignedAmount > 0
          ? 'contribution'
          : account === 'ahorro'
            ? 'withdrawal'
            : 'expense',
      suggestedCategory,
      detectedContributor,
      scheduledMatch: null,
      transferPairRowIndex: null,
      transferFrom: null,
      transferTo: null,
      appliedAlias,
      error,
    };

    if (error) {
      return { ...baseRow, status: 'error', statusDetail: error };
    }
    if (bankState === 'pending') {
      return {
        ...baseRow,
        status: 'pending_bank',
        statusDetail: 'Pendiente en el banco (se importará cuando pase a completado)',
      };
    }
    if (bankState === 'reverted') {
      return {
        ...baseRow,
        status: 'reverted_bank',
        statusDetail: 'Movimiento revertido o anulado en el banco',
      };
    }

    // ─── Cruce 1-a-1 contra Nido ─────────────────────────────────────────────
    if (effectiveSignedAmount! < 0 && account === COMMON_ACCOUNT_ID) {
      // 1) Buscar si ya existe un gasto confirmado en Nido (exacto o tolerancia ±2 días)
      const findMatchingConfirmedTx = (): { tx: Transaction; detail: string } | null => {
        // Pase 1: fecha exacta (finalización o inicio) + mismo importe + concepto coincidente
        for (const tx of confirmedExistingTxs) {
          if (usedTxIds.has(tx.id)) continue;
          if (toCents(tx.amount) !== amountCents) continue;
          const sameDate = tx.date === dateISO || (startedDateISO !== null && tx.date === startedDateISO);
          if (sameDate && (conceptsHaveOverlap(tx.concept, concept) || conceptsHaveOverlap(tx.concept, rawConcept))) {
            return { tx, detail: 'Ya registrado en Nido' };
          }
        }
        // Pase 2: ventana ±2 días + mismo importe + concepto similar
        for (const tx of confirmedExistingTxs) {
          if (usedTxIds.has(tx.id)) continue;
          if (toCents(tx.amount) !== amountCents) continue;
          const dDiff = Math.min(daysBetweenISO(tx.date, dateISO), daysBetweenISO(tx.date, startedDateISO));
          if (dDiff <= 2 && (conceptsHaveOverlap(tx.concept, concept) || conceptsHaveOverlap(tx.concept, rawConcept))) {
            return { tx, detail: `Ya registrado en Nido (${tx.date})` };
          }
        }
        // Pase 3: mismo día exacto + mismo importe + pagado desde Cuenta común (ej. concepto resumido a mano)
        for (const tx of confirmedExistingTxs) {
          if (usedTxIds.has(tx.id)) continue;
          if (tx.paidBy !== COMMON_ACCOUNT_ID) continue;
          if (toCents(tx.amount) !== amountCents) continue;
          const sameDate = tx.date === dateISO || (startedDateISO !== null && tx.date === startedDateISO);
          if (sameDate) {
            return { tx, detail: `Ya registrado en Nido (${tx.concept})` };
          }
        }
        return null;
      };

      const matchedTx = findMatchingConfirmedTx();
      if (matchedTx) {
        usedTxIds.add(matchedTx.tx.id);
        return {
          ...baseRow,
          status: 'already_in_nido',
          statusDetail: matchedTx.detail,
        };
      }

      // 1b) Comprobar si ya existe una retirada/traspaso en accountMovements de Cuenta común
      const matchingCommonWithdrawal = existingAccountMovements.find((m) => {
        if (usedMovIds.has(m.id)) return false;
        if (m.account !== COMMON_ACCOUNT_ID || m.kind !== 'retirada') return false;
        if (toCents(m.amount) !== amountCents) return false;
        const dDiff = Math.min(daysBetweenISO(m.date, dateISO), daysBetweenISO(m.date, startedDateISO));
        return dDiff <= 2;
      });
      if (matchingCommonWithdrawal) {
        usedMovIds.add(matchingCommonWithdrawal.id);
        return {
          ...baseRow,
          status: 'already_in_nido',
          statusDetail: `Traspaso o retirada ya registrada (${matchingCommonWithdrawal.date})`,
        };
      }

      // 2) Buscar si coincide con un recibo programado pendiente de confirmar (chargeConfirmed: false)
      const findMatchingScheduledTx = (): Transaction | null => {
        // Primero importe exacto dentro de ±5 días o mismo mes
        for (const tx of unconfirmedScheduledTxs) {
          if (usedTxIds.has(tx.id)) continue;
          if (toCents(tx.amount) !== amountCents) continue;
          const dDiff = Math.min(daysBetweenISO(tx.date, dateISO), daysBetweenISO(tx.date, startedDateISO));
          if (dDiff <= 7 || (monthKey && tx.monthKey === monthKey)) {
            return tx;
          }
        }
        // Segundo: coincidencia de concepto con importe variable (±35 %, ej. luz/agua) en el mismo mes
        for (const tx of unconfirmedScheduledTxs) {
          if (usedTxIds.has(tx.id)) continue;
          if (monthKey && tx.monthKey !== monthKey) continue;
          const txCents = toCents(tx.amount);
          if (txCents <= 0) continue;
          const ratio = Math.abs(amountCents - txCents) / txCents;
          if (ratio <= 0.35 && conceptsHaveOverlap(tx.concept, concept)) {
            return tx;
          }
        }
        return null;
      };

      const matchedScheduled = findMatchingScheduledTx();
      if (matchedScheduled) {
        usedTxIds.add(matchedScheduled.id);
        const amountDiffers = toCents(matchedScheduled.amount) !== amountCents;
        return {
          ...baseRow,
          action: 'confirm_scheduled',
          status: 'new',
          statusDetail: amountDiffers
            ? `Recibo programado «${matchedScheduled.concept}» (previsto ${matchedScheduled.amount} € → real ${absAmount} €)`
            : `Confirmar recibo programado «${matchedScheduled.concept}»`,
          scheduledMatch: {
            txId: matchedScheduled.id,
            concept: matchedScheduled.concept,
            expectedAmount: matchedScheduled.amount,
            expectedDate: matchedScheduled.date,
            amountDiffers,
          },
        };
      }

      return baseRow;
    }

    // ─── Aportaciones (+) en Cuenta común / Ahorro, y Retiradas (-) en Ahorro ─
    const expectedKind = effectiveSignedAmount! > 0 ? 'aportacion' : 'retirada';
    const matchingMov = existingAccountMovements.find((m) => {
      if (usedMovIds.has(m.id)) return false;
      if (m.account !== account || m.kind !== expectedKind) return false;
      if (toCents(m.amount) !== amountCents) return false;
      const dDiff = Math.min(daysBetweenISO(m.date, dateISO), daysBetweenISO(m.date, startedDateISO));
      return dDiff <= 2;
    });

    if (matchingMov) {
      usedMovIds.add(matchingMov.id);
      return {
        ...baseRow,
        status: 'already_in_nido',
        statusDetail:
          expectedKind === 'aportacion'
            ? `Aportación ya registrada (${matchingMov.date})`
            : `Retirada ya registrada (${matchingMov.date})`,
      };
    }

    return baseRow;
  });

  // ─── Emparejar traspasos internos Actual <-> Depósito dentro del mismo CSV ─
  const pairedIndices = new Set<number>();
  for (let i = 0; i < rows.length; i += 1) {
    const outRow = rows[i];
    if (
      pairedIndices.has(i) ||
      outRow.status !== 'new' ||
      outRow.signedAmount === null ||
      outRow.signedAmount >= 0
    ) {
      continue;
    }
    const oppositeAccount: AccountMovementAccount =
      outRow.account === COMMON_ACCOUNT_ID ? 'ahorro' : COMMON_ACCOUNT_ID;

    const matchIdx = rows.findIndex((inRow, j) => {
      if (j === i || pairedIndices.has(j)) return false;
      if (inRow.status !== 'new') return false;
      if (inRow.account !== oppositeAccount) return false;
      if (inRow.signedAmount === null || inRow.signedAmount <= 0) return false;
      if (inRow.amountCents !== outRow.amountCents) return false;
      return daysBetweenISO(outRow.dateISO, inRow.dateISO) <= 1;
    });

    if (matchIdx >= 0) {
      pairedIndices.add(i);
      pairedIndices.add(matchIdx);
      rows[i] = {
        ...outRow,
        action: 'transfer',
        transferPairRowIndex: matchIdx,
        transferFrom: outRow.account,
        transferTo: oppositeAccount,
        statusDetail:
          outRow.account === COMMON_ACCOUNT_ID
            ? 'Traspaso interno: Cuenta común → Cuenta de ahorro'
            : 'Traspaso interno: Cuenta de ahorro → Cuenta común',
      };
      rows[matchIdx] = {
        ...rows[matchIdx],
        status: 'paired_transfer',
        transferPairRowIndex: i,
        statusDetail: 'Vinculado al traspaso interno (se registrará junto con su pareja)',
      };
    }
  }

  const counts = {
    total: rows.length,
    newExpenses: rows.filter((r) => r.status === 'new' && r.action === 'expense').length,
    newContributions: rows.filter((r) => r.status === 'new' && r.action === 'contribution').length,
    newWithdrawals: rows.filter((r) => r.status === 'new' && r.action === 'withdrawal').length,
    confirmScheduled: rows.filter((r) => r.status === 'new' && r.action === 'confirm_scheduled').length,
    transfers: rows.filter((r) => r.status === 'new' && r.action === 'transfer').length,
    alreadyInNido: rows.filter((r) => r.status === 'already_in_nido').length,
    pendingBank: rows.filter((r) => r.status === 'pending_bank').length,
    revertedBank: rows.filter((r) => r.status === 'reverted_bank').length,
    errors: rows.filter((r) => r.status === 'error').length,
  };

  return {
    isRevolutFormat: mapping.isRevolutFormat,
    delimiter,
    headers,
    mapping,
    products: Array.from(productsSet),
    rows,
    latestBalances,
    counts,
  };
}

export const CSV_SYNC_UPDATED_EVENT = 'nido:csv-sync-updated';

function getLastCsvSyncStorageKey(householdId?: string | null): string {
  const safeId = (householdId || 'demo').trim() || 'demo';
  return `nido_last_csv_sync_v1_${safeId}`;
}

function getMerchantAliasStorageKey(householdId?: string | null): string {
  const safeId = (householdId || 'demo').trim() || 'demo';
  return `nido_csv_merchant_aliases_v1_${safeId}`;
}

function isSimpleISODate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function formatTodayLocalISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadLastCsvSyncDate(householdId?: string | null): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(getLastCsvSyncStorageKey(householdId));
    if (!raw) return null;
    const trimmed = raw.trim();
    if (isSimpleISODate(trimmed)) return trimmed;
    const parsed = JSON.parse(trimmed) as { dateISO?: unknown } | null;
    if (parsed && typeof parsed.dateISO === 'string' && isSimpleISODate(parsed.dateISO)) {
      return parsed.dateISO;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastCsvSyncDate(householdId?: string | null, dateISO?: string): string {
  const target = dateISO && isSimpleISODate(dateISO) ? dateISO : formatTodayLocalISO();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(getLastCsvSyncStorageKey(householdId), target);
      window.dispatchEvent(
        new CustomEvent(CSV_SYNC_UPDATED_EVENT, {
          detail: { householdId: householdId || 'demo', dateISO: target },
        })
      );
    }
  } catch {
    // Ignore storage quota errors
  }
  return target;
}

export function daysSinceLastCsvSync(
  lastSyncISO: string | null | undefined,
  todayISO: string = formatTodayLocalISO()
): number | null {
  if (!lastSyncISO || !isSimpleISODate(lastSyncISO) || !isSimpleISODate(todayISO)) return null;
  const [y1, m1, d1] = lastSyncISO.split('-').map(Number);
  const [y2, m2, d2] = todayISO.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc2 - utc1) / 86400000);
}

const CARD_PREFIX_RE =
  /^(?:pago\s+con\s+tarjeta(?:\s+en)?|compra\s+con\s+tarjeta(?:\s+en)?|compra\s+en|cargo\s+tarjeta(?:\s+en)?|card\s+payment(?:\s+at)?|tpv)\s+/i;

const TRAILING_COUNTRY_RE = /\s+(?:ES|IE|NL|DE|FR|GB|US|PT|IT|LU)$/i;

export function cleanRawBankConcept(rawConcept: string): string {
  let cleaned = repairUtf8Mojibake(rawConcept).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(CARD_PREFIX_RE, '').trim();
  cleaned = cleaned.replace(TRAILING_COUNTRY_RE, '').trim();
  cleaned = cleaned.replace(/([^\s*])\*[A-Z0-9]{2,}$/i, '$1').trim();
  cleaned = cleaned.replace(/\s+#\d{2,}$/, '').trim();
  if (!cleaned) return repairUtf8Mojibake(rawConcept).trim().slice(0, MAX_LENGTHS.concept);

  const letters = cleaned.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  const upperLetters = letters.replace(/[^A-ZÁÉÍÓÚÜÑ]/g, '');
  if (letters.length >= 4 && upperLetters.length / letters.length >= 0.85) {
    const keepUpper = new Set(['S.A.', 'S.L.', 'ATM', 'TPV', 'BIZUM', 'IKEA', 'KFC', 'ZARA', 'H&M']);
    const smallLower = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'a', 'con', 'por', 'para', 'al']);
    cleaned = cleaned
      .split(' ')
      .map((word, idx) => {
        if (keepUpper.has(word.toUpperCase())) return word.toUpperCase();
        const lower = word.toLocaleLowerCase('es-ES');
        if (idx > 0 && smallLower.has(lower)) return lower;
        if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(lower)) return lower;
        return lower.charAt(0).toLocaleUpperCase('es-ES') + lower.slice(1);
      })
      .join(' ');
  }
  return cleaned.slice(0, MAX_LENGTHS.concept);
}

export function normalizeMerchantAliasKey(rawConcept: string): string {
  const preCleaned = repairUtf8Mojibake(rawConcept)
    .replace(CARD_PREFIX_RE, '')
    .replace(TRAILING_COUNTRY_RE, '')
    .replace(/([^\s*])\*[A-Z0-9]{2,}$/i, '$1')
    .trim();

  const normalized = (preCleaned || repairUtf8Mojibake(rawConcept))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/#\d+/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (normalized) return normalized.slice(0, 80);
  return repairUtf8Mojibake(rawConcept)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function loadMerchantAliasMemory(householdId?: string | null): Record<string, string> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(getMerchantAliasStorageKey(householdId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string') {
        const cleanK = k.trim();
        const cleanV = v.trim().slice(0, MAX_LENGTHS.concept);
        if (cleanK && cleanV) result[cleanK] = cleanV;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveMerchantAliasMemory(
  householdId: string | null | undefined,
  updates: Record<string, string>
): Record<string, string> {
  const existing = loadMerchantAliasMemory(householdId);
  const next: Record<string, string> = { ...existing };
  for (const [rawKey, rawVal] of Object.entries(updates)) {
    const key = normalizeMerchantAliasKey(rawKey) || rawKey.trim().toLowerCase();
    const val = rawVal.trim().slice(0, MAX_LENGTHS.concept);
    if (!key) continue;
    if (!val) {
      delete next[key];
    } else {
      next[key] = val;
    }
  }
  const entries = Object.entries(next);
  const bounded =
    entries.length > 250 ? Object.fromEntries(entries.slice(entries.length - 250)) : next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(getMerchantAliasStorageKey(householdId), JSON.stringify(bounded));
    }
  } catch {
    // Ignore storage quota errors
  }
  return bounded;
}

export interface ProjectedAccountBalanceComparison {
  account: AccountMovementAccount;
  snapshot: BankBalanceSnapshot;
  hasOpeningBalance: boolean;
  openingReferenceDate: string | null;
  nidoBalanceAtSnapshotDate: number | null;
  selectedDelta: number;
  projectedBalance: number | null;
  difference: number | null;
  includedSelectedCount: number;
  ignoredAfterSnapshotCount: number;
  ignoredBeforeOpeningCount: number;
}

export function computeProjectedBalanceAfterSync(params: {
  account: AccountMovementAccount;
  snapshot: BankBalanceSnapshot | null | undefined;
  openingBalance: AccountOpeningBalance | null | undefined;
  existingTransactions: readonly Transaction[];
  existingAccountMovements: readonly AccountMovement[];
  rows: readonly BankSyncRow[];
  selectedIndices: ReadonlySet<number>;
}): ProjectedAccountBalanceComparison | null {
  const {
    account,
    snapshot,
    openingBalance,
    existingTransactions,
    existingAccountMovements,
    rows,
    selectedIndices,
  } = params;

  if (!snapshot) return null;

  const opening =
    openingBalance &&
    typeof openingBalance.referenceDate === 'string' &&
    isSimpleISODate(openingBalance.referenceDate) &&
    Number.isFinite(Number(openingBalance.amount)) &&
    Number(openingBalance.amount) >= 0
      ? openingBalance
      : null;

  if (!opening) {
    return {
      account,
      snapshot,
      hasOpeningBalance: false,
      openingReferenceDate: null,
      nidoBalanceAtSnapshotDate: null,
      selectedDelta: 0,
      projectedBalance: null,
      difference: null,
      includedSelectedCount: 0,
      ignoredAfterSnapshotCount: 0,
      ignoredBeforeOpeningCount: 0,
    };
  }

  let balanceCents = toCents(Number(opening.amount) || 0);

  for (const m of existingAccountMovements) {
    if (m.account !== account) continue;
    if (!m.date || m.date > snapshot.dateISO) continue;
    if (!isDateIncludedAfterOpening(m.date, opening)) continue;
    const cents = Math.max(0, toCents(Number(m.amount) || 0));
    if (m.kind === 'aportacion') balanceCents += cents;
    else if (m.kind === 'retirada') balanceCents -= cents;
  }

  if (account === COMMON_ACCOUNT_ID) {
    for (const tx of existingTransactions) {
      if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
      if (tx.paidBy !== COMMON_ACCOUNT_ID) continue;
      if (tx.recurringId && tx.chargeConfirmed === false) continue;
      if (!tx.date || tx.date > snapshot.dateISO) continue;
      if (!isDateIncludedAfterOpening(tx.date, opening)) continue;
      const cents = Math.max(0, toCents(Number(tx.amount) || 0));
      balanceCents -= cents;
    }
  }

  let selectedDeltaCents = 0;
  let includedSelectedCount = 0;
  let ignoredAfterSnapshotCount = 0;
  let ignoredBeforeOpeningCount = 0;

  for (const row of rows) {
    if (!selectedIndices.has(row.rowIndex) || row.status !== 'new') continue;
    let deltaCentsForAccount = 0;

    if (row.action === 'transfer') {
      if (row.transferFrom === account) {
        deltaCentsForAccount = -row.amountCents;
      } else if (row.transferTo === account) {
        deltaCentsForAccount = row.amountCents;
      } else {
        continue;
      }
    } else {
      if (row.account !== account) continue;
      if (row.action === 'contribution') {
        deltaCentsForAccount = row.amountCents;
      } else if (
        row.action === 'withdrawal' ||
        row.action === 'expense' ||
        row.action === 'confirm_scheduled'
      ) {
        deltaCentsForAccount = -row.amountCents;
      }
    }

    if (!row.dateISO) continue;
    if (row.dateISO > snapshot.dateISO) {
      ignoredAfterSnapshotCount += 1;
      continue;
    }
    if (!isDateIncludedAfterOpening(row.dateISO, opening)) {
      ignoredBeforeOpeningCount += 1;
      continue;
    }

    selectedDeltaCents += deltaCentsForAccount;
    includedSelectedCount += 1;
  }

  const nidoBalanceAtSnapshotDate = fromCents(balanceCents);
  const selectedDelta = fromCents(selectedDeltaCents);
  const projectedBalance = fromCents(balanceCents + selectedDeltaCents);
  const difference = roundCents(projectedBalance - snapshot.balance);

  return {
    account,
    snapshot,
    hasOpeningBalance: true,
    openingReferenceDate: opening.referenceDate,
    nidoBalanceAtSnapshotDate,
    selectedDelta,
    projectedBalance,
    difference,
    includedSelectedCount,
    ignoredAfterSnapshotCount,
    ignoredBeforeOpeningCount,
  };
}
