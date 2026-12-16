import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSearch,
  Info,
  Upload,
  X,
} from 'lucide-react';
import { useNido } from '../context/NidoContext';
import {
  computeAccountBalanceCheck,
  type BalanceCheckSameDayMode,
} from '../domain/accountBalances';
import {
  buildStatementPreviewRows,
  detectCsvSignConvention,
  detectStatementDateBounds,
  extractDistinctProducts,
  guessStatementColumnMapping,
  parseStatementCsvLocally,
  reconcileStatementWithNido,
  suggestProductFilterForAccount,
  type CsvSignConvention,
  type CsvStatementColumnMapping,
  type NidoComparableMovement,
} from '../domain/csvBalanceReview';
import type { CsvDelimiter } from '../domain/csvImport';
import { formatDateES, formatEUR, getTodayLocalISO } from '../domain/finance';
import {
  COMMON_ACCOUNT_ID,
  type AccountMovementAccount,
  type Transaction,
} from '../types/nido';

export interface CsvBalanceReviewModalProps {
  open: boolean;
  onClose: () => void;
  initialAccount: AccountMovementAccount;
  initialBankBalanceInput?: string;
  initialReferenceDate?: string;
  initialSameDayMode?: BalanceCheckSameDayMode;
}

type ResultTab =
  | 'todos'
  | 'solo_extracto'
  | 'solo_nido'
  | 'varias_coincidencias'
  | 'posible_coincidencia';

const SIGN_CONVENTION_OPTIONS: Array<{
  id: CsvSignConvention;
  label: string;
  detail: string;
}> = [
  {
    id: 'negative_outflow',
    label: 'Negativo (−) = salida · Positivo (+) = entrada',
    detail: 'Estándar en la mayoría de bancos (Revolut, BBVA, Santander, CaixaBank...).',
  },
  {
    id: 'positive_outflow',
    label: 'Positivo (+) = salida · Negativo (−) = entrada',
    detail: 'Extractos de tarjeta o listados donde los cargos aparecen en positivo.',
  },
  {
    id: 'all_outflow',
    label: 'Todos son salidas (cargos sin signo)',
    detail: 'Todas las filas del extracto corresponden a pagos, recibos o retiradas.',
  },
  {
    id: 'all_inflow',
    label: 'Todos son entradas (ingresos sin signo)',
    detail: 'Todas las filas del extracto corresponden a ingresos o aportaciones.',
  },
];

function shiftIsoDateDays(dateISO: string, deltaDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return dateISO;
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getDefaultStartDate(
  referenceDate: string,
  openingRefDate: string | null | undefined
): string {
  if (openingRefDate && /^\d{4}-\d{2}-\d{2}$/.test(openingRefDate) && openingRefDate <= referenceDate) {
    return openingRefDate;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    return `${referenceDate.slice(0, 7)}-01`;
  }
  const today = getTodayLocalISO();
  return `${today.slice(0, 7)}-01`;
}

function formatSignedEUR(amount: number): string {
  if (amount > 0) return `+${formatEUR(amount)}`;
  if (amount < 0) return `−${formatEUR(Math.abs(amount))}`;
  return formatEUR(0);
}

/**
 * Herramienta de solo lectura «Revisar extracto CSV» (solo modo Avanzado).
 * - Procesa el archivo estrictamente en memoria del dispositivo.
 * - Nunca crea gastos, nunca confirma cargos, nunca ajusta saldos ni guarda filas en Firestore/logs/backups.
 * - Reutiliza el parser y el mapeo de columnas del importador bancario actual.
 */
export const CsvBalanceReviewModal: React.FC<CsvBalanceReviewModalProps> = ({
  open,
  onClose,
  initialAccount,
  initialBankBalanceInput = '',
  initialReferenceDate,
  initialSameDayMode = 'include_same_day',
}) => {
  const {
    household,
    householdId,
    memberA,
    memberB,
    accountMovements,
    recentTransactions,
    monthTransactions,
    repo,
    navigateToMensualFromAskNido,
    navigateToSavingsMovement,
  } = useNido();

  const todayISO = getTodayLocalISO();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [account, setAccount] = useState<AccountMovementAccount>(initialAccount);
  const [startDate, setStartDate] = useState<string>(() => {
    const ref = initialReferenceDate || todayISO;
    const opening =
      initialAccount === COMMON_ACCOUNT_ID
        ? household?.commonAccountOpeningBalance
        : household?.savingsAccountOpeningBalance;
    return getDefaultStartDate(ref, opening?.referenceDate);
  });
  const [endDate, setEndDate] = useState<string>(initialReferenceDate || todayISO);
  const [sameDayMode, setSameDayMode] = useState<BalanceCheckSameDayMode>(initialSameDayMode);
  const [bankBalanceInput, setBankBalanceInput] = useState<string>(initialBankBalanceInput);
  const [dateToleranceDays, setDateToleranceDays] = useState<number>(3);

  // Estado estrictamente efímero del CSV en memoria local (nunca se persiste)
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string>('');
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(';');
  const [hasHeader, setHasHeader] = useState<boolean>(true);
  const [mapping, setMapping] = useState<CsvStatementColumnMapping>({
    dateIndex: 0,
    conceptIndex: 1,
    amountIndex: 2,
    productIndex: null,
    stateIndex: null,
    balanceIndex: null,
    feeIndex: null,
    typeIndex: null,
    directionIndex: null,
  });
  const [productFilter, setProductFilter] = useState<string>('all');
  const [manualSignConvention, setManualSignConvention] = useState<CsvSignConvention | null>(null);
  const [showSignSelector, setShowSignSelector] = useState<boolean>(false);
  const [showOptionalColumns, setShowOptionalColumns] = useState<boolean>(false);
  const [showAllPreviewRows, setShowAllPreviewRows] = useState<boolean>(false);
  const [resultTab, setResultTab] = useState<ResultTab>('todos');
  const [error, setError] = useState<string | null>(null);

  // Lectura puntual de histórico compartido solo si el intervalo de Cuenta común va más atrás que recentTransactions
  const [extraSharedTransactions, setExtraSharedTransactions] = useState<Transaction[] | null>(null);
  const [loadingExtraHistory, setLoadingExtraHistory] = useState<boolean>(false);

  // Reiniciar estado efímero al abrir/cerrar para no retener filas CSV en memoria
  useEffect(() => {
    if (!open) {
      setRawText('');
      setFileName(null);
      setManualSignConvention(null);
      setShowSignSelector(false);
      setShowOptionalColumns(false);
      setShowAllPreviewRows(false);
      setProductFilter('all');
      setResultTab('todos');
      setError(null);
      return;
    }
    const rawRef = initialReferenceDate || todayISO;
    const ref =
      initialSameDayMode === 'exclude_same_day' ? shiftIsoDateDays(rawRef, -1) : rawRef;
    const opening =
      initialAccount === COMMON_ACCOUNT_ID
        ? household?.commonAccountOpeningBalance
        : household?.savingsAccountOpeningBalance;
    setAccount(initialAccount);
    setEndDate(ref);
    setStartDate(getDefaultStartDate(ref, opening?.referenceDate));
    setSameDayMode('include_same_day');
    setBankBalanceInput(initialBankBalanceInput);
    setDateToleranceDays(3);
    setError(null);
  }, [
    open,
    initialAccount,
    initialBankBalanceInput,
    initialReferenceDate,
    initialSameDayMode,
    todayISO,
    household?.commonAccountOpeningBalance,
    household?.savingsAccountOpeningBalance,
  ]);

  // Cerrar con tecla Escape
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const memberLabel = useMemo(() => {
    return (uid: string) => {
      if (memberA && uid === memberA.uid) return memberA.displayName.split(' ')[0] || 'Persona A';
      if (memberB && uid === memberB.uid) return memberB.displayName.split(' ')[0] || 'Pareja';
      return 'Miembro';
    };
  }, [memberA, memberB]);

  const openingBalance =
    account === COMMON_ACCOUNT_ID
      ? household?.commonAccountOpeningBalance ?? null
      : household?.savingsAccountOpeningBalance ?? null;

  // Combinar transacciones ya en memoria + lectura puntual si hace falta mirar más atrás
  const earliestRecentMonthKey = useMemo(() => {
    let minMk = '';
    for (const tx of recentTransactions) {
      if (!minMk || tx.monthKey < minMk) minMk = tx.monthKey;
    }
    return minMk;
  }, [recentTransactions]);

  useEffect(() => {
    if (!open || !householdId || account !== COMMON_ACCOUNT_ID) return;
    if (extraSharedTransactions !== null) return;
    const startMk = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate.slice(0, 7) : '';
    const needsOlder =
      Boolean(startMk) &&
      (recentTransactions.length === 0 || (earliestRecentMonthKey !== '' && startMk < earliestRecentMonthKey));
    if (!needsOlder) return;

    let cancelled = false;
    setLoadingExtraHistory(true);
    repo
      .fetchSharedTransactions(householdId)
      .then((txs) => {
        if (!cancelled) setExtraSharedTransactions(txs);
      })
      .catch(() => {
        // Fallback silencioso a las transacciones ya disponibles en memoria
      })
      .finally(() => {
        if (!cancelled) setLoadingExtraHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    householdId,
    account,
    startDate,
    earliestRecentMonthKey,
    recentTransactions.length,
    extraSharedTransactions,
    repo,
  ]);

  const allSharedTransactions = useMemo(() => {
    const map = new Map<string, Transaction>();
    if (extraSharedTransactions) {
      for (const tx of extraSharedTransactions) map.set(tx.id, tx);
    }
    for (const tx of recentTransactions) map.set(tx.id, tx);
    for (const tx of monthTransactions) map.set(tx.id, tx);
    return Array.from(map.values());
  }, [extraSharedTransactions, recentTransactions, monthTransactions]);

  // Parseo local reutilizando csvImport
  const parsedCsv = useMemo(() => {
    if (!rawText.trim()) return { repairedText: '', delimiter, matrix: [] as string[][] };
    return parseStatementCsvLocally(rawText, delimiter);
  }, [rawText, delimiter]);

  const headers = useMemo(() => {
    if (parsedCsv.matrix.length === 0) return [];
    const first = parsedCsv.matrix[0];
    if (hasHeader) return first.map((h, i) => h || `Columna ${i + 1}`);
    return first.map((_, i) => `Columna ${i + 1}`);
  }, [parsedCsv.matrix, hasHeader]);

  const dataRows = useMemo(() => {
    if (parsedCsv.matrix.length === 0) return [];
    return hasHeader ? parsedCsv.matrix.slice(1) : parsedCsv.matrix;
  }, [parsedCsv.matrix, hasHeader]);

  const distinctProducts = useMemo(
    () => extractDistinctProducts(dataRows, mapping.productIndex),
    [dataRows, mapping.productIndex]
  );

  // Actualizar sugerencia de subcuenta al cambiar entre Cuenta común y Cuenta de ahorro si hay varios productos
  const handleSwitchAccount = (nextAccount: AccountMovementAccount) => {
    setAccount(nextAccount);
    const nextOpening =
      nextAccount === COMMON_ACCOUNT_ID
        ? household?.commonAccountOpeningBalance
        : household?.savingsAccountOpeningBalance;
    if (nextOpening && startDate < nextOpening.referenceDate && endDate >= nextOpening.referenceDate) {
      // Mantiene el intervalo del usuario si ya había cargado un CSV; si no, ajusta inicio al saldo de partida
      if (!rawText.trim()) {
        setStartDate(getDefaultStartDate(endDate, nextOpening.referenceDate));
      }
    }
    if (distinctProducts.length >= 2) {
      setProductFilter(suggestProductFilterForAccount(distinctProducts, nextAccount));
    }
    setManualSignConvention(null);
    setResultTab('todos');
  };

  const signAnalysis = useMemo(
    () => detectCsvSignConvention(dataRows, mapping, productFilter),
    [dataRows, mapping, productFilter]
  );

  const effectiveSignConvention: CsvSignConvention | null =
    manualSignConvention ?? (signAnalysis.isClear ? signAnalysis.detectedConvention : null);

  const previewRows = useMemo(
    () => buildStatementPreviewRows(dataRows, mapping, effectiveSignConvention, productFilter),
    [dataRows, mapping, effectiveSignConvention, productFilter]
  );

  const statementBounds = useMemo(() => detectStatementDateBounds(previewRows), [previewRows]);

  const parsedBankBalance = useMemo(() => {
    const clean = bankBalanceInput.trim().replace(/\s+/g, '').replace('€', '').replace(',', '.');
    if (clean === '') return null;
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * 100) / 100;
  }, [bankBalanceInput]);

  // Calcular diferencia objetivo de Comprobar saldo (en memoria, solo lectura)
  const balanceCheckAtEnd = useMemo(() => {
    if (parsedBankBalance === null || !openingBalance || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return null;
    }
    return computeAccountBalanceCheck({
      account,
      openingBalance,
      bankBalance: parsedBankBalance,
      referenceDate: endDate,
      sameDayMode,
      accountMovements,
      transactions: account === COMMON_ACCOUNT_ID ? allSharedTransactions : undefined,
    });
  }, [
    parsedBankBalance,
    openingBalance,
    endDate,
    account,
    sameDayMode,
    accountMovements,
    allSharedTransactions,
  ]);

  const isDateRangeValid =
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDate) &&
    startDate <= endDate;

  const reviewResult = useMemo(() => {
    if (!open || previewRows.length === 0 || !effectiveSignConvention || !isDateRangeValid) {
      return null;
    }
    return reconcileStatementWithNido({
      account,
      startDate,
      endDate,
      dateToleranceDays,
      signConvention: effectiveSignConvention,
      previewRows,
      hasBalanceColumnMapped: mapping.balanceIndex !== null,
      productFilter,
      distinctProducts,
      openingBalance,
      accountMovements,
      transactions: account === COMMON_ACCOUNT_ID ? allSharedTransactions : [],
      memberLabel,
      targetDifference:
        balanceCheckAtEnd && balanceCheckAtEnd.canCompare ? balanceCheckAtEnd.difference : null,
    });
  }, [
    open,
    previewRows,
    effectiveSignConvention,
    isDateRangeValid,
    account,
    startDate,
    endDate,
    dateToleranceDays,
    mapping.balanceIndex,
    productFilter,
    distinctProducts,
    openingBalance,
    accountMovements,
    allSharedTransactions,
    memberLabel,
    balanceCheckAtEnd,
  ]);

  const loadCsvContent = (text: string, sourceName: string | null = null) => {
    setError(null);
    const initial = parseStatementCsvLocally(text);
    setDelimiter(initial.delimiter);
    setRawText(text);
    setFileName(sourceName);
    setManualSignConvention(null);
    setShowSignSelector(false);
    setShowAllPreviewRows(false);
    setResultTab('todos');

    if (initial.matrix.length > 0) {
      const guessed = guessStatementColumnMapping(initial.matrix[0]);
      setMapping(guessed);
      const rowsAfterHeader = hasHeader ? initial.matrix.slice(1) : initial.matrix;
      const prods = extractDistinctProducts(rowsAfterHeader, guessed.productIndex);
      setProductFilter(prods.length >= 2 ? suggestProductFilterForAccount(prods, account) : 'all');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      loadCsvContent(content, file.name);
    } catch {
      setError('No se pudo leer el archivo CSV en este dispositivo.');
    }
  };

  // Navegación estrictamente de lectura al movimiento existente en Nido
  const handleGoToMovement = (mov: NidoComparableMovement) => {
    onClose();
    if (mov.account === 'ahorro') {
      navigateToSavingsMovement(mov.id);
      return;
    }
    if (mov.source === 'account_movement') {
      navigateToMensualFromAskNido({
        monthKey: mov.monthKey,
        section: 'common_account',
        openCommonLedger: true,
        highlightAccountMovementId: mov.id,
      });
      return;
    }
    if (mov.isUnconfirmedScheduled) {
      navigateToMensualFromAskNido({
        monthKey: mov.monthKey,
        section: 'common_account',
        highlightAccountMovementId: mov.id,
      });
      return;
    }
    navigateToMensualFromAskNido({
      monthKey: mov.monthKey,
      section: 'transactions',
      payerId: COMMON_ACCOUNT_ID,
      searchQuery: '',
      highlightTxId: mov.id,
    });
  };

  if (!open) return null;

  const visiblePreviewRows = showAllPreviewRows ? previewRows : previewRows.slice(0, 12);
  const accountLabel = account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';

  return (
    <div
      data-testid="csv-balance-review-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-review-title"
    >
      <div className="w-full sm:max-w-5xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 max-h-[92vh] flex flex-col">
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 shrink-0 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
              <FileSearch className="w-5 h-5" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <h2 id="csv-review-title" className="font-display text-lg font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                Revisar extracto CSV
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Solo lectura en este dispositivo: analiza diferencias entre el banco y Nido sin crear gastos, sin confirmar cargos, sin ajustar saldos ni guardar el archivo.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="csv-review-close-btn"
            aria-label="Cerrar revisión de extracto CSV"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-[#DC4C3E]/10 text-[#B42318] dark:text-[#FCA5A5] px-3.5 py-2.5 text-xs font-medium shrink-0"
          >
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-5 pr-0.5">
          {/* 1. Cuenta, intervalo y saldo bancario de referencia (opcional) */}
          <section aria-label="Cuenta e intervalo de revisión" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="group"
                aria-label="Elegir cuenta a revisar"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              >
                <button
                  type="button"
                  data-testid="csv-review-account-common"
                  aria-pressed={account === COMMON_ACCOUNT_ID}
                  onClick={() => handleSwitchAccount(COMMON_ACCOUNT_ID)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    account === COMMON_ACCOUNT_ID
                      ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0F1F24] dark:hover:text-white'
                  }`}
                >
                  Cuenta común
                </button>
                <button
                  type="button"
                  data-testid="csv-review-account-savings"
                  aria-pressed={account === 'ahorro'}
                  onClick={() => handleSwitchAccount('ahorro')}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    account === 'ahorro'
                      ? 'bg-white dark:bg-[#132025] text-[#15803D] dark:text-[#4ADE80] shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0F1F24] dark:hover:text-white'
                  }`}
                >
                  Cuenta de ahorro
                </button>
              </div>

              {openingBalance ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Saldo de partida ({accountLabel}): {formatEUR(openingBalance.amount)} · desde{' '}
                  {formatDateES(openingBalance.referenceDate)}
                </p>
              ) : (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  {accountLabel} sin saldo de partida configurado
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Desde
                </span>
                <input
                  type="date"
                  data-testid="csv-review-start-date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Hasta
                </span>
                <input
                  type="date"
                  data-testid="csv-review-end-date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Margen de fecha
                </span>
                <select
                  data-testid="csv-review-date-tolerance"
                  value={dateToleranceDays}
                  onChange={(e) => setDateToleranceDays(Number(e.target.value))}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs font-semibold"
                >
                  <option value={0}>Mismo día (±0 días)</option>
                  <option value={1}>±1 día</option>
                  <option value={3}>±3 días (recomendado)</option>
                  <option value={5}>±5 días</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Saldo del banco a fin de rango (€)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="csv-review-bank-balance"
                  value={bankBalanceInput}
                  onChange={(e) => setBankBalanceInput(e.target.value)}
                  placeholder="Opcional · ej. 751,35"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs font-semibold tabular-nums"
                />
              </label>
            </div>

            {!isDateRangeValid && (
              <p className="text-xs font-semibold text-[#B42318] dark:text-[#FCA5A5]">
                La fecha «Desde» debe ser anterior o igual a «Hasta».
              </p>
            )}

            {statementBounds.minDate &&
              statementBounds.maxDate &&
              (statementBounds.minDate !== startDate || statementBounds.maxDate !== endDate) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    Fechas detectadas en el extracto: {formatDateES(statementBounds.minDate)} –{' '}
                    {formatDateES(statementBounds.maxDate)}
                  </span>
                  <button
                    type="button"
                    data-testid="csv-review-apply-statement-range-btn"
                    onClick={() => {
                      setStartDate(statementBounds.minDate!);
                      setEndDate(statementBounds.maxDate!);
                    }}
                    className="min-h-[36px] px-3 rounded-lg border border-[#0E5A64]/35 text-[#0E5A64] dark:text-[#5EEAD4] font-semibold hover:bg-[#0E5A64]/8 whitespace-nowrap"
                  >
                    Usar intervalo del extracto
                  </button>
                </div>
              )}
          </section>

          {/* 2. Carga local del archivo CSV */}
          <section
            aria-label="Cargar archivo CSV en el dispositivo"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/50 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  data-testid="csv-review-file-input"
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  data-testid="csv-review-upload-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  <span>Subir extracto CSV</span>
                </button>
                {fileName && (
                  <span className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-[240px]">
                    {fileName}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-600 dark:text-slate-400">Separador:</span>
                {([';', ','] as const).map((del) => (
                  <button
                    key={del}
                    type="button"
                    onClick={() => setDelimiter(del)}
                    className={`min-h-[40px] px-3 rounded-lg border font-mono font-bold whitespace-nowrap ${
                      delimiter === del
                        ? 'border-[#0E5A64] bg-[#0E5A64] text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#132025]'
                    }`}
                  >
                    {del === ';' ? ';' : ','}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              aria-label="O pega aquí el contenido del extracto CSV"
              data-testid="csv-review-textarea"
              rows={3}
              value={rawText}
              onChange={(e) => loadCsvContent(e.target.value, null)}
              placeholder="O pega aquí las líneas del extracto bancario (CSV con , o ;) — se procesa únicamente en tu dispositivo..."
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] font-mono text-xs"
            />

            {/* Mapeo de columnas (reutilizando detección de la importación bancaria) */}
            {headers.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Columna Fecha
                    </span>
                    <select
                      aria-label="Columna Fecha"
                      value={mapping.dateIndex}
                      onChange={(e) =>
                        setMapping((m) => ({ ...m, dateIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs"
                    >
                      {headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Columna Concepto
                    </span>
                    <select
                      aria-label="Columna Concepto"
                      value={mapping.conceptIndex}
                      onChange={(e) =>
                        setMapping((m) => ({ ...m, conceptIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs"
                    >
                      {headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Columna Importe
                    </span>
                    <select
                      aria-label="Columna Importe"
                      value={mapping.amountIndex}
                      onChange={(e) =>
                        setMapping((m) => ({ ...m, amountIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs"
                    >
                      {headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Filtro por producto / subcuenta cuando el CSV mezcla varias (ej. Revolut Actual y Depósito) */}
                {distinctProducts.length >= 2 && (
                  <div
                    data-testid="csv-review-product-filter-box"
                    className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs"
                  >
                    <p className="text-slate-700 dark:text-slate-200">
                      Este CSV incluye varias subcuentas ({distinctProducts.join(' · ')}). Compara solo el lado de {accountLabel}:
                    </p>
                    <select
                      aria-label="Filtrar por producto o subcuenta del extracto"
                      data-testid="csv-review-product-select"
                      value={productFilter}
                      onChange={(e) => {
                        setProductFilter(e.target.value);
                        setManualSignConvention(null);
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-[#0E5A64]/45 bg-white dark:bg-[#0B1417] text-xs font-semibold"
                    >
                      <option value="all">Todas las subcuentas</option>
                      {distinctProducts.map((prod) => (
                        <option key={prod} value={prod}>
                          {prod}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasHeader}
                      onChange={(e) => setHasHeader(e.target.checked)}
                      className="w-4 h-4 accent-[#0E5A64]"
                    />
                    <span>La primera fila son cabeceras</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowOptionalColumns((v) => !v)}
                    className="min-h-[36px] px-2.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 inline-flex items-center gap-1 font-medium"
                  >
                    <span>Columnas opcionales (estado, subcuenta, saldo)</span>
                    {showOptionalColumns ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {showOptionalColumns && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                    {(
                      [
                        { key: 'productIndex', label: 'Subcuenta / Producto' },
                        { key: 'stateIndex', label: 'Estado (Completado/Pendiente)' },
                        { key: 'balanceIndex', label: 'Saldo (opcional)' },
                        { key: 'directionIndex', label: 'Signo / Sentido (opcional)' },
                      ] as const
                    ).map((opt) => (
                      <label key={opt.key} className="block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          {opt.label}
                        </span>
                        <select
                          value={mapping[opt.key] === null ? '' : String(mapping[opt.key])}
                          onChange={(e) => {
                            const val = e.target.value === '' ? null : Number(e.target.value);
                            setMapping((m) => ({ ...m, [opt.key]: val }));
                            if (opt.key === 'productIndex') setProductFilter('all');
                            if (opt.key === 'directionIndex') setManualSignConvention(null);
                          }}
                          className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1417] text-xs"
                        >
                          <option value="">Ninguna</option>
                          {headers.map((h, i) => (
                            <option key={i} value={i}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. Convención de signos (obligatorio elegir si no está clara) + Vista previa */}
          {previewRows.length > 0 && (
            <section aria-label="Vista previa y convención de signos" className="space-y-3">
              {(!effectiveSignConvention || showSignSelector) ? (
                <div
                  data-testid="csv-sign-convention-prompt"
                  className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-3 text-xs"
                >
                  <div className="flex items-start gap-2 text-amber-950 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">
                        {!effectiveSignConvention
                          ? 'Elige la convención de entradas y salidas antes de comparar'
                          : 'Cambiar convención de entradas y salidas'}
                      </p>
                      <p className="opacity-90">{signAnalysis.reason}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SIGN_CONVENTION_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`csv-sign-option-${opt.id}`}
                        onClick={() => {
                          setManualSignConvention(opt.id);
                          setShowSignSelector(false);
                        }}
                        className={`text-left p-3 rounded-xl border transition-colors ${
                          effectiveSignConvention === opt.id
                            ? 'border-[#0E5A64] bg-[#0E5A64]/10 dark:bg-[#2AA1AE]/20'
                            : 'border-amber-200 dark:border-amber-800/60 bg-white dark:bg-[#132025] hover:border-[#0E5A64]/50'
                        }`}
                      >
                        <p className="font-bold text-[#0F1F24] dark:text-[#F0F5F6]">{opt.label}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                          {opt.detail}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    Convención de signos:{' '}
                    <strong className="text-[#0F1F24] dark:text-[#F0F5F6]">
                      {effectiveSignConvention === 'direction_column'
                        ? 'Según columna de signo/sentido'
                        : SIGN_CONVENTION_OPTIONS.find((o) => o.id === effectiveSignConvention)?.label}
                    </strong>
                  </span>
                  <button
                    type="button"
                    data-testid="csv-change-sign-convention-btn"
                    onClick={() => setShowSignSelector(true)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Cambiar convención
                  </button>
                </div>
              )}

              {/* Tabla de vista previa: Fecha, Concepto, Signo, Importe */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <p className="font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    Vista previa del archivo ({previewRows.length} filas)
                  </p>
                  {previewRows.length > 12 && (
                    <button
                      type="button"
                      onClick={() => setShowAllPreviewRows((v) => !v)}
                      className="text-[#0E5A64] dark:text-[#5EEAD4] font-semibold hover:underline"
                    >
                      {showAllPreviewRows
                        ? 'Mostrar menos'
                        : `Ver todas (${previewRows.length})`}
                    </button>
                  )}
                </div>

                <div
                  data-testid="csv-review-preview-table"
                  className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"
                >
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-semibold">Fecha</th>
                        <th className="py-2 px-3 font-semibold">Concepto</th>
                        <th className="py-2 px-3 font-semibold">Signo</th>
                        <th className="py-2 px-3 font-semibold text-right">Importe</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {visiblePreviewRows.map((row) => (
                        <tr
                          key={row.rowIndex}
                          className={
                            row.error || row.bankState === 'reverted'
                              ? 'opacity-55 bg-slate-50/50 dark:bg-slate-900/30'
                              : undefined
                          }
                        >
                          <td className="py-2 px-3 whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                            {row.dateISO ? formatDateES(row.dateISO) : row.rawDate || '—'}
                          </td>
                          <td className="py-2 px-3 min-w-[180px]">
                            <p className="font-medium text-[#0F1F24] dark:text-[#F0F5F6] truncate max-w-[340px]">
                              {row.concept}
                            </p>
                            {(row.bankState === 'pending' ||
                              row.bankState === 'reverted' ||
                              row.error ||
                              row.product) && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {[
                                  row.product || null,
                                  row.bankState === 'pending' ? 'Pendiente en el banco' : null,
                                  row.bankState === 'reverted' ? 'Revertido / excluido' : null,
                                  row.error,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {row.direction === 'inflow' ? (
                              <span className="font-semibold text-[#15803D] dark:text-[#4ADE80]">
                                Entrada (+)
                              </span>
                            ) : row.direction === 'outflow' ? (
                              <span className="font-semibold text-[#B42318] dark:text-[#FCA5A5]">
                                Salida (−)
                              </span>
                            ) : (
                              <span className="text-amber-800 dark:text-amber-300 font-semibold">
                                Sin definir
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num font-semibold whitespace-nowrap">
                            {row.effectiveSignedAmount !== null
                              ? formatSignedEUR(row.effectiveSignedAmount)
                              : row.rawSignedAmount !== null
                                ? formatEUR(Math.abs(row.rawSignedAmount))
                                : row.rawAmount || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* 4. Resultados de la comparación */}
          {reviewResult && (
            <section
              data-testid="csv-review-results"
              aria-label="Resultado de la comparación con Nido"
              className="space-y-4 pt-3 border-t border-slate-200 dark:border-slate-800"
            >
              {loadingExtraHistory && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cargando histórico compartido del intervalo...
                </p>
              )}

              {/* Aviso de intervalo anterior / parcial / sin saldo de partida */}
              {reviewResult.openingNotice && (
                <div
                  data-testid="csv-review-opening-notice"
                  role="status"
                  className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/35 p-3.5 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      {reviewResult.openingIntervalStatus === 'entirely_before_opening'
                        ? 'Intervalo anterior al saldo de partida'
                        : reviewResult.openingIntervalStatus === 'partially_before_opening'
                          ? 'Parte del intervalo queda antes del saldo de partida'
                          : 'Cuenta sin saldo de partida'}
                    </p>
                    <p>{reviewResult.openingNotice}</p>
                    {reviewResult.beforeOpeningCsvRowsCount > 0 && (
                      <p className="opacity-90">
                        {reviewResult.beforeOpeningCsvRowsCount}{' '}
                        {reviewResult.beforeOpeningCsvRowsCount === 1
                          ? 'fila del extracto queda'
                          : 'filas del extracto quedan'}{' '}
                        antes de la fecha de partida y se excluyen de la explicación del saldo actual.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Explicación de la diferencia */}
              <div
                data-testid="csv-review-diff-summary"
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                      Explicación de la diferencia · {accountLabel}
                    </h3>
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      {reviewResult.differenceExplanation.summaryText}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {reviewResult.differenceExplanation.remainderText}
                    </p>
                  </div>
                </div>

                {reviewResult.differenceExplanation.canExplainCurrentBalance && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs">
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">
                        Diferencia banco − Nido
                      </p>
                      <p
                        data-testid="csv-review-target-diff"
                        className="font-display text-base font-bold tabular-nums text-[#0F1F24] dark:text-[#F0F5F6]"
                      >
                        {reviewResult.differenceExplanation.targetDifference !== null
                          ? formatSignedEUR(reviewResult.differenceExplanation.targetDifference)
                          : 'Sin saldo bancario'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">
                        Cubierto por candidatos liquidados
                      </p>
                      <p
                        data-testid="csv-review-explained-net"
                        className="font-display text-base font-bold tabular-nums text-[#0E5A64] dark:text-[#5EEAD4]"
                      >
                        {formatSignedEUR(reviewResult.differenceExplanation.explainedNet)}
                      </p>
                      {reviewResult.differenceExplanation.pendingBankRowsNet !== 0 && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Pendientes en banco aparte:{' '}
                          {formatSignedEUR(reviewResult.differenceExplanation.pendingBankRowsNet)}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Queda sin explicar</p>
                      <p
                        data-testid="csv-review-unexplained-remainder"
                        className={`font-display text-base font-bold tabular-nums ${
                          reviewResult.differenceExplanation.unexplainedRemainder === 0
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {reviewResult.differenceExplanation.unexplainedRemainder !== null
                          ? formatSignedEUR(reviewResult.differenceExplanation.unexplainedRemainder)
                          : '—'}
                      </p>
                    </div>
                  </div>
                )}

                {/* Desglose técnico honesto + nota sobre columna Saldo del CSV */}
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  <p>
                    Analizadas {reviewResult.comparedCsvRowsCount} filas del extracto en el intervalo
                    {reviewResult.outsideIntervalCsvRowsCount > 0
                      ? ` · ${reviewResult.outsideIntervalCsvRowsCount} fuera del intervalo`
                      : ''}
                    {reviewResult.skippedRevertedCsvRowsCount > 0
                      ? ` · ${reviewResult.skippedRevertedCsvRowsCount} revertidas excluidas`
                      : ''}
                    {reviewResult.pendingBankCsvRowsCount > 0
                      ? ` · ${reviewResult.pendingBankCsvRowsCount} pendientes en el banco`
                      : ''}
                  </p>
                  <p data-testid="csv-review-balance-col-note" className="flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {reviewResult.csvBalanceInfo.hasBalanceColumn &&
                      reviewResult.csvBalanceInfo.lastBalance !== null ? (
                        <>
                          {reviewResult.csvBalanceInfo.note} Primer saldo visible:{' '}
                          <strong>{formatEUR(reviewResult.csvBalanceInfo.firstBalance ?? 0)}</strong>{' '}
                          ({reviewResult.csvBalanceInfo.firstBalanceDate
                            ? formatDateES(reviewResult.csvBalanceInfo.firstBalanceDate)
                            : '—'}
                          ) · Último saldo visible:{' '}
                          <strong>{formatEUR(reviewResult.csvBalanceInfo.lastBalance)}</strong> (
                          {reviewResult.csvBalanceInfo.lastBalanceDate
                            ? formatDateES(reviewResult.csvBalanceInfo.lastBalanceDate)
                            : '—'}
                          ).
                        </>
                      ) : (
                        reviewResult.csvBalanceInfo.note
                      )}
                    </span>
                  </p>
                </div>
              </div>

              {/* Pestañas de filtro por estado de conciliación */}
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    {
                      id: 'todos',
                      label: `Todos (${
                        reviewResult.onlyInCsv.length +
                        reviewResult.onlyInNido.length +
                        reviewResult.multipleMatches.length +
                        reviewResult.possibleMatches.length
                      })`,
                    },
                    {
                      id: 'solo_extracto',
                      label: `Solo en el extracto (${reviewResult.onlyInCsv.length})`,
                    },
                    {
                      id: 'solo_nido',
                      label: `Solo en Nido (${reviewResult.onlyInNido.length})`,
                    },
                    {
                      id: 'varias_coincidencias',
                      label: `Varias coincidencias (${reviewResult.multipleMatches.length})`,
                    },
                    {
                      id: 'posible_coincidencia',
                      label: `Posible coincidencia (${reviewResult.possibleMatches.length})`,
                    },
                  ] as Array<{ id: ResultTab; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`csv-review-tab-${tab.id}`}
                    onClick={() => setResultTab(tab.id)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      resultTab === tab.id
                        ? 'bg-white dark:bg-[#132025] text-[#0F1F24] dark:text-[#F0F5F6] shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#0F1F24] dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Bloques de resultados */}
              <div className="space-y-4">
                {/* SOLO EN EL EXTRACTO */}
                {(resultTab === 'todos' || resultTab === 'solo_extracto') &&
                  reviewResult.onlyInCsv.length > 0 && (
                    <div data-testid="csv-section-solo-extracto" className="space-y-2">
                      <h4 className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                        Solo en el extracto ({reviewResult.onlyInCsv.length})
                      </h4>
                      <ul className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                        {reviewResult.onlyInCsv.map((item) => (
                          <li
                            key={`csv-only-${item.csvRow.rowIndex}`}
                            className="px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                                {item.csvRow.concept}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {item.csvRow.dateISO ? formatDateES(item.csvRow.dateISO) : '—'} ·{' '}
                                {item.csvRow.direction === 'inflow' ? 'Entrada (+)' : 'Salida (−)'}
                                {item.csvRow.bankState === 'pending'
                                  ? ' · Pendiente en el banco'
                                  : ''}
                                {' · '}
                                {item.reason}
                              </p>
                            </div>
                            <span
                              className={`font-mono-num font-bold whitespace-nowrap ${
                                item.csvRow.direction === 'inflow'
                                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                                  : 'text-[#B42318] dark:text-[#FCA5A5]'
                              }`}
                            >
                              {formatSignedEUR(item.csvRow.effectiveSignedAmount ?? 0)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                {/* SOLO EN NIDO */}
                {(resultTab === 'todos' || resultTab === 'solo_nido') &&
                  reviewResult.onlyInNido.length > 0 && (
                    <div data-testid="csv-section-solo-nido" className="space-y-2">
                      <h4 className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                        Solo en Nido ({reviewResult.onlyInNido.length})
                      </h4>
                      <ul className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                        {reviewResult.onlyInNido.map((mov) => (
                          <li
                            key={`nido-only-${mov.source}-${mov.id}`}
                            className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                                {mov.concept}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatDateES(mov.date)} ·{' '}
                                {mov.direction === 'inflow' ? 'Entrada (+)' : 'Salida (−)'} · Sin
                                fila equivalente en el extracto
                                {mov.note ? ` · ${mov.note}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`font-mono-num font-bold whitespace-nowrap ${
                                  mov.direction === 'inflow'
                                    ? 'text-[#15803D] dark:text-[#4ADE80]'
                                    : 'text-[#B42318] dark:text-[#FCA5A5]'
                                }`}
                              >
                                {formatSignedEUR(mov.signedAmount)}
                              </span>
                              <button
                                type="button"
                                data-testid={`csv-review-go-nido-${mov.id}`}
                                onClick={() => handleGoToMovement(mov)}
                                className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <span>Ir al movimiento</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                {/* VARIAS COINCIDENCIAS */}
                {(resultTab === 'todos' || resultTab === 'varias_coincidencias') &&
                  reviewResult.multipleMatches.length > 0 && (
                    <div data-testid="csv-section-varias-coincidencias" className="space-y-2">
                      <h4 className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                        Varias coincidencias ({reviewResult.multipleMatches.length})
                      </h4>
                      <ul className="rounded-xl border border-amber-200 dark:border-amber-800/60 divide-y divide-amber-100 dark:divide-amber-900/40">
                        {reviewResult.multipleMatches.map((item) => (
                          <li
                            key={`multi-${item.csvRow.rowIndex}`}
                            className="px-3.5 py-3 space-y-2 text-xs bg-amber-50/40 dark:bg-amber-950/15"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                                  Extracto: {item.csvRow.concept}
                                </p>
                                <p className="text-[11px] text-amber-900 dark:text-amber-200">
                                  {item.csvRow.dateISO ? formatDateES(item.csvRow.dateISO) : '—'} ·{' '}
                                  {item.csvRow.direction === 'inflow' ? 'Entrada (+)' : 'Salida (−)'}
                                  {' · '}
                                  {item.reason}
                                </p>
                              </div>
                              <span
                                className={`font-mono-num font-bold whitespace-nowrap ${
                                  item.csvRow.direction === 'inflow'
                                    ? 'text-[#15803D] dark:text-[#4ADE80]'
                                    : 'text-[#B42318] dark:text-[#FCA5A5]'
                                }`}
                              >
                                {formatSignedEUR(item.csvRow.effectiveSignedAmount ?? 0)}
                              </span>
                            </div>

                            <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/50 space-y-1.5">
                              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Candidatos en Nido (sin emparejar automáticamente):
                              </p>
                              {item.candidates.map((cand) => (
                                <div
                                  key={`${item.csvRow.rowIndex}-${cand.nidoMovement.id}`}
                                  className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="text-slate-700 dark:text-slate-200">
                                    <strong>{cand.nidoMovement.concept}</strong> ·{' '}
                                    {formatDateES(cand.nidoMovement.date)}
                                    {cand.daysDiff > 0
                                      ? ` (${cand.daysDiff} ${cand.daysDiff === 1 ? 'día' : 'días'} de diferencia)`
                                      : ' (mismo día)'}
                                    {cand.nidoMovement.isUnconfirmedScheduled
                                      ? ' · Recibo programado sin confirmar'
                                      : ''}
                                    {cand.conceptHint ? ` · ${cand.conceptHint}` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    data-testid={`csv-review-go-nido-${cand.nidoMovement.id}`}
                                    onClick={() => handleGoToMovement(cand.nidoMovement)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <span>Ir al movimiento</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                {/* POSIBLE COINCIDENCIA */}
                {(resultTab === 'todos' || resultTab === 'posible_coincidencia') &&
                  reviewResult.possibleMatches.length > 0 && (
                    <div data-testid="csv-section-posible-coincidencia" className="space-y-2">
                      <h4 className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                        Posible coincidencia ({reviewResult.possibleMatches.length})
                      </h4>
                      <ul className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                        {reviewResult.possibleMatches.map((item) => {
                          const cand = item.candidates[0];
                          return (
                            <li
                              key={`match-${item.csvRow.rowIndex}`}
                              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] flex flex-wrap items-center gap-1.5">
                                  {item.matchesUnconfirmedScheduled ? (
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80] shrink-0" />
                                  )}
                                  <span>{item.csvRow.concept}</span>
                                  <span className="text-slate-400">↔</span>
                                  <span>{cand.nidoMovement.concept}</span>
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Extracto {item.csvRow.dateISO ? formatDateES(item.csvRow.dateISO) : '—'} · Nido{' '}
                                  {formatDateES(cand.nidoMovement.date)}
                                  {item.matchesUnconfirmedScheduled
                                    ? ' · Recibo programado sin confirmar (no tratado como confirmado)'
                                    : ''}
                                  {item.csvRow.bankState === 'pending'
                                    ? ' · Pendiente en el banco'
                                    : ''}
                                  {cand.conceptHint ? ` · ${cand.conceptHint}` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`font-mono-num font-bold whitespace-nowrap ${
                                    item.csvRow.direction === 'inflow'
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#B42318] dark:text-[#FCA5A5]'
                                  }`}
                                >
                                  {formatSignedEUR(item.csvRow.effectiveSignedAmount ?? 0)}
                                </span>
                                <button
                                  type="button"
                                  data-testid={`csv-review-go-nido-${cand.nidoMovement.id}`}
                                  onClick={() => handleGoToMovement(cand.nidoMovement)}
                                  className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <span>Ir al movimiento</span>
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                {/* Estado vacío si la pestaña elegida no tiene filas */}
                {((resultTab === 'solo_extracto' && reviewResult.onlyInCsv.length === 0) ||
                  (resultTab === 'solo_nido' && reviewResult.onlyInNido.length === 0) ||
                  (resultTab === 'varias_coincidencias' && reviewResult.multipleMatches.length === 0) ||
                  (resultTab === 'posible_coincidencia' && reviewResult.possibleMatches.length === 0) ||
                  (resultTab === 'todos' &&
                    reviewResult.onlyInCsv.length === 0 &&
                    reviewResult.onlyInNido.length === 0 &&
                    reviewResult.multipleMatches.length === 0 &&
                    reviewResult.possibleMatches.length === 0)) && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                    No hay movimientos en esta sección para el intervalo seleccionado.
                  </p>
                )}

                {/* Recibos programados sin confirmar que NO están en el extracto (informativo) */}
                {reviewResult.unconfirmedScheduledOnlyInNido.length > 0 && (
                  <div
                    data-testid="csv-section-unconfirmed-scheduled-info"
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-2 text-xs"
                  >
                    <p className="font-semibold text-slate-700 dark:text-slate-200">
                      Recibos programados sin confirmar en Nido sin cargo en el extracto ({reviewResult.unconfirmedScheduledOnlyInNido.length})
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Todavía no restan del saldo registrado y tampoco aparecen cobrados en este extracto, por lo que no explican un descuadre.
                    </p>
                    <ul className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {reviewResult.unconfirmedScheduledOnlyInNido.map((mov) => (
                        <li
                          key={`unconf-only-${mov.id}`}
                          className="py-2 flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            <strong>{mov.concept}</strong> · {formatDateES(mov.date)}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-num font-semibold">
                              {formatEUR(Math.abs(mov.signedAmount))}
                            </span>
                            <button
                              type="button"
                              data-testid={`csv-review-go-nido-${mov.id}`}
                              onClick={() => handleGoToMovement(mov)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <span>Ir al movimiento</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Pie strictly read-only */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <p className="text-slate-500 dark:text-slate-400">
            Modo solo lectura: al cerrar se descarta el archivo CSV de la memoria.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-xs font-semibold whitespace-nowrap"
          >
            Cerrar revisión
          </button>
        </div>
      </div>
    </div>
  );
};
