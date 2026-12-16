import {
  COMMON_ACCOUNT_ID,
  type AccountMovement,
  type AccountMovementAccount,
  type AccountOpeningBalance,
  type Transaction,
} from '../types/nido';
import {
  isDateIncludedAfterOpening,
  isTransactionPendingChargeConfirmation,
  resolveAccountMovementOrigin,
  sanitizeAccountOpeningBalance,
} from './accountBalances';
import {
  detectCsvDelimiter,
  guessCsvColumns,
  parseBankAmount,
  parseBankDateToISO,
  parseCsvMatrix,
  type CsvColumnMapping,
  type CsvDelimiter,
} from './csvImport';
import { formatEUR, fromCents, roundCents, toCents } from './finance';
import { isValidLocalDateISO } from './monthlyPlanning';

export type CsvSignConvention =
  | 'negative_outflow'
  | 'positive_outflow'
  | 'all_outflow'
  | 'all_inflow'
  | 'direction_column';

export type CsvDirection = 'inflow' | 'outflow';
export type CsvBankRowState = 'completed' | 'pending' | 'reverted';

export interface CsvStatementColumnMapping extends CsvColumnMapping {
  productIndex: number | null;
  stateIndex: number | null;
  balanceIndex: number | null;
  feeIndex: number | null;
  typeIndex: number | null;
  directionIndex: number | null;
}

export interface CsvStatementPreviewRow {
  rowIndex: number;
  rawDate: string;
  rawConcept: string;
  rawAmount: string;
  rawProduct: string;
  rawState: string;
  rawType: string;
  rawFee: string;
  rawBalance: string;
  rawDirection: string;
  dateISO: string | null;
  concept: string;
  rawSignedAmount: number | null;
  /** Importe con signo tras aplicar la convención elegida (+ entrada, - salida), o null si falta convención. */
  effectiveSignedAmount: number | null;
  amountCents: number;
  direction: CsvDirection | null;
  product: string;
  bankState: CsvBankRowState;
  feeAmount: number;
  runningBalance: number | null;
  error: string | null;
}

export interface CsvSignConventionAnalysis {
  isClear: boolean;
  detectedConvention: CsvSignConvention | null;
  reason: string;
  negativeCount: number;
  positiveCount: number;
  explicitPlusCount: number;
  directionColumnRecognizedCount: number;
  validAmountCount: number;
}

export type OpeningIntervalStatus =
  | 'no_opening_balance'
  | 'entirely_before_opening'
  | 'partially_before_opening'
  | 'after_opening';

export interface NidoComparableMovement {
  id: string;
  source: 'account_movement' | 'transaction';
  account: AccountMovementAccount;
  kind: 'aportacion' | 'retirada' | 'gasto' | 'recibo_programado';
  date: string;
  monthKey: string;
  concept: string;
  note: string;
  direction: CsvDirection;
  amountCents: number;
  signedAmount: number;
  /** true solo en recibos programados pendientes de confirmar cargo (no descuentan del saldo). */
  isUnconfirmedScheduled: boolean;
  contributorLabel?: string;
  category?: string;
}

export interface CsvCandidateLink {
  nidoMovement: NidoComparableMovement;
  daysDiff: number;
  conceptHint: string | null;
}

export type CsvRowMatchStatus =
  | 'posible_coincidencia'
  | 'varias_coincidencias'
  | 'solo_extracto';

export interface CsvReviewMatchedRow {
  csvRow: CsvStatementPreviewRow;
  status: CsvRowMatchStatus;
  /** Solo presente en `posible_coincidencia` (emparejamiento estricto 1 a 1). */
  pairedNidoId: string | null;
  candidates: CsvCandidateLink[];
  /** true si el candidato único es un recibo programado aún sin confirmar en Nido. */
  matchesUnconfirmedScheduled: boolean;
  reason: string;
}

export interface CsvAmbiguousGroupSummary {
  groupId: string;
  direction: CsvDirection;
  amountCents: number;
  csvRowIndices: number[];
  nidoMovementIds: string[];
  confirmedNidoCount: number;
  unconfirmedNidoCount: number;
  settledCsvCount: number;
  pendingCsvCount: number;
  /** Impacto neto sobre (banco - Nido) de las filas liquidadas frente a los movimientos confirmados de Nido. */
  netImbalanceCents: number;
  explanation: string;
}

export interface CsvBalanceColumnInfo {
  hasBalanceColumn: boolean;
  firstBalance: number | null;
  firstBalanceDate: string | null;
  lastBalance: number | null;
  lastBalanceDate: string | null;
  note: string;
}

export interface CsvDifferenceExplanation {
  canExplainCurrentBalance: boolean;
  hasTargetDifference: boolean;
  /** `bankBalance - nidoBalance` procedente de Comprobar saldo, si existe. */
  targetDifference: number | null;
  /** Suma neta (sobre banco - Nido) cubierta por candidatos liquidados del intervalo. */
  explainedNet: number;
  /** Suma neta adicional de filas del extracto marcadas como pendientes en el banco. */
  pendingBankRowsNet: number;
  /** Diferencia que queda sin explicar respecto a `targetDifference` usando filas liquidadas. */
  unexplainedRemainder: number | null;
  /** Diferencia restante si además el saldo visto en el banco ya descuenta cargos pendientes del CSV. */
  unexplainedRemainderIncludingPending: number | null;
  soloExtractoSettledNet: number;
  soloExtractoPendingNet: number;
  soloNidoNet: number;
  unconfirmedScheduledMatchedNet: number;
  ambiguousGroupsNet: number;
  summaryText: string;
  remainderText: string;
}

export interface CsvBalanceReviewResult {
  account: AccountMovementAccount;
  startDate: string;
  endDate: string;
  dateToleranceDays: number;
  signConvention: CsvSignConvention;
  openingBalance: AccountOpeningBalance | null;
  openingIntervalStatus: OpeningIntervalStatus;
  openingNotice: string | null;
  productFilter: string;
  distinctProducts: string[];
  /** Filas válidas del CSV dentro del intervalo y producto seleccionado (excluidas revertidas). */
  comparedCsvRowsCount: number;
  /** Filas válidas del CSV dentro del intervalo pero anteriores al saldo de partida (no explican el saldo actual). */
  beforeOpeningCsvRowsCount: number;
  /** Filas del CSV fuera del intervalo elegido. */
  outsideIntervalCsvRowsCount: number;
  /** Filas del CSV con estado revertido/rechazado/fallido excluidas de la comparación. */
  skippedRevertedCsvRowsCount: number;
  /** Filas del CSV con fecha o importe no válidos. */
  invalidCsvRowsCount: number;
  /** Filas del CSV en el intervalo con estado pendiente en el banco. */
  pendingBankCsvRowsCount: number;
  possibleMatches: CsvReviewMatchedRow[];
  multipleMatches: CsvReviewMatchedRow[];
  onlyInCsv: CsvReviewMatchedRow[];
  onlyInNido: NidoComparableMovement[];
  /** Recibos programados sin confirmar en Nido que NO aparecen en el CSV (informativo, no alteran el saldo). */
  unconfirmedScheduledOnlyInNido: NidoComparableMovement[];
  ambiguousGroups: CsvAmbiguousGroupSummary[];
  csvBalanceInfo: CsvBalanceColumnInfo;
  differenceExplanation: CsvDifferenceExplanation;
}

const MOJIBAKE_SEQUENCE_REGEX =
  /[\u00C2-\u00DF][\u0080-\u00BF]|[\u00E0-\u00EF][\u0080-\u00BF]{2}/g;

/**
 * Repara secuencias típicas de UTF-8 doblemente codificado (mojibake Latin-1 -> UTF-8,
 * frecuente en extractos CSV exportados en español como Revolut: «DescripciÃ³n», «DepÃ³sito», «MarÃ­a»).
 * Conserva intactos los textos UTF-8 ya válidos.
 */
export function repairUtf8Mojibake(text: string): string {
  if (!text || !/[\u00C2-\u00EF][\u0080-\u00BF]/.test(text)) {
    return text;
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return text.replace(MOJIBAKE_SEQUENCE_REGEX, (match) => {
    try {
      const bytes = new Uint8Array(match.length);
      for (let i = 0; i < match.length; i += 1) {
        bytes[i] = match.charCodeAt(i) & 0xff;
      }
      return decoder.decode(bytes);
    } catch {
      return match;
    }
  });
}

function normalizeText(value: string): string {
  return repairUtf8Mojibake(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Prepara el texto CSV localmente (reparando mojibake si existe) y reutiliza
 * `detectCsvDelimiter` + `parseCsvMatrix` del importador bancario actual.
 */
export function parseStatementCsvLocally(
  rawText: string,
  explicitDelimiter?: CsvDelimiter
): {
  repairedText: string;
  delimiter: CsvDelimiter;
  matrix: string[][];
} {
  const repairedText = repairUtf8Mojibake(rawText);
  const delimiter = explicitDelimiter ?? detectCsvDelimiter(repairedText);
  const matrix = repairedText.trim() ? parseCsvMatrix(repairedText, delimiter) : [];
  return { repairedText, delimiter, matrix };
}

/**
 * Reutiliza `guessCsvColumns` del importador bancario para Fecha, Concepto e Importe
 * y detecta además columnas opcionales frecuentes en extractos (Producto, Estado, Saldo, Comisión, Tipo, Signo).
 */
export function guessStatementColumnMapping(headers: string[]): CsvStatementColumnMapping {
  const repairedHeaders = headers.map((h) => repairUtf8Mojibake(h));
  const base = guessCsvColumns(repairedHeaders);
  const norm = repairedHeaders.map((h) => normalizeText(h));

  // Evitar que la columna de importe caiga accidentalmente en «Saldo» si existe otra columna de importe
  let amountIndex = base.amountIndex;
  if (norm[amountIndex] && (norm[amountIndex].includes('saldo') || norm[amountIndex].includes('balance'))) {
    const betterAmount = norm.findIndex(
      (h) =>
        (h.includes('importe') ||
          h.includes('cantidad') ||
          h.includes('monto') ||
          h.includes('amount')) &&
        !h.includes('saldo') &&
        !h.includes('balance')
    );
    if (betterAmount >= 0) amountIndex = betterAmount;
  }

  const findOptional = (
    predicate: (h: string, idx: number) => boolean,
    excludeIndices: number[]
  ): number | null => {
    const idx = norm.findIndex((h, i) => !excludeIndices.includes(i) && predicate(h, i));
    return idx >= 0 ? idx : null;
  };

  const coreUsed = [base.dateIndex, base.conceptIndex, amountIndex];

  const productIndex = findOptional(
    (h) =>
      h === 'producto' ||
      h === 'product' ||
      h.includes('subcuenta') ||
      h === 'cuenta' ||
      h === 'account',
    coreUsed
  );

  const stateIndex = findOptional(
    (h) =>
      h === 'state' ||
      h === 'estado' ||
      h === 'status' ||
      h.includes('situacion'),
    coreUsed
  );

  const balanceIndex = findOptional(
    (h) => h === 'saldo' || h === 'balance' || h.includes('saldo posterior') || h.includes('saldo disponible'),
    coreUsed
  );

  const feeIndex = findOptional(
    (h) => h === 'comision' || h === 'comisiones' || h === 'fee' || h === 'fees',
    coreUsed
  );

  const typeIndex = findOptional(
    (h) => h === 'tipo' || h === 'type' || h === 'clase' || h === 'operacion',
    coreUsed
  );

  const directionIndex = findOptional(
    (h) =>
      h === 'signo' ||
      h === 'sign' ||
      h === 'sentido' ||
      h === 'movimiento' ||
      h === 'direction' ||
      h === 'd/c' ||
      h.includes('cargo/abono') ||
      h.includes('debe/haber'),
    [...coreUsed, ...(typeIndex !== null ? [typeIndex] : [])]
  );

  return {
    dateIndex: base.dateIndex,
    conceptIndex: base.conceptIndex,
    amountIndex,
    productIndex,
    stateIndex,
    balanceIndex,
    feeIndex,
    typeIndex,
    directionIndex,
  };
}

export function classifyBankRowState(rawState: string): CsvBankRowState {
  const norm = normalizeText(rawState);
  if (!norm) return 'completed';
  if (
    norm.includes('pendient') ||
    norm.includes('pending') ||
    norm.includes('retenid') ||
    norm.includes('autoriz') ||
    norm.includes('en curso') ||
    norm.includes('processing')
  ) {
    return 'pending';
  }
  if (
    norm.includes('revert') ||
    norm.includes('declin') ||
    norm.includes('rechaz') ||
    norm.includes('fallid') ||
    norm.includes('failed') ||
    norm.includes('cancel') ||
    norm.includes('anulad')
  ) {
    return 'reverted';
  }
  return 'completed';
}

function parseDirectionToken(rawDirection: string): CsvDirection | null {
  const norm = normalizeText(rawDirection);
  if (!norm) return null;
  if (
    norm === '+' ||
    norm === 'c' ||
    norm === 'cr' ||
    norm === 'haber' ||
    norm === 'abono' ||
    norm === 'ingreso' ||
    norm === 'entrada' ||
    norm === 'credit' ||
    norm.includes('abono') ||
    norm.includes('ingreso') ||
    norm.includes('entrada')
  ) {
    return 'inflow';
  }
  if (
    norm === '-' ||
    norm === 'd' ||
    norm === 'dr' ||
    norm === 'debe' ||
    norm === 'cargo' ||
    norm === 'gasto' ||
    norm === 'salida' ||
    norm === 'debit' ||
    norm.includes('cargo') ||
    norm.includes('salida') ||
    norm.includes('gasto')
  ) {
    return 'outflow';
  }
  return null;
}

export function extractDistinctProducts(
  dataRows: string[][],
  productIndex: number | null
): string[] {
  if (productIndex === null || productIndex < 0) return [];
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const row of dataRows) {
    const val = (row[productIndex] ?? '').trim();
    if (!val) continue;
    const key = normalizeText(val);
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(val);
    }
  }
  return ordered;
}

export function suggestProductFilterForAccount(
  distinctProducts: string[],
  account: AccountMovementAccount
): string {
  if (distinctProducts.length < 2) return 'all';
  if (account === COMMON_ACCOUNT_ID) {
    const match = distinctProducts.find((p) => {
      const n = normalizeText(p);
      return (
        n === 'actual' ||
        n.includes('actual') ||
        n.includes('current') ||
        n.includes('corriente') ||
        n.includes('checking') ||
        n.includes('comun') ||
        n.includes('principal')
      );
    });
    return match ?? 'all';
  }
  const match = distinctProducts.find((p) => {
    const n = normalizeText(p);
    return (
      n === 'deposito' ||
      n.includes('deposito') ||
      n.includes('ahorro') ||
      n.includes('saving') ||
      n.includes('remunerada') ||
      n.includes('vault') ||
      n.includes('bolsillo')
    );
  });
  return match ?? 'all';
}

const OUTFLOW_HINT_REGEX =
  /\b(pago con tarjeta|card payment|compra|recibo|adeudo|comision|retirada|cajero|atm|cargo)\b/;
const INFLOW_HINT_REGEX =
  /\b(recarga|recargas|reembolso|devolucion|nomina|abono|intereses|interes|topup|refund)\b/;

/**
 * Analiza si la convención de entradas y salidas del extracto es inequívoca o si
 * debemos pedir explícitamente al usuario que la elija antes de comparar.
 */
export function detectCsvSignConvention(
  dataRows: string[][],
  mapping: CsvStatementColumnMapping,
  productFilter: string = 'all'
): CsvSignConventionAnalysis {
  let negativeCount = 0;
  let positiveCount = 0;
  let explicitPlusCount = 0;
  let directionColumnRecognizedCount = 0;
  let validAmountCount = 0;

  let outflowHintOnPositive = 0;
  let outflowHintOnNegative = 0;
  let inflowHintOnPositive = 0;
  let inflowHintOnNegative = 0;

  const normProductFilter = productFilter === 'all' ? '' : normalizeText(productFilter);

  for (const cols of dataRows) {
    if (mapping.productIndex !== null && normProductFilter) {
      const rowProd = normalizeText(cols[mapping.productIndex] ?? '');
      if (rowProd !== normProductFilter) continue;
    }
    if (mapping.stateIndex !== null) {
      const st = classifyBankRowState(cols[mapping.stateIndex] ?? '');
      if (st === 'reverted') continue;
    }

    const rawAmount = (cols[mapping.amountIndex] ?? '').trim();
    const parsed = parseBankAmount(rawAmount);
    if (parsed === null || toCents(Math.abs(parsed)) === 0) continue;

    validAmountCount += 1;

    if (mapping.directionIndex !== null) {
      const dir = parseDirectionToken(cols[mapping.directionIndex] ?? '');
      if (dir !== null) {
        directionColumnRecognizedCount += 1;
      }
    }

    if (parsed < 0) {
      negativeCount += 1;
    } else {
      positiveCount += 1;
      if (rawAmount.replace(/[€$\s\u00A0]/g, '').startsWith('+')) {
        explicitPlusCount += 1;
      }
    }

    const hintText = normalizeText(
      `${mapping.typeIndex !== null ? cols[mapping.typeIndex] ?? '' : ''} ${cols[mapping.conceptIndex] ?? ''}`
    );
    if (OUTFLOW_HINT_REGEX.test(hintText)) {
      if (parsed < 0) outflowHintOnNegative += 1;
      else outflowHintOnPositive += 1;
    } else if (INFLOW_HINT_REGEX.test(hintText)) {
      if (parsed > 0) inflowHintOnPositive += 1;
      else inflowHintOnNegative += 1;
    }
  }

  if (validAmountCount === 0) {
    return {
      isClear: true,
      detectedConvention: 'negative_outflow',
      reason: 'No hay importes válidos para detectar el signo.',
      negativeCount,
      positiveCount,
      explicitPlusCount,
      directionColumnRecognizedCount,
      validAmountCount,
    };
  }

  if (
    mapping.directionIndex !== null &&
    directionColumnRecognizedCount === validAmountCount
  ) {
    return {
      isClear: true,
      detectedConvention: 'direction_column',
      reason: 'Columna de sentido/signo detectada en todas las filas.',
      negativeCount,
      positiveCount,
      explicitPlusCount,
      directionColumnRecognizedCount,
      validAmountCount,
    };
  }

  if (negativeCount > 0 && positiveCount > 0) {
    const looksInverted =
      (outflowHintOnPositive > outflowHintOnNegative && outflowHintOnPositive >= 2) ||
      (inflowHintOnNegative > inflowHintOnPositive && inflowHintOnNegative >= 2);
    if (looksInverted) {
      return {
        isClear: false,
        detectedConvention: 'positive_outflow',
        reason:
          'Los signos parecen invertidos respecto a los conceptos del extracto. Confirma si los importes positivos son salidas o entradas antes de comparar.',
        negativeCount,
        positiveCount,
        explicitPlusCount,
        directionColumnRecognizedCount,
        validAmountCount,
      };
    }
    return {
      isClear: true,
      detectedConvention: 'negative_outflow',
      reason: 'Convención detectada: negativo (−) = salida y positivo (+) = entrada.',
      negativeCount,
      positiveCount,
      explicitPlusCount,
      directionColumnRecognizedCount,
      validAmountCount,
    };
  }

  if (negativeCount > 0 && positiveCount === 0) {
    return {
      isClear: true,
      detectedConvention: 'negative_outflow',
      reason: 'Todas las filas tienen signo negativo (−): se interpretan como salidas.',
      negativeCount,
      positiveCount,
      explicitPlusCount,
      directionColumnRecognizedCount,
      validAmountCount,
    };
  }

  // Solo importes positivos
  if (explicitPlusCount === validAmountCount) {
    return {
      isClear: true,
      detectedConvention: 'negative_outflow',
      reason: 'Todas las filas tienen signo positivo explícito (+): se interpretan como entradas.',
      negativeCount,
      positiveCount,
      explicitPlusCount,
      directionColumnRecognizedCount,
      validAmountCount,
    };
  }

  return {
    isClear: false,
    detectedConvention: null,
    reason:
      'Todos los importes aparecen sin signo negativo. Indica si corresponden a salidas, entradas o a otra convención antes de comparar.',
    negativeCount,
    positiveCount,
    explicitPlusCount,
    directionColumnRecognizedCount,
    validAmountCount,
  };
}

/**
 * Construye la vista previa local de filas del extracto (fecha, importe, signo y concepto).
 */
export function buildStatementPreviewRows(
  dataRows: string[][],
  mapping: CsvStatementColumnMapping,
  signConvention: CsvSignConvention | null,
  productFilter: string = 'all'
): CsvStatementPreviewRow[] {
  const normProductFilter = productFilter === 'all' ? '' : normalizeText(productFilter);
  const result: CsvStatementPreviewRow[] = [];

  for (let idx = 0; idx < dataRows.length; idx += 1) {
    const cols = dataRows[idx];
    const rawProduct =
      mapping.productIndex !== null ? (cols[mapping.productIndex] ?? '').trim() : '';
    if (mapping.productIndex !== null && normProductFilter) {
      if (normalizeText(rawProduct) !== normProductFilter) continue;
    }

    const rawDate = (cols[mapping.dateIndex] ?? '').trim();
    const rawConcept = (cols[mapping.conceptIndex] ?? '').trim();
    const rawAmount = (cols[mapping.amountIndex] ?? '').trim();
    const rawState = mapping.stateIndex !== null ? (cols[mapping.stateIndex] ?? '').trim() : '';
    const rawType = mapping.typeIndex !== null ? (cols[mapping.typeIndex] ?? '').trim() : '';
    const rawFee = mapping.feeIndex !== null ? (cols[mapping.feeIndex] ?? '').trim() : '';
    const rawBalance =
      mapping.balanceIndex !== null ? (cols[mapping.balanceIndex] ?? '').trim() : '';
    const rawDirection =
      mapping.directionIndex !== null ? (cols[mapping.directionIndex] ?? '').trim() : '';

    const dateISO = parseBankDateToISO(rawDate);
    const concept = rawConcept || rawType || '';
    const rawSignedAmount = parseBankAmount(rawAmount);
    const absAmount = rawSignedAmount !== null ? roundCents(Math.abs(rawSignedAmount)) : 0;
    const amountCents = toCents(absAmount);
    const bankState = classifyBankRowState(rawState);

    const parsedFee = rawFee ? parseBankAmount(rawFee) : null;
    const feeAmount = parsedFee !== null ? roundCents(Math.abs(parsedFee)) : 0;
    const runningBalance = rawBalance ? parseBankAmount(rawBalance) : null;

    let direction: CsvDirection | null = null;
    let effectiveSignedAmount: number | null = null;

    if (rawSignedAmount !== null && amountCents > 0 && signConvention) {
      if (signConvention === 'direction_column') {
        const dir = parseDirectionToken(rawDirection);
        if (dir) {
          direction = dir;
        } else if (rawSignedAmount < 0) {
          direction = 'outflow';
        } else {
          direction = 'inflow';
        }
      } else if (signConvention === 'negative_outflow') {
        direction = rawSignedAmount < 0 ? 'outflow' : 'inflow';
      } else if (signConvention === 'positive_outflow') {
        direction = rawSignedAmount > 0 ? 'outflow' : 'inflow';
      } else if (signConvention === 'all_outflow') {
        direction = 'outflow';
      } else if (signConvention === 'all_inflow') {
        direction = 'inflow';
      }
      if (direction) {
        effectiveSignedAmount = direction === 'inflow' ? absAmount : -absAmount;
      }
    }

    let error: string | null = null;
    if (!dateISO) error = 'Fecha no reconocida';
    else if (rawSignedAmount === null || amountCents === 0) error = 'Importe no válido o cero';

    result.push({
      rowIndex: idx,
      rawDate,
      rawConcept,
      rawAmount,
      rawProduct,
      rawState,
      rawType,
      rawFee,
      rawBalance,
      rawDirection,
      dateISO,
      concept: concept || 'Sin concepto',
      rawSignedAmount,
      effectiveSignedAmount,
      amountCents,
      direction,
      product: rawProduct,
      bankState,
      feeAmount,
      runningBalance,
      error,
    });
  }

  return result;
}

export function detectStatementDateBounds(
  rows: readonly CsvStatementPreviewRow[]
): { minDate: string | null; maxDate: string | null } {
  let minDate: string | null = null;
  let maxDate: string | null = null;
  for (const r of rows) {
    if (!r.dateISO || r.error || r.bankState === 'reverted') continue;
    if (!minDate || r.dateISO < minDate) minDate = r.dateISO;
    if (!maxDate || r.dateISO > maxDate) maxDate = r.dateISO;
  }
  return { minDate, maxDate };
}

function isoDateToUtcDayNumber(dateISO: string): number {
  const [y, m, d] = dateISO.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function absDaysDiff(aISO: string, bISO: string): number {
  return Math.abs(isoDateToUtcDayNumber(aISO) - isoDateToUtcDayNumber(bISO));
}

const HINT_STOPWORDS = new Set([
  'pago',
  'con',
  'tarjeta',
  'transferencia',
  'recarga',
  'recargas',
  'desde',
  'hacia',
  'para',
  'por',
  'del',
  'las',
  'los',
  'una',
  'uno',
  'cuenta',
  'comun',
  'ahorro',
  'aportacion',
  'retirada',
  'ingreso',
  'otros',
  'gasto',
  'recibo',
  'cargo',
  'movimiento',
  'from',
  'to',
  'eur',
]);

function extractHintTokens(text: string): string[] {
  const norm = normalizeText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return [];
  return Array.from(
    new Set(
      norm
        .split(' ')
        .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !HINT_STOPWORDS.has(w))
    )
  );
}

function computeConceptHint(
  csvRow: CsvStatementPreviewRow,
  nidoItem: NidoComparableMovement
): string | null {
  const csvTokens = extractHintTokens(`${csvRow.concept} ${csvRow.rawType}`);
  if (csvTokens.length === 0) return null;

  const nidoTokens = extractHintTokens(
    `${nidoItem.concept} ${nidoItem.note} ${nidoItem.contributorLabel ?? ''}`
  );
  if (nidoTokens.length === 0) return null;

  const matched: string[] = [];
  for (const ct of csvTokens) {
    for (const nt of nidoTokens) {
      if (ct === nt || (ct.length >= 4 && nt.length >= 4 && (ct.includes(nt) || nt.includes(ct)))) {
        matched.push(ct);
        break;
      }
    }
  }

  if (matched.length === 0) return null;
  const preview = matched.slice(0, 2).join(', ');
  return `Pista de concepto: coincide «${preview}»`;
}

export function evaluateOpeningIntervalStatus(
  openingBalance: AccountOpeningBalance | null | undefined,
  startDate: string,
  endDate: string
): OpeningIntervalStatus {
  const opening = sanitizeAccountOpeningBalance(openingBalance);
  if (!opening) return 'no_opening_balance';
  if (!isValidLocalDateISO(startDate) || !isValidLocalDateISO(endDate)) return 'after_opening';

  const endIncluded = isDateIncludedAfterOpening(endDate, opening);
  if (!endIncluded) return 'entirely_before_opening';

  const startIncluded = isDateIncludedAfterOpening(startDate, opening);
  if (!startIncluded) return 'partially_before_opening';

  return 'after_opening';
}

function buildNidoMovementsForReview(params: {
  account: AccountMovementAccount;
  startDate: string;
  endDate: string;
  opening: AccountOpeningBalance | null;
  openingIntervalStatus: OpeningIntervalStatus;
  accountMovements: readonly AccountMovement[];
  transactions: readonly Transaction[];
  memberLabel?: (uid: string) => string;
}): NidoComparableMovement[] {
  const {
    account,
    startDate,
    endDate,
    opening,
    openingIntervalStatus,
    accountMovements,
    transactions,
    memberLabel,
  } = params;

  const enforceOpeningBoundary =
    opening !== null &&
    (openingIntervalStatus === 'after_opening' ||
      openingIntervalStatus === 'partially_before_opening');

  const inReviewScope = (dateISO: string): boolean => {
    if (!isValidLocalDateISO(dateISO)) return false;
    if (dateISO < startDate || dateISO > endDate) return false;
    if (enforceOpeningBoundary && opening && !isDateIncludedAfterOpening(dateISO, opening)) {
      return false;
    }
    return true;
  };

  const items: NidoComparableMovement[] = [];

  // 1) Movimientos de la cuenta elegida (solo el lado que corresponde a esta cuenta;
  // si existen transferencias entre Cuenta común y Cuenta de ahorro, cada cuenta filtra estrictamente su propio lado).
  for (const m of accountMovements) {
    if (m.account !== account) continue;
    const cents = Math.max(0, toCents(Number(m.amount) || 0));
    if (cents <= 0) continue;
    if (!inReviewScope(m.date)) continue;

    const origin = resolveAccountMovementOrigin(m);
    const who =
      origin === 'other'
        ? 'Otros'
        : memberLabel && m.contributorUid
          ? memberLabel(m.contributorUid)
          : '';
    const accountName = account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    const isInflow = m.kind === 'aportacion';
    const concept = isInflow
      ? origin === 'other'
        ? `Ingreso de otros (${accountName})`
        : who
          ? `Aportación de ${who}`
          : `Aportación a ${accountName}`
      : who
        ? `Retirada (${who})`
        : `Retirada de ${accountName}`;

    items.push({
      id: m.id,
      source: 'account_movement',
      account,
      kind: m.kind,
      date: m.date,
      monthKey: m.monthKey || m.date.slice(0, 7),
      concept,
      note: m.note || '',
      direction: isInflow ? 'inflow' : 'outflow',
      amountCents: cents,
      signedAmount: isInflow ? fromCents(cents) : -fromCents(cents),
      isUnconfirmedScheduled: false,
      contributorLabel: who || undefined,
    });
  }

  // 2) Solo en Cuenta común: gastos y recibos programados pagados con Cuenta común.
  // Los gastos privados, liquidaciones y gastos personales nunca entran en Cuenta común.
  if (account === COMMON_ACCOUNT_ID) {
    for (const tx of transactions) {
      if (tx.isPrivate || tx.isSettlement || tx.category === 'liquidacion') continue;
      if (tx.paidBy !== COMMON_ACCOUNT_ID) continue;
      const cents = Math.max(0, toCents(Number(tx.amount) || 0));
      if (cents <= 0) continue;
      if (!inReviewScope(tx.date)) continue;

      const isUnconfirmedScheduled = isTransactionPendingChargeConfirmation(tx);
      items.push({
        id: tx.id,
        source: 'transaction',
        account: COMMON_ACCOUNT_ID,
        kind: isUnconfirmedScheduled ? 'recibo_programado' : 'gasto',
        date: tx.date,
        monthKey: tx.monthKey || tx.date.slice(0, 7),
        concept: tx.concept || 'Gasto en Cuenta común',
        note: tx.notes || '',
        direction: 'outflow',
        amountCents: cents,
        signedAmount: -fromCents(cents),
        isUnconfirmedScheduled,
        category: tx.category,
      });
    }
  }

  items.sort((a, b) => b.date.localeCompare(a.date) || a.concept.localeCompare(b.concept, 'es'));
  return items;
}

/**
 * Compara en modo estrictamente solo lectura un extracto CSV procesado en el dispositivo
 * contra los movimientos de la cuenta elegida en Nido dentro del intervalo [startDate, endDate].
 *
 * Reglas de integridad:
 * - Busca candidatos por importe exacto, signo y fecha (±dateToleranceDays); el concepto es solo una pista.
 * - Emparejamiento estricto 1 a 1 solo cuando el componente conexo tiene 1 fila CSV y 1 movimiento Nido.
 * - Nunca empareja un mismo movimiento de Nido con dos filas a la vez.
 * - Dos cobros iguales en fechas compatibles quedan en «Varias coincidencias» (no se dan por conciliados).
 * - Los recibos programados sin confirmar nunca se tratan como cargos confirmados.
 * - No promete saldo inicial ni final del CSV si el archivo no incluye columna de saldo.
 */
export function reconcileStatementWithNido(params: {
  account: AccountMovementAccount;
  startDate: string;
  endDate: string;
  dateToleranceDays?: number;
  signConvention: CsvSignConvention;
  previewRows: readonly CsvStatementPreviewRow[];
  hasBalanceColumnMapped: boolean;
  productFilter: string;
  distinctProducts: string[];
  openingBalance: AccountOpeningBalance | null | undefined;
  accountMovements: readonly AccountMovement[];
  transactions?: readonly Transaction[];
  memberLabel?: (uid: string) => string;
  /** Diferencia `bankBalance - nidoBalance` procedente de Comprobar saldo, si disponible. */
  targetDifference?: number | null;
}): CsvBalanceReviewResult {
  const {
    account,
    startDate,
    endDate,
    signConvention,
    previewRows,
    hasBalanceColumnMapped,
    productFilter,
    distinctProducts,
    accountMovements,
    transactions = [],
    memberLabel,
    targetDifference = null,
  } = params;

  const dateToleranceDays = Math.max(0, Math.min(14, Math.floor(params.dateToleranceDays ?? 3)));
  const opening = sanitizeAccountOpeningBalance(params.openingBalance);
  const openingIntervalStatus = evaluateOpeningIntervalStatus(opening, startDate, endDate);
  const accountLabel = account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';

  let openingNotice: string | null = null;
  if (openingIntervalStatus === 'no_opening_balance') {
    openingNotice = `${accountLabel} aún no tiene saldo de partida configurado. Puedes revisar coincidencias de movimientos en el intervalo, pero Nido no calcula ni sustituye el saldo por 0 €.`;
  } else if (openingIntervalStatus === 'entirely_before_opening' && opening) {
    openingNotice = `Este intervalo (${startDate} a ${endDate}) es anterior al saldo de partida de ${accountLabel} (${opening.referenceDate}). Esos movimientos ya quedaron reflejados antes de iniciar el seguimiento y no explican una diferencia en el saldo actual.`;
  } else if (openingIntervalStatus === 'partially_before_opening' && opening) {
    const policyText =
      opening.sameDayPolicy === 'included_in_opening'
        ? `posteriores al ${opening.referenceDate}`
        : `desde el ${opening.referenceDate} inclusive`;
    openingNotice = `Parte del intervalo es anterior al saldo de partida (${opening.referenceDate}). Para explicar el saldo actual, solo se comparan los movimientos ${policyText}.`;
  }

  const enforceOpeningBoundary =
    opening !== null &&
    (openingIntervalStatus === 'after_opening' ||
      openingIntervalStatus === 'partially_before_opening');

  // 1) Clasificar filas del CSV según validez, estado e intervalo
  let invalidCsvRowsCount = 0;
  let skippedRevertedCsvRowsCount = 0;
  let outsideIntervalCsvRowsCount = 0;
  let beforeOpeningCsvRowsCount = 0;
  let pendingBankCsvRowsCount = 0;

  const activeCsvRows: CsvStatementPreviewRow[] = [];

  for (const row of previewRows) {
    if (row.error || !row.dateISO || !row.direction || row.amountCents <= 0) {
      invalidCsvRowsCount += 1;
      continue;
    }
    if (row.bankState === 'reverted') {
      skippedRevertedCsvRowsCount += 1;
      continue;
    }
    if (row.dateISO < startDate || row.dateISO > endDate) {
      outsideIntervalCsvRowsCount += 1;
      continue;
    }
    if (enforceOpeningBoundary && opening && !isDateIncludedAfterOpening(row.dateISO, opening)) {
      beforeOpeningCsvRowsCount += 1;
      continue;
    }
    if (row.bankState === 'pending') {
      pendingBankCsvRowsCount += 1;
    }
    activeCsvRows.push(row);
  }

  // Información opcional sobre la columna de saldo del CSV (nunca prometida si no viene)
  const balanceRows = activeCsvRows.filter((r) => r.runningBalance !== null);
  let csvBalanceInfo: CsvBalanceColumnInfo;
  if (hasBalanceColumnMapped && balanceRows.length > 0) {
    const first = balanceRows[0];
    const last = balanceRows[balanceRows.length - 1];
    csvBalanceInfo = {
      hasBalanceColumn: true,
      firstBalance: first.runningBalance,
      firstBalanceDate: first.dateISO,
      lastBalance: last.runningBalance,
      lastBalanceDate: last.dateISO,
      note:
        'El CSV incluye una columna de saldo orientativa en las filas liquidadas del intervalo. Las filas pendientes pueden dejar el saldo vacío.',
    };
  } else {
    csvBalanceInfo = {
      hasBalanceColumn: false,
      firstBalance: null,
      firstBalanceDate: null,
      lastBalance: null,
      lastBalanceDate: null,
      note: 'Este extracto CSV no incluye una columna de saldo inicial ni final en el intervalo; el análisis se basa únicamente en los movimientos.',
    };
  }

  // 2) Construir los movimientos comparables de Nido para la cuenta elegida
  const nidoItems = buildNidoMovementsForReview({
    account,
    startDate,
    endDate,
    opening,
    openingIntervalStatus,
    accountMovements,
    transactions,
    memberLabel,
  });

  // 3) Construir grafo bipartito de candidatos (importe exacto + mismo signo + fecha dentro de tolerancia)
  const csvAdj: number[][] = activeCsvRows.map(() => []);
  const nidoAdj: number[][] = nidoItems.map(() => []);

  for (let i = 0; i < activeCsvRows.length; i += 1) {
    const r = activeCsvRows[i];
    for (let j = 0; j < nidoItems.length; j += 1) {
      const n = nidoItems[j];
      if (r.direction !== n.direction) continue;
      if (r.amountCents !== n.amountCents) continue;
      if (absDaysDiff(r.dateISO!, n.date) > dateToleranceDays) continue;
      csvAdj[i].push(j);
      nidoAdj[j].push(i);
    }
  }

  // 4) Encontrar componentes conexos del grafo bipartito
  const visitedCsv = new Array<boolean>(activeCsvRows.length).fill(false);
  const visitedNido = new Array<boolean>(nidoItems.length).fill(false);

  const possibleMatches: CsvReviewMatchedRow[] = [];
  const multipleMatches: CsvReviewMatchedRow[] = [];
  const onlyInCsv: CsvReviewMatchedRow[] = [];
  const onlyInNido: NidoComparableMovement[] = [];
  const unconfirmedScheduledOnlyInNido: NidoComparableMovement[] = [];
  const ambiguousGroups: CsvAmbiguousGroupSummary[] = [];

  let groupSeq = 0;

  for (let i = 0; i < activeCsvRows.length; i += 1) {
    if (visitedCsv[i]) continue;

    // BFS en componente conexo
    const compCsv: number[] = [];
    const compNido: number[] = [];
    const queue: Array<{ side: 'csv' | 'nido'; idx: number }> = [{ side: 'csv', idx: i }];
    visitedCsv[i] = true;

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.side === 'csv') {
        compCsv.push(cur.idx);
        for (const nj of csvAdj[cur.idx]) {
          if (!visitedNido[nj]) {
            visitedNido[nj] = true;
            queue.push({ side: 'nido', idx: nj });
          }
        }
      } else {
        compNido.push(cur.idx);
        for (const ci of nidoAdj[cur.idx]) {
          if (!visitedCsv[ci]) {
            visitedCsv[ci] = true;
            queue.push({ side: 'csv', idx: ci });
          }
        }
      }
    }

    if (compNido.length === 0) {
      // Solo en el extracto
      const row = activeCsvRows[compCsv[0]];
      onlyInCsv.push({
        csvRow: row,
        status: 'solo_extracto',
        pairedNidoId: null,
        candidates: [],
        matchesUnconfirmedScheduled: false,
        reason:
          row.bankState === 'pending'
            ? 'Cargo pendiente en el banco sin movimiento equivalente en Nido en este intervalo.'
            : 'Sin candidato con el mismo importe, signo y fecha compatible en Nido.',
      });
      continue;
    }

    if (compCsv.length === 1 && compNido.length === 1) {
      // Emparejamiento estricto 1 a 1
      const row = activeCsvRows[compCsv[0]];
      const nido = nidoItems[compNido[0]];
      const diff = absDaysDiff(row.dateISO!, nido.date);
      const hint = computeConceptHint(row, nido);

      let reason: string;
      if (nido.isUnconfirmedScheduled) {
        reason =
          'Coincide por importe, signo y fecha con un recibo programado que aún está sin confirmar en Nido (todavía no resta del saldo registrado).';
      } else if (row.bankState === 'pending') {
        reason =
          'Movimiento pendiente en el banco con posible candidato ya anotado en Nido. Revisa cuando quede liquidado.';
      } else if (diff === 0) {
        reason = 'Coincide por importe exacto, signo y misma fecha.';
      } else {
        reason = `Coincide por importe exacto y signo (diferencia de ${diff} ${diff === 1 ? 'día' : 'días'}).`;
      }

      possibleMatches.push({
        csvRow: row,
        status: 'posible_coincidencia',
        pairedNidoId: nido.id,
        candidates: [{ nidoMovement: nido, daysDiff: diff, conceptHint: hint }],
        matchesUnconfirmedScheduled: nido.isUnconfirmedScheduled,
        reason,
      });
      continue;
    }

    // Componente ambiguo (|L| > 1 o |R| > 1): nunca damos por conciliados dos cobros iguales
    // ni emparejamos un mismo movimiento de Nido con dos filas a la vez.
    groupSeq += 1;
    const sampleRow = activeCsvRows[compCsv[0]];
    const dir = sampleRow.direction!;
    const amtCents = sampleRow.amountCents;

    let settledCsvCount = 0;
    let pendingCsvCount = 0;
    let settledCsvSignedCents = 0;
    for (const ci of compCsv) {
      const r = activeCsvRows[ci];
      if (r.bankState === 'pending') {
        pendingCsvCount += 1;
      } else {
        settledCsvCount += 1;
        settledCsvSignedCents += dir === 'inflow' ? r.amountCents : -r.amountCents;
      }
    }

    let confirmedNidoCount = 0;
    let unconfirmedNidoCount = 0;
    let confirmedNidoSignedCents = 0;
    for (const nj of compNido) {
      const n = nidoItems[nj];
      if (n.isUnconfirmedScheduled) {
        unconfirmedNidoCount += 1;
      } else {
        confirmedNidoCount += 1;
        confirmedNidoSignedCents += n.direction === 'inflow' ? n.amountCents : -n.amountCents;
      }
    }

    const netImbalanceCents = settledCsvSignedCents - confirmedNidoSignedCents;
    const amountText = formatEUR(fromCents(amtCents));
    const dirWord = dir === 'inflow' ? 'entradas' : 'cargos';

    let groupExplanation: string;
    if (compCsv.length === compNido.length) {
      groupExplanation = `Hay ${compCsv.length} ${dirWord} iguales de ${amountText} en fechas compatibles en ambos lados; no se dan por conciliados automáticamente porque no está claro cuál corresponde a cuál.`;
    } else if (compCsv.length > compNido.length) {
      const extra = compCsv.length - compNido.length;
      groupExplanation = `Hay ${compCsv.length} filas en el extracto y ${compNido.length} en Nido de ${amountText} en fechas compatibles: no se puede asignar el mismo movimiento de Nido a varias filas (sobra ${extra} en el extracto).`;
    } else {
      const extra = compNido.length - compCsv.length;
      groupExplanation = `Hay ${compCsv.length} fila(s) en el extracto y ${compNido.length} movimientos en Nido de ${amountText} en fechas compatibles (sobra ${extra} en Nido).`;
    }

    ambiguousGroups.push({
      groupId: `amb_${groupSeq}`,
      direction: dir,
      amountCents: amtCents,
      csvRowIndices: compCsv.map((ci) => activeCsvRows[ci].rowIndex),
      nidoMovementIds: compNido.map((nj) => nidoItems[nj].id),
      confirmedNidoCount,
      unconfirmedNidoCount,
      settledCsvCount,
      pendingCsvCount,
      netImbalanceCents,
      explanation: groupExplanation,
    });

    for (const ci of compCsv) {
      const r = activeCsvRows[ci];
      const candidates: CsvCandidateLink[] = csvAdj[ci]
        .map((nj) => {
          const n = nidoItems[nj];
          return {
            nidoMovement: n,
            daysDiff: absDaysDiff(r.dateISO!, n.date),
            conceptHint: computeConceptHint(r, n),
          };
        })
        .sort((a, b) => {
          if (a.daysDiff !== b.daysDiff) return a.daysDiff - b.daysDiff;
          if (Boolean(a.conceptHint) !== Boolean(b.conceptHint)) {
            return a.conceptHint ? -1 : 1;
          }
          return a.nidoMovement.date.localeCompare(b.nidoMovement.date);
        });

      multipleMatches.push({
        csvRow: r,
        status: 'varias_coincidencias',
        pairedNidoId: null,
        candidates,
        matchesUnconfirmedScheduled: candidates.some((c) => c.nidoMovement.isUnconfirmedScheduled),
        reason: groupExplanation,
      });
    }
  }

  // 5) Movimientos de Nido sin ningún candidato en el extracto
  for (let j = 0; j < nidoItems.length; j += 1) {
    if (visitedNido[j]) continue;
    const n = nidoItems[j];
    if (n.isUnconfirmedScheduled) {
      unconfirmedScheduledOnlyInNido.push(n);
    } else {
      onlyInNido.push(n);
    }
  }

  // 6) Explicación contable de qué parte de la diferencia cubren los candidatos y cuál queda sin explicar
  let soloExtractoSettledNetCents = 0;
  let soloExtractoPendingNetCents = 0;
  for (const item of onlyInCsv) {
    const signedCents =
      item.csvRow.direction === 'inflow' ? item.csvRow.amountCents : -item.csvRow.amountCents;
    if (item.csvRow.bankState === 'pending') {
      soloExtractoPendingNetCents += signedCents;
    } else {
      soloExtractoSettledNetCents += signedCents;
    }
  }

  // Un movimiento confirmado que solo está en Nido afecta a (banco - Nido) con signo opuesto:
  // - Gasto (-50) solo en Nido -> Nido es 50 € menor que el banco -> (banco - Nido) = +50 €
  // - Aportación (+200) solo en Nido -> Nido es 200 € mayor que el banco -> (banco - Nido) = -200 €
  let soloNidoNetCents = 0;
  for (const n of onlyInNido) {
    const nidoSignedCents = n.direction === 'inflow' ? n.amountCents : -n.amountCents;
    soloNidoNetCents -= nidoSignedCents;
  }

  // Recibo programado sin confirmar en Nido con candidato único liquidado en el CSV:
  // En Nido aún no resta del saldo, pero el banco ya lo cobró -> explica -importe sobre (banco - Nido).
  let unconfirmedScheduledMatchedNetCents = 0;
  for (const m of possibleMatches) {
    if (m.matchesUnconfirmedScheduled && m.csvRow.bankState !== 'pending') {
      const signedCents =
        m.csvRow.direction === 'inflow' ? m.csvRow.amountCents : -m.csvRow.amountCents;
      unconfirmedScheduledMatchedNetCents += signedCents;
    }
  }

  let ambiguousGroupsNetCents = 0;
  for (const g of ambiguousGroups) {
    ambiguousGroupsNetCents += g.netImbalanceCents;
  }

  const canExplainCurrentBalance =
    openingIntervalStatus === 'after_opening' ||
    openingIntervalStatus === 'partially_before_opening';

  const explainedNetCents = canExplainCurrentBalance
    ? soloExtractoSettledNetCents +
      soloNidoNetCents +
      unconfirmedScheduledMatchedNetCents +
      ambiguousGroupsNetCents
    : 0;
  const pendingBankRowsNetCents = canExplainCurrentBalance ? soloExtractoPendingNetCents : 0;

  const hasTargetDifference =
    canExplainCurrentBalance && targetDifference !== null && Number.isFinite(targetDifference);
  const targetDiffCents = hasTargetDifference ? toCents(targetDifference!) : null;
  const unexplainedRemainderCents =
    targetDiffCents !== null ? targetDiffCents - explainedNetCents : null;
  const unexplainedRemainderIncludingPendingCents =
    targetDiffCents !== null
      ? targetDiffCents - (explainedNetCents + pendingBankRowsNetCents)
      : null;

  let summaryText: string;
  let remainderText: string;

  if (!canExplainCurrentBalance) {
    summaryText =
      openingIntervalStatus === 'entirely_before_opening'
        ? 'Intervalo anterior al saldo de partida: los movimientos de este rango no explican diferencias del saldo actual.'
        : 'Sin saldo de partida configurado: se muestran los candidatos del intervalo, pero no se puede calcular una diferencia de saldo.';
    remainderText =
      openingIntervalStatus === 'entirely_before_opening'
        ? 'Elige un intervalo desde la fecha del saldo de partida para analizar diferencias del saldo actual.'
        : 'Configura el saldo de partida y comprueba el saldo para medir qué parte de la diferencia cubren estos movimientos.';
  } else if (targetDiffCents === null) {
    summaryText =
      explainedNetCents === 0
        ? 'Los candidatos liquidados de este intervalo tienen un efecto neto de 0,00 € sobre la diferencia entre banco y Nido.'
        : `Los candidatos liquidados de este intervalo suman un efecto neto de ${
            explainedNetCents > 0 ? '+' : ''
          }${formatEUR(fromCents(explainedNetCents))} sobre (banco − Nido).`;
    remainderText =
      'Introduce el saldo que ves en el banco en «Comprobar saldo» para saber qué parte exacta de la diferencia cubren estos candidatos y qué parte queda sin explicar.';
  } else if (targetDiffCents === 0 && explainedNetCents === 0) {
    summaryText = 'El saldo del banco coincide con Nido y no hay descuadre neto en los candidatos liquidados del intervalo.';
    remainderText =
      pendingBankRowsNetCents !== 0
        ? `Hay cargos pendientes en el banco por ${formatEUR(Math.abs(fromCents(pendingBankRowsNetCents)))} sin liquidar todavía.`
        : 'Sin importe pendiente de explicar.';
  } else {
    const absTarget = formatEUR(Math.abs(fromCents(targetDiffCents)));
    const targetPhrase =
      targetDiffCents > 0
        ? `En el banco hay ${absTarget} más que en Nido`
        : targetDiffCents < 0
          ? `En el banco hay ${absTarget} menos que en Nido`
          : 'El saldo del banco coincide con Nido';

    summaryText = `${targetPhrase}. Los candidatos liquidados de este intervalo explican ${
      explainedNetCents > 0 ? '+' : ''
    }${formatEUR(fromCents(explainedNetCents))}.`;

    if (unexplainedRemainderCents === 0) {
      remainderText =
        'Quedan 0,00 € sin explicar: los candidatos encontrados en este intervalo cubren exactamente la diferencia detectada.';
    } else if (
      pendingBankRowsNetCents !== 0 &&
      unexplainedRemainderIncludingPendingCents === 0
    ) {
      remainderText = `Con los movimientos liquidados quedarían ${formatEUR(
        Math.abs(fromCents(unexplainedRemainderCents!))
      )} sin explicar, pero coinciden exactamente con los cargos pendientes en el banco (${formatEUR(
        Math.abs(fromCents(pendingBankRowsNetCents))
      )}).`;
    } else {
      const remSigned = `${unexplainedRemainderCents! > 0 ? '+' : ''}${formatEUR(
        fromCents(unexplainedRemainderCents!)
      )}`;
      remainderText = `Quedan ${remSigned} sin explicar en este intervalo (puede deberse a movimientos fuera del intervalo, comisiones, fechas límite o al saldo de partida).`;
    }
  }

  return {
    account,
    startDate,
    endDate,
    dateToleranceDays,
    signConvention,
    openingBalance: opening,
    openingIntervalStatus,
    openingNotice,
    productFilter,
    distinctProducts,
    comparedCsvRowsCount: activeCsvRows.length,
    beforeOpeningCsvRowsCount,
    outsideIntervalCsvRowsCount,
    skippedRevertedCsvRowsCount,
    invalidCsvRowsCount,
    pendingBankCsvRowsCount,
    possibleMatches,
    multipleMatches,
    onlyInCsv,
    onlyInNido,
    unconfirmedScheduledOnlyInNido,
    ambiguousGroups,
    csvBalanceInfo,
    differenceExplanation: {
      canExplainCurrentBalance,
      hasTargetDifference,
      targetDifference: hasTargetDifference ? roundCents(targetDifference!) : null,
      explainedNet: fromCents(explainedNetCents),
      pendingBankRowsNet: fromCents(pendingBankRowsNetCents),
      unexplainedRemainder:
        unexplainedRemainderCents !== null ? fromCents(unexplainedRemainderCents) : null,
      unexplainedRemainderIncludingPending:
        unexplainedRemainderIncludingPendingCents !== null
          ? fromCents(unexplainedRemainderIncludingPendingCents)
          : null,
      soloExtractoSettledNet: fromCents(soloExtractoSettledNetCents),
      soloExtractoPendingNet: fromCents(soloExtractoPendingNetCents),
      soloNidoNet: fromCents(soloNidoNetCents),
      unconfirmedScheduledMatchedNet: fromCents(unconfirmedScheduledMatchedNetCents),
      ambiguousGroupsNet: fromCents(ambiguousGroupsNetCents),
      summaryText,
      remainderText,
    },
  };
}
