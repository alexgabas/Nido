import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileSpreadsheet,
  Lock,
  Pencil,
  ReceiptText,
  Settings2,
  Sparkles,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { useNido } from '../context/NidoContext';
import {
  isCustomCategoryId,
  isSystemExpenseCategory,
} from '../domain/categories';
import {
  resolveKeywordsMap,
  suggestKeywordTokenFromDescription,
  type CsvDelimiter,
} from '../domain/csvImport';
import { resolveExpenseSplit } from '../domain/expenseSplitRules';
import { formatDateES, formatEUR } from '../domain/finance';
import { DEFAULT_CSV_KEYWORDS, EXPENSE_CATEGORY_LABELS } from '../domain/presets';
import {
  buildBankSyncPlan,
  computeProjectedBalanceAfterSync,
  loadCardOwnerMemory,
  loadMerchantAliasMemory,
  normalizeMerchantAliasKey,
  saveCardOwnerMemory,
  saveLastCsvSyncDate,
  saveMerchantAliasMemory,
  type BankSyncRow,
  type RevolutSyncMapping,
} from '../domain/revolutCsvSync';
import {
  collectHouseholdTags,
  composeNotesWithTags,
  normalizeTagSlug,
} from '../domain/tags';
import type { BankCsvImportItem } from '../repositories/HouseholdRepository';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import {
  COMMON_ACCOUNT_ID,
  MAX_LENGTHS,
  type AccountMovementAccount,
  type AccountMovementOrigin,
  type CsvCategoryKeywords,
  type ExpenseCategory,
  type Transaction,
} from '../types/nido';

interface BankCsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (count: number) => void;
  initialAccount?: AccountMovementAccount;
  initialCsvText?: string;
  initialFileName?: string;
}

type RowSplitOverride = 'rule' | '50_50' | 'only_a' | 'only_b';

interface RowOverride {
  selected?: boolean;
  category?: ExpenseCategory;
  isPrivate?: boolean;
  splitOverride?: RowSplitOverride;
  conceptOverride?: string;
  contributorOrigin?: AccountMovementOrigin;
  contributorUid?: string;
}

type RowViewFilter = 'pending_apply' | 'all' | 'already_in_nido';

export const BankCsvImportModal: React.FC<BankCsvImportModalProps> = ({
  open,
  onClose,
  onImported,
  initialAccount = COMMON_ACCOUNT_ID,
  initialCsvText,
  initialFileName,
}) => {
  const {
    household,
    householdId,
    memberA,
    memberB,
    currentUserProfile,
    effectiveSplitPctA,
    monthClosures,
    recentTransactions,
    accountMovements,
    customCategories,
    categoryRegistry,
    repo,
    showToast,
  } = useNido();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');
  const [delimiterOverride, setDelimiterOverride] = useState<CsvDelimiter | undefined>(undefined);
  const [hasHeader, setHasHeader] = useState(true);
  const [mappingOverride, setMappingOverride] = useState<Partial<RevolutSyncMapping>>({});
  const [productFilter, setProductFilter] = useState<string>('ALL');
  const [viewFilter, setViewFilter] = useState<RowViewFilter>('pending_apply');
  const [defaultPaidBy, setDefaultPaidBy] = useState<string>(COMMON_ACCOUNT_ID);
  const [rowOverrides, setRowOverrides] = useState<Record<number, RowOverride>>({});
  const [cardOwnerMemory, setCardOwnerMemory] = useState<Record<string, string>>({});
  const [merchantAliasMemory, setMerchantAliasMemory] = useState<Record<string, string>>({});
  const [batchTagInput, setBatchTagInput] = useState('');
  const [editingConceptRow, setEditingConceptRow] = useState<number | null>(null);
  const [editingConceptDraft, setEditingConceptDraft] = useState('');
  const [savingOpeningAccount, setSavingOpeningAccount] = useState<AccountMovementAccount | null>(null);

  // Advanced collapsible panels
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [keywordsOpen, setKeywordsOpen] = useState(false);
  const [draftKeywords, setDraftKeywords] = useState<Record<ExpenseCategory, string>>(() =>
    resolveKeywordsMap(household?.csvKeywords, customCategories)
  );
  const [savingKeywords, setSavingKeywords] = useState(false);
  const [keywordPrompt, setKeywordPrompt] = useState<{
    rowIndex: number;
    keyword: string;
    targetCategory: ExpenseCategory;
  } | null>(null);
  const [savingQuickKeyword, setSavingQuickKeyword] = useState(false);

  // Full history for accurate overlapping duplicate detection
  const [historyTx, setHistoryTx] = useState<Transaction[]>(recentTransactions);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasPartner = Boolean(memberB && memberB.uid !== memberA?.uid);
  const nameA = memberA?.displayName?.split(' ')[0] || 'Persona 1';
  const nameB = memberB?.displayName?.split(' ')[0] || 'Persona 2';
  const existingTags = useMemo(() => collectHouseholdTags(historyTx).slice(0, 6), [historyTx]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDraftKeywords(resolveKeywordsMap(household?.csvKeywords, customCategories));
    setRowOverrides({});
    setKeywordPrompt(null);
    setDefaultPaidBy(COMMON_ACCOUNT_ID);
    setCardOwnerMemory(loadCardOwnerMemory(householdId));
    setMerchantAliasMemory(loadMerchantAliasMemory(householdId));
    setBatchTagInput('');
    setEditingConceptRow(null);
    setEditingConceptDraft('');
    if (initialCsvText && initialCsvText.trim().length > 0) {
      setFileName(initialFileName ?? 'extracto.csv');
      setDelimiterOverride(undefined);
      setMappingOverride({});
      setProductFilter('ALL');
      setViewFilter('pending_apply');
      setRawText(initialCsvText);
    }
  }, [open, household?.csvKeywords, customCategories, householdId, initialCsvText, initialFileName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !importing) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, importing, onClose]);

  useEffect(() => {
    if (!open || !householdId || !currentUserProfile) return;
    let cancelled = false;
    setLoadingHistory(true);
    repo
      .fetchAllTransactions(householdId, currentUserProfile.uid)
      .then((txs) => {
        if (!cancelled) setHistoryTx(txs);
      })
      .catch(() => {
        if (!cancelled) setHistoryTx(recentTransactions);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, householdId, currentUserProfile, repo, recentTransactions]);

  const closedMonthKeys = useMemo(
    () => new Set(monthClosures.map((c) => c.monthKey)),
    [monthClosures]
  );

  const plan = useMemo(
    () =>
      buildBankSyncPlan({
        rawText,
        explicitDelimiter: delimiterOverride,
        hasHeader,
        mappingOverride,
        defaultAccount: initialAccount,
        existingTransactions: historyTx,
        existingAccountMovements: accountMovements,
        keywordsMap: draftKeywords,
        customCategories,
        memberA,
        memberB,
        cardOwnerMemory,
        merchantAliasMemory,
      }),
    [
      rawText,
      delimiterOverride,
      hasHeader,
      mappingOverride,
      initialAccount,
      historyTx,
      accountMovements,
      draftKeywords,
      customCategories,
      memberA,
      memberB,
      cardOwnerMemory,
      merchantAliasMemory,
    ]
  );

  const isRowDisabled = (row: BankSyncRow): { disabled: boolean; reason: string | null } => {
    if (row.status === 'error') return { disabled: true, reason: row.error || 'Fila no válida' };
    if (row.status === 'pending_bank') return { disabled: true, reason: 'Pendiente en banco' };
    if (row.status === 'reverted_bank') return { disabled: true, reason: 'Revertido' };
    if (row.status === 'paired_transfer') return { disabled: true, reason: 'Enlazado a traspaso' };
    if (row.monthKey && closedMonthKeys.has(row.monthKey)) {
      return { disabled: true, reason: 'Mes cerrado' };
    }
    if (productFilter !== 'ALL' && row.rawProduct && row.rawProduct !== productFilter) {
      return { disabled: true, reason: 'Otra subcuenta' };
    }
    return { disabled: false, reason: null };
  };

  const getRowSelected = (row: BankSyncRow): boolean => {
    const status = isRowDisabled(row);
    if (status.disabled) return false;
    const override = rowOverrides[row.rowIndex];
    if (override?.selected !== undefined) return override.selected;
    return row.status === 'new';
  };

  const getRowConcept = (row: BankSyncRow): string => {
    return (rowOverrides[row.rowIndex]?.conceptOverride ?? row.concept).trim() || row.concept;
  };

  const getRowCategory = (row: BankSyncRow): ExpenseCategory => {
    return rowOverrides[row.rowIndex]?.category ?? row.suggestedCategory ?? 'otros';
  };

  const getRowPrivate = (row: BankSyncRow): boolean => {
    return Boolean(rowOverrides[row.rowIndex]?.isPrivate);
  };

  const getRowSplitOverride = (row: BankSyncRow): RowSplitOverride => {
    return rowOverrides[row.rowIndex]?.splitOverride ?? 'rule';
  };

  const getRowContributor = (
    row: BankSyncRow
  ): { origin: AccountMovementOrigin; uid: string } => {
    const ov = rowOverrides[row.rowIndex];
    if (ov?.contributorOrigin) {
      return {
        origin: ov.contributorOrigin,
        uid: ov.contributorOrigin === 'other' ? '' : ov.contributorUid ?? '',
      };
    }
    return {
      origin: row.detectedContributor.origin,
      uid: row.detectedContributor.uid,
    };
  };

  const visibleRows = useMemo(() => {
    return plan.rows.filter((row) => {
      if (productFilter !== 'ALL' && row.rawProduct && row.rawProduct !== productFilter) {
        return false;
      }
      if (viewFilter === 'pending_apply') {
        return row.status === 'new';
      }
      if (viewFilter === 'already_in_nido') {
        return row.status === 'already_in_nido';
      }
      return true;
    });
  }, [plan.rows, productFilter, viewFilter]);

  const selectedRows = useMemo(
    () => plan.rows.filter((row) => getRowSelected(row)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan.rows, rowOverrides, closedMonthKeys, productFilter]
  );

  if (!open) return null;

  const loadCsvContent = (text: string, name?: string) => {
    setError(null);
    setFileName(name ?? null);
    setDelimiterOverride(undefined);
    setMappingOverride({});
    setProductFilter('ALL');
    setViewFilter('pending_apply');
    setRowOverrides({});
    setRawText(text);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      loadCsvContent(content, file.name);
    } catch {
      setError('No se pudo leer el archivo CSV.');
    }
  };

  const handleSelectContributorForRow = (
    row: BankSyncRow,
    origin: AccountMovementOrigin,
    uid: string
  ) => {
    setRowOverrides((prev) => ({
      ...prev,
      [row.rowIndex]: {
        ...prev[row.rowIndex],
        contributorOrigin: origin,
        contributorUid: origin === 'other' ? '' : uid,
      },
    }));
    // Si tiene terminación de tarjeta (ej. *0170 en Google Pay), recordarla para próximas cargas
    const suffix = row.detectedContributor.cardSuffix;
    if (suffix && householdId) {
      const val = origin === 'other' ? 'other' : uid;
      saveCardOwnerMemory(householdId, suffix, val);
      setCardOwnerMemory((prev) => ({ ...prev, [suffix]: val }));
    }
  };

  const handleSaveKeywords = async () => {
    if (!householdId || !currentUserProfile) return;
    setSavingKeywords(true);
    setError(null);
    try {
      const systemPayload: CsvCategoryKeywords = {};
      for (const sysCat of Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]) {
        if (isSystemExpenseCategory(sysCat) && typeof draftKeywords[sysCat] === 'string') {
          systemPayload[sysCat] = draftKeywords[sysCat];
        }
      }
      await repo.updateCsvKeywords(householdId, systemPayload);

      for (const customCat of customCategories) {
        if (customCat.archived) continue;
        const nextKw = (draftKeywords[customCat.id] ?? '').trim();
        if (nextKw !== (customCat.csvKeywords ?? '').trim()) {
          await repo.upsertCustomCategory(
            householdId,
            {
              id: customCat.id,
              name: customCat.name,
              color: customCat.color,
              icon: customCat.icon,
              archived: customCat.archived,
              order: customCat.order,
              csvKeywords: nextKw,
            },
            currentUserProfile
          );
        }
      }
      showToast('Palabras clave de categorización guardadas');
      setKeywordsOpen(false);
    } catch (err) {
      setError(toUserFriendlyErrorMessage(err, 'No se pudieron guardar las palabras clave.'));
    } finally {
      setSavingKeywords(false);
    }
  };

  const handleCategoryChange = (row: BankSyncRow, nextCategory: ExpenseCategory) => {
    setRowOverrides((prev) => ({
      ...prev,
      [row.rowIndex]: { ...prev[row.rowIndex], category: nextCategory },
    }));
    if (nextCategory === 'otros' || nextCategory === row.suggestedCategory) {
      setKeywordPrompt(null);
      return;
    }
    const suggestedToken = suggestKeywordTokenFromDescription(row.concept);
    if (!suggestedToken) {
      setKeywordPrompt(null);
      return;
    }
    const existingList = (draftKeywords[nextCategory] ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (existingList.includes(suggestedToken.toLowerCase())) {
      setKeywordPrompt(null);
      return;
    }
    setKeywordPrompt({
      rowIndex: row.rowIndex,
      keyword: suggestedToken,
      targetCategory: nextCategory,
    });
  };

  const handleConfirmQuickKeyword = async () => {
    if (!keywordPrompt || !householdId || !currentUserProfile) return;
    const cleanToken = keywordPrompt.keyword.trim().toLowerCase();
    if (!cleanToken) {
      setKeywordPrompt(null);
      return;
    }
    const targetCat = keywordPrompt.targetCategory;
    const currentCsv = draftKeywords[targetCat] ?? '';
    const existingTokens = currentCsv
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const alreadyExists = existingTokens.some((t) => t.toLowerCase() === cleanToken);
    const nextCsv = alreadyExists ? currentCsv : [...existingTokens, cleanToken].join(', ');
    const nextDraft = { ...draftKeywords, [targetCat]: nextCsv };

    setSavingQuickKeyword(true);
    setError(null);
    try {
      if (isSystemExpenseCategory(targetCat)) {
        const systemPayload: CsvCategoryKeywords = {};
        for (const sysCat of Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]) {
          if (isSystemExpenseCategory(sysCat) && typeof nextDraft[sysCat] === 'string') {
            systemPayload[sysCat] = nextDraft[sysCat];
          }
        }
        await repo.updateCsvKeywords(householdId, systemPayload);
      } else if (isCustomCategoryId(targetCat)) {
        const customCat = customCategories.find((c) => c.id === targetCat);
        if (customCat) {
          await repo.upsertCustomCategory(
            householdId,
            {
              id: customCat.id,
              name: customCat.name,
              color: customCat.color,
              icon: customCat.icon,
              archived: customCat.archived,
              order: customCat.order,
              csvKeywords: nextCsv,
            },
            currentUserProfile
          );
        }
      }
      setDraftKeywords(nextDraft);
      const catLabel = categoryRegistry.getLabel(targetCat);
      showToast(`Recordado «${cleanToken}» → ${catLabel} para futuras cargas`);
      setKeywordPrompt(null);
    } catch (err) {
      setError(toUserFriendlyErrorMessage(err, 'No se pudo guardar la palabra clave.'));
    } finally {
      setSavingQuickKeyword(false);
    }
  };

  const handleToggleAllVisible = (checked: boolean) => {
    setRowOverrides((prev) => {
      const next = { ...prev };
      for (const row of visibleRows) {
        if (!isRowDisabled(row).disabled) {
          next[row.rowIndex] = { ...next[row.rowIndex], selected: checked };
        }
      }
      return next;
    });
  };

  const handleSaveInlineAlias = (row: BankSyncRow) => {
    const cleanName = editingConceptDraft.trim().slice(0, MAX_LENGTHS.concept);
    if (!cleanName) {
      setEditingConceptRow(null);
      setEditingConceptDraft('');
      return;
    }
    const key = normalizeMerchantAliasKey(row.rawConcept);
    if (householdId && key) {
      const updated = saveMerchantAliasMemory(householdId, { [row.rawConcept]: cleanName });
      setMerchantAliasMemory(updated);
      showToast(`Comercio recordado: «${cleanName}»`);
    } else {
      setRowOverrides((prev) => ({
        ...prev,
        [row.rowIndex]: { ...prev[row.rowIndex], conceptOverride: cleanName },
      }));
    }
    setEditingConceptRow(null);
    setEditingConceptDraft('');
  };

  const handleSetOpeningFromSnapshot = async (
    account: AccountMovementAccount,
    balance: number,
    dateISO: string
  ) => {
    if (!householdId || !currentUserProfile || savingOpeningAccount) return;
    setSavingOpeningAccount(account);
    setError(null);
    try {
      const payload = {
        amount: Math.max(0, Math.round(balance * 100) / 100),
        referenceDate: dateISO,
        sameDayPolicy: 'included_in_opening' as const,
      };
      if (account === COMMON_ACCOUNT_ID) {
        await repo.saveCommonAccountOpeningBalance(householdId, payload, currentUserProfile);
      } else {
        await repo.saveSavingsAccountOpeningBalance(householdId, payload, currentUserProfile);
      }
      showToast(
        `Saldo inicial de ${account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro'} fijado en ${formatEUR(balance)} (${formatDateES(dateISO)})`
      );
    } catch (err) {
      setError(toUserFriendlyErrorMessage(err, 'No se pudo fijar el saldo inicial.'));
    } finally {
      setSavingOpeningAccount(null);
    }
  };

  const selectedRowSet = new Set(selectedRows.map((r) => r.rowIndex));
  const projectedBalances = ([COMMON_ACCOUNT_ID, 'ahorro'] as const)
    .map((acc) => {
      const snap = plan.latestBalances[acc];
      if (!snap) return null;
      const opening =
        acc === COMMON_ACCOUNT_ID
          ? household?.commonAccountOpeningBalance
          : household?.savingsAccountOpeningBalance;
      return computeProjectedBalanceAfterSync({
        account: acc,
        snapshot: snap,
        openingBalance: opening,
        existingTransactions: historyTx,
        existingAccountMovements: accountMovements,
        rows: plan.rows,
        selectedIndices: selectedRowSet,
      });
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const handleApplySelected = async () => {
    if (!householdId || !currentUserProfile || selectedRows.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      const batchTagSlug = normalizeTagSlug(batchTagInput);
      const expenseItems: BankCsvImportItem[] = [];
      let confirmedCount = 0;
      let contributionCount = 0;
      let withdrawalCount = 0;
      let transferCount = 0;

      for (const row of selectedRows) {
        if (!row.dateISO || !row.monthKey) continue;
        const rowConcept = getRowConcept(row);

        if (row.action === 'expense') {
          const isPrivate = getRowPrivate(row);
          const category = getRowCategory(row);
          const splitOverride = getRowSplitOverride(row);
          const resolvedSplit = resolveExpenseSplit({
            categoryId: category,
            expenseSplitRules: household?.expenseSplitRules ?? null,
            settings: household?.settings ?? null,
            incomeConfig: household?.incomeConfig ?? null,
            fallbackHouseholdSplitPctA: effectiveSplitPctA,
          });
          let finalSplitPctA = resolvedSplit.splitPctA;
          if (isPrivate) {
            finalSplitPctA = memberA?.uid === currentUserProfile.uid ? 100 : 0;
          } else if (splitOverride === '50_50') {
            finalSplitPctA = 50;
          } else if (splitOverride === 'only_a') {
            finalSplitPctA = 100;
          } else if (splitOverride === 'only_b') {
            finalSplitPctA = 0;
          }
          const effectivePayer = isPrivate ? currentUserProfile.uid : defaultPaidBy;
          const baseNote = plan.isRevolutFormat
            ? 'Sincronizado desde CSV Revolut'
            : 'Importado desde CSV bancario';
          const finalNotes = batchTagSlug ? composeNotesWithTags(baseNote, [batchTagSlug]) : baseNote;
          expenseItems.push({
            date: row.dateISO,
            monthKey: row.monthKey,
            concept: rowConcept,
            amount: row.absAmount,
            category,
            paidBy: effectivePayer,
            splitPctA: finalSplitPctA,
            isPrivate,
            notes: finalNotes,
          });
        } else if (row.action === 'confirm_scheduled' && row.scheduledMatch) {
          const originalTx = historyTx.find((t) => t.id === row.scheduledMatch!.txId);
          if (originalTx && (row.scheduledMatch.amountDiffers || originalTx.date !== row.dateISO)) {
            await repo.upsertTransaction(
              householdId,
              {
                ...originalTx,
                id: originalTx.id,
                amount: row.absAmount,
                date: row.dateISO,
                monthKey: row.monthKey,
                chargeConfirmed: true,
              },
              currentUserProfile
            );
          } else {
            await repo.confirmTransactionCharge(
              householdId,
              row.scheduledMatch.txId,
              currentUserProfile
            );
          }
          confirmedCount += 1;
        } else if (row.action === 'contribution') {
          const contributor = getRowContributor(row);
          await repo.addAccountMovement(
            householdId,
            {
              account: row.account,
              kind: 'aportacion',
              amount: row.absAmount,
              date: row.dateISO,
              contributorOrigin: contributor.origin,
              contributorUid: contributor.origin === 'other' ? '' : contributor.uid || currentUserProfile.uid,
              note: rowConcept,
            },
            currentUserProfile
          );
          contributionCount += 1;
        } else if (row.action === 'withdrawal') {
          await repo.addAccountMovement(
            householdId,
            {
              account: row.account,
              kind: 'retirada',
              amount: row.absAmount,
              date: row.dateISO,
              contributorOrigin: 'member',
              contributorUid: currentUserProfile.uid,
              note: rowConcept,
            },
            currentUserProfile
          );
          withdrawalCount += 1;
        } else if (row.action === 'transfer' && row.transferFrom && row.transferTo) {
          await repo.transferBetweenAccounts(
            householdId,
            {
              fromAccount: row.transferFrom,
              toAccount: row.transferTo,
              amount: row.absAmount,
              date: row.dateISO,
              note: rowConcept,
            },
            currentUserProfile
          );
          transferCount += 1;
        }
      }

      let importedExpenses = 0;
      if (expenseItems.length > 0) {
        importedExpenses = await repo.importBankTransactions(
          householdId,
          expenseItems,
          currentUserProfile
        );
      }

      saveLastCsvSyncDate(householdId);

      const totalApplied =
        importedExpenses + confirmedCount + contributionCount + withdrawalCount + transferCount;
      const summaryParts: string[] = [];
      if (importedExpenses > 0) summaryParts.push(`${importedExpenses} gasto${importedExpenses === 1 ? '' : 's'}`);
      if (contributionCount > 0) summaryParts.push(`${contributionCount} aportaci${contributionCount === 1 ? 'ón' : 'ones'}`);
      if (confirmedCount > 0) summaryParts.push(`${confirmedCount} recibo${confirmedCount === 1 ? '' : 's'} confirmado${confirmedCount === 1 ? '' : 's'}`);
      if (transferCount > 0) summaryParts.push(`${transferCount} traspaso${transferCount === 1 ? '' : 's'}`);
      if (withdrawalCount > 0) summaryParts.push(`${withdrawalCount} retirada${withdrawalCount === 1 ? '' : 's'}`);

      showToast(
        summaryParts.length > 0
          ? `Sincronizado: ${summaryParts.join(' · ')}`
          : 'Sin movimientos nuevos que aplicar'
      );
      onImported?.(totalApplied);
      setRawText('');
      setFileName(null);
      setRowOverrides({});
      onClose();
    } catch (err) {
      setError(toUserFriendlyErrorMessage(err, 'No se pudieron aplicar los movimientos del CSV.'));
    } finally {
      setImporting(false);
    }
  };

  const renderActionBadge = (row: BankSyncRow) => {
    if (row.status === 'already_in_nido') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
          <CheckCircle2 className="w-3 h-3 text-[#15803D] dark:text-[#4ADE80]" />
          <span>Ya en Nido</span>
        </span>
      );
    }
    if (row.status === 'pending_bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
          <Clock className="w-3 h-3" />
          <span>Pendiente banco</span>
        </span>
      );
    }
    if (row.status === 'reverted_bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500">
          Revertido
        </span>
      );
    }
    if (row.action === 'confirm_scheduled') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4]">
          <ReceiptText className="w-3 h-3" />
          <span>Confirmar recibo</span>
        </span>
      );
    }
    if (row.action === 'contribution') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/50 text-[#15803D] dark:text-[#4ADE80]">
          <ArrowUpCircle className="w-3 h-3" />
          <span>Aportación · {row.account === 'ahorro' ? 'Ahorro' : 'Común'}</span>
        </span>
      );
    }
    if (row.action === 'transfer') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300">
          <ArrowLeftRight className="w-3 h-3" />
          <span>
            Traspaso {row.transferFrom === COMMON_ACCOUNT_ID ? 'Común → Ahorro' : 'Ahorro → Común'}
          </span>
        </span>
      );
    }
    if (row.action === 'withdrawal') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
          <ArrowDownCircle className="w-3 h-3" />
          <span>Retirada ahorro</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
        Gasto · Común
      </span>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bank-csv-title"
    >
      <div className="w-full sm:max-w-4xl max-h-[94vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 id="bank-csv-title" className="font-display text-lg font-bold leading-tight">
                Sincronizar extracto CSV (Revolut / Banco)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                100 % local en tu dispositivo · Detecta duplicados, aportaciones, recibos y ahorro sin repetir días anteriores.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            disabled={importing}
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* File upload bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>{fileName ? 'Cargar otro CSV' : 'Subir extracto CSV de Revolut'}</span>
            </button>

            {fileName && (
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate max-w-[240px]">
                {fileName}
              </span>
            )}

            {plan.isRevolutFormat && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-[#15803D] dark:text-[#4ADE80] text-xs font-bold">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Formato Revolut detectado</span>
              </span>
            )}

            {loadingHistory && (
              <span className="text-xs text-slate-400">Cargando histórico para evitar duplicados...</span>
            )}
          </div>

          {!rawText.trim() && (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-[#F6F8F8] dark:bg-slate-900/50 p-5 space-y-3">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#0F1F24] dark:text-[#F0F5F6]">
                  ¿Cómo exportar desde Revolut?
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  En tu cuenta conjunta de Revolut ve a <strong>Más → Extractos → Excel / CSV</strong>, elige el periodo y súbelo aquí. Si vuelves a subir un extracto con días ya importados (p. ej. día 10 y luego día 20), Nido marcará los anteriores como <strong>«Ya en Nido»</strong> automáticamente.
                </p>
              </div>
              <div>
                <label htmlFor="csv-paste-area" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  O pega el texto CSV aquí:
                </label>
                <textarea
                  id="csv-paste-area"
                  rows={4}
                  value={rawText}
                  onChange={(e) => loadCsvContent(e.target.value)}
                  placeholder="Tipo,Producto,Fecha de inicio,Fecha de finalización,Descripción,Importe,..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 font-mono text-xs"
                />
              </div>
            </div>
          )}

          {rawText.trim() && (
            <>
              {/* Summary badges & Revolut running balance */}
              <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {plan.counts.newExpenses > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-700 font-semibold">
                      {plan.counts.newExpenses} gasto{plan.counts.newExpenses === 1 ? '' : 's'} nuevo{plan.counts.newExpenses === 1 ? '' : 's'}
                    </span>
                  )}
                  {plan.counts.newContributions > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[#15803D] dark:text-[#4ADE80] font-semibold">
                      +{plan.counts.newContributions} aportaci{plan.counts.newContributions === 1 ? 'ón' : 'ones'}
                    </span>
                  )}
                  {plan.counts.confirmScheduled > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] font-semibold">
                      {plan.counts.confirmScheduled} recibo{plan.counts.confirmScheduled === 1 ? '' : 's'} a confirmar
                    </span>
                  )}
                  {plan.counts.transfers > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 font-semibold">
                      {plan.counts.transfers} traspaso{plan.counts.transfers === 1 ? '' : 's'}
                    </span>
                  )}
                  {plan.counts.alreadyInNido > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                      {plan.counts.alreadyInNido} ya en Nido (omitidos)
                    </span>
                  )}
                  {plan.counts.pendingBank > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-medium">
                      {plan.counts.pendingBank} pendiente{plan.counts.pendingBank === 1 ? '' : 's'} en banco
                    </span>
                  )}
                </div>

                {/* Projected balance comparison vs Revolut Saldo */}
                {projectedBalances.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    {projectedBalances.map((comp) => {
                      const isMatch =
                        comp.difference !== null && Math.abs(comp.difference) < 0.005;
                      const accountLabel =
                        comp.account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
                      return (
                        <div
                          key={comp.account}
                          className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] tabular-nums">
                              {comp.snapshot.productLabel} ({accountLabel}) · {formatDateES(comp.snapshot.dateISO)}
                            </p>
                            {comp.hasOpeningBalance && comp.projectedBalance !== null ? (
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                                Nido tras aplicar:{' '}
                                <strong className="font-mono-num text-[#0F1F24] dark:text-[#F0F5F6]">
                                  {formatEUR(comp.projectedBalance)}
                                </strong>{' '}
                                vs banco{' '}
                                <strong className="font-mono-num text-[#0F1F24] dark:text-[#F0F5F6]">
                                  {formatEUR(comp.snapshot.balance)}
                                </strong>
                              </p>
                            ) : (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                Saldo en extracto:{' '}
                                <strong className="font-mono-num text-[#0F1F24] dark:text-[#F0F5F6]">
                                  {formatEUR(comp.snapshot.balance)}
                                </strong>{' '}
                                (sin saldo inicial en Nido)
                              </p>
                            )}
                          </div>
                          {comp.hasOpeningBalance && comp.difference !== null ? (
                            <span
                              className={`px-2.5 py-1 rounded-lg font-bold tabular-nums shrink-0 ${
                                isMatch
                                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-[#15803D] dark:text-[#4ADE80]'
                                  : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {isMatch
                                ? 'Cuadra al céntimo'
                                : `Diferencia: ${comp.difference > 0 ? '+' : ''}${formatEUR(comp.difference)}`}
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={savingOpeningAccount !== null}
                              onClick={() =>
                                void handleSetOpeningFromSnapshot(
                                  comp.account,
                                  comp.snapshot.balance,
                                  comp.snapshot.dateISO
                                )
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#0E5A64]/12 hover:bg-[#0E5A64]/20 text-[#0E5A64] dark:text-[#5EEAD4] font-semibold text-xs shrink-0 disabled:opacity-50"
                            >
                              {savingOpeningAccount === comp.account
                                ? 'Guardando...'
                                : 'Usar como saldo inicial'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Batch #tag input for trip/project expenses */}
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
                  <label
                    htmlFor="csv-batch-tag"
                    className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 shrink-0"
                  >
                    <Tag className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                    <span>Etiqueta opcional al lote:</span>
                  </label>
                  <input
                    id="csv-batch-tag"
                    type="text"
                    value={batchTagInput}
                    onChange={(e) => setBatchTagInput(e.target.value)}
                    placeholder="#viaje-roma, #obra..."
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-44"
                  />
                  {existingTags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {existingTags.slice(0, 4).map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setBatchTagInput(`#${tag}`)}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-[#0E5A64]/50"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Filter bar: View filter + Product filter + Advanced toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                  {(
                    [
                      {
                        id: 'pending_apply' as const,
                        label: `Nuevos (${plan.counts.newExpenses + plan.counts.newContributions + plan.counts.newWithdrawals + plan.counts.confirmScheduled + plan.counts.transfers})`,
                      },
                      { id: 'already_in_nido' as const, label: `Ya en Nido (${plan.counts.alreadyInNido})` },
                      { id: 'all' as const, label: `Todos (${plan.counts.total})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setViewFilter(tab.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                        viewFilter === tab.id
                          ? 'bg-white dark:bg-[#132025] text-[#0E5A64] dark:text-[#5EEAD4] shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {plan.products.length > 1 && (
                    <select
                      aria-label="Filtrar subcuenta"
                      value={productFilter}
                      onChange={(e) => setProductFilter(e.target.value)}
                      className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="ALL">Todas las subcuentas</option>
                      {plan.products.map((prod) => (
                        <option key={prod} value={prod}>
                          {prod}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() => setKeywordsOpen((v) => !v)}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>Palabras clave</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((v) => !v)}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span>Columnas</span>
                    {advancedOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Optional advanced column mapping */}
              {advancedOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">Separador</label>
                    <select
                      value={delimiterOverride ?? plan.delimiter}
                      onChange={(e) => setDelimiterOverride(e.target.value as CsvDelimiter)}
                      className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value=",">Coma (,)</option>
                      <option value=";">Punto y coma (;)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Pagado por (gastos)</label>
                    <select
                      value={defaultPaidBy}
                      onChange={(e) => setDefaultPaidBy(e.target.value)}
                      className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value={COMMON_ACCOUNT_ID}>Cuenta común</option>
                      {memberA && <option value={memberA.uid}>{nameA}</option>}
                      {hasPartner && memberB && <option value={memberB.uid}>{nameB}</option>}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Columna Fecha</label>
                    <select
                      value={plan.mapping.dateIndex}
                      onChange={(e) =>
                        setMappingOverride((prev) => ({ ...prev, dateIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {plan.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Columna Concepto</label>
                    <select
                      value={plan.mapping.conceptIndex}
                      onChange={(e) =>
                        setMappingOverride((prev) => ({ ...prev, conceptIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {plan.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Columna Importe</label>
                    <select
                      value={plan.mapping.amountIndex}
                      onChange={(e) =>
                        setMappingOverride((prev) => ({ ...prev, amountIndex: Number(e.target.value) }))
                      }
                      className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {plan.headers.map((h, i) => (
                        <option key={i} value={i}>{h}</option>
                      ))}
                    </select>
                  </div>
                  <label className="col-span-2 sm:col-span-5 inline-flex items-center gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasHeader}
                      onChange={(e) => setHasHeader(e.target.checked)}
                      className="w-4 h-4 accent-[#0E5A64]"
                    />
                    <span>La primera fila contiene cabeceras</span>
                  </label>
                </div>
              )}

              {/* Optional editable keywords panel */}
              {keywordsOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold">Palabras clave por categoría (separadas por coma)</p>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftKeywords(resolveKeywordsMap(DEFAULT_CSV_KEYWORDS, customCategories))
                      }
                      className="text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline"
                    >
                      Restaurar defecto
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                    {categoryRegistry.activeCategories
                      .filter((c) => c.id !== 'otros')
                      .map((cat) => (
                        <div key={cat.id}>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-0.5">
                            {cat.label}
                          </label>
                          <input
                            type="text"
                            value={draftKeywords[cat.id] ?? ''}
                            onChange={(e) =>
                              setDraftKeywords((prev) => ({ ...prev, [cat.id]: e.target.value }))
                            }
                            className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                      ))}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setKeywordsOpen(false)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      Cerrar
                    </button>
                    <button
                      type="button"
                      disabled={savingKeywords}
                      onClick={() => void handleSaveKeywords()}
                      className="min-h-[38px] px-4 rounded-lg bg-[#0E5A64] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {savingKeywords ? 'Guardando...' : 'Guardar palabras clave'}
                    </button>
                  </div>
                </div>
              )}

              {/* Quick keyword learning banner */}
              {keywordPrompt && (
                <div className="rounded-xl bg-[#0E5A64]/10 border border-[#0E5A64]/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0E5A64] dark:text-[#5EEAD4]">
                      ¿Recordar este comercio para «{categoryRegistry.getLabel(keywordPrompt.targetCategory)}»?
                    </span>
                    <input
                      type="text"
                      value={keywordPrompt.keyword}
                      onChange={(e) =>
                        setKeywordPrompt((prev) => (prev ? { ...prev, keyword: e.target.value } : null))
                      }
                      className="min-h-[34px] px-2 rounded-lg border border-[#0E5A64]/40 bg-white dark:bg-slate-900 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={savingQuickKeyword}
                      onClick={() => void handleConfirmQuickKeyword()}
                      className="min-h-[34px] px-3 rounded-lg bg-[#0E5A64] text-white font-semibold disabled:opacity-50"
                    >
                      {savingQuickKeyword ? 'Guardando...' : 'Sí, recordar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeywordPrompt(null)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      No
                    </button>
                  </div>
                </div>
              )}

              {/* Rows list */}
              {visibleRows.length === 0 ? (
                <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-2.5">
                  <CheckCircle2 className="w-7 h-7 text-[#15803D] dark:text-[#4ADE80] mx-auto" />
                  <p className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                    {viewFilter === 'pending_apply'
                      ? '¡Todo al día! No hay movimientos nuevos por importar.'
                      : 'No hay filas en este filtro.'}
                  </p>
                  {viewFilter === 'pending_apply' && plan.counts.alreadyInNido > 0 && (
                    <>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Se han detectado {plan.counts.alreadyInNido} movimientos que ya estaban registrados en Nido y se han omitido para evitar duplicados.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          saveLastCsvSyncDate(householdId);
                          showToast('Sincronización CSV marcada al día');
                          onClose();
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl border border-[#0E5A64]/30 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/5"
                      >
                        Marcar extracto como revisado hoy
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Bulk toggle */}
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
                    <span>
                      Mostrando {visibleRows.length} fila{visibleRows.length === 1 ? '' : 's'}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleToggleAllVisible(true)}
                        className="font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:underline"
                      >
                        Marcar visibles
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAllVisible(false)}
                        className="font-semibold text-slate-500 hover:underline"
                      >
                        Desmarcar
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {visibleRows.map((row) => {
                      const dis = isRowDisabled(row);
                      const checked = getRowSelected(row);
                      const contributor = getRowContributor(row);
                      const rowConcept = getRowConcept(row);
                      const isEditingConcept = editingConceptRow === row.rowIndex;
                      const isPositive = (row.signedAmount ?? 0) > 0;

                      return (
                        <div
                          key={row.rowIndex}
                          className={`rounded-xl border p-3 transition-colors space-y-2 ${
                            dis.disabled
                              ? 'border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 opacity-65'
                              : checked
                                ? 'border-[#0E5A64]/40 bg-white dark:bg-[#132025]'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar ${rowConcept}`}
                              disabled={dis.disabled}
                              checked={checked}
                              onChange={(e) =>
                                setRowOverrides((prev) => ({
                                  ...prev,
                                  [row.rowIndex]: {
                                    ...prev[row.rowIndex],
                                    selected: e.target.checked,
                                  },
                                }))
                              }
                              className="mt-1 w-4 h-4 accent-[#0E5A64] shrink-0"
                            />

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  {isEditingConcept ? (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <input
                                        type="text"
                                        aria-label="Editar nombre limpio y guardar alias"
                                        maxLength={MAX_LENGTHS.concept}
                                        value={editingConceptDraft}
                                        onChange={(e) => setEditingConceptDraft(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleSaveInlineAlias(row);
                                          } else if (e.key === 'Escape') {
                                            setEditingConceptRow(null);
                                          }
                                        }}
                                        placeholder="Nombre limpio para Nido"
                                        className="min-h-[34px] px-2.5 rounded-lg border border-[#0E5A64] bg-white dark:bg-slate-900 text-xs font-semibold flex-1 min-w-[160px]"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleSaveInlineAlias(row)}
                                        className="min-h-[34px] px-2.5 rounded-lg bg-[#0E5A64] text-white text-xs font-semibold inline-flex items-center gap-1"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Recordar alias</span>
                                      </button>
                                      <button
                                        type="button"
                                        aria-label="Cancelar edición de nombre"
                                        onClick={() => setEditingConceptRow(null)}
                                        className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center justify-center"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <p className="text-sm font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate">
                                        {rowConcept || 'Sin concepto'}
                                      </p>
                                      {row.appliedAlias && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] text-[10px] font-semibold shrink-0">
                                          Alias
                                        </span>
                                      )}
                                      {!dis.disabled && (
                                        <button
                                          type="button"
                                          aria-label={`Renombrar y recordar alias para ${rowConcept}`}
                                          title="Renombrar comercio y recordar alias"
                                          onClick={() => {
                                            setEditingConceptRow(row.rowIndex);
                                            setEditingConceptDraft(rowConcept);
                                          }}
                                          className="min-h-[28px] min-w-[28px] rounded-lg text-slate-400 hover:text-[#0E5A64] dark:hover:text-[#5EEAD4] inline-flex items-center justify-center shrink-0"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {row.dateISO ? formatDateES(row.dateISO) : row.rawDate}
                                    {row.rawProduct ? ` · ${row.rawProduct}` : ''}
                                    {row.feeAmount > 0 ? ` · incluye comisión ${formatEUR(row.feeAmount)}` : ''}
                                  </p>
                                </div>
                                <span
                                  className={`font-mono-num text-sm font-bold tabular-nums shrink-0 ${
                                    isPositive
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#0F1F24] dark:text-[#F0F5F6]'
                                  }`}
                                >
                                  {isPositive ? '+' : '−'}
                                  {formatEUR(row.absAmount)}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                {renderActionBadge(row)}
                                {row.statusDetail && (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {row.statusDetail}
                                  </span>
                                )}
                                {dis.reason && row.status === 'new' && (
                                  <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                                    · {dis.reason}
                                  </span>
                                )}
                              </div>

                              {/* Inline controls for selected/active rows */}
                              {!dis.disabled && row.action === 'expense' && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <select
                                    aria-label={`Categoría para ${rowConcept}`}
                                    value={getRowCategory(row)}
                                    onChange={(e) =>
                                      handleCategoryChange(row, e.target.value as ExpenseCategory)
                                    }
                                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                                  >
                                    {categoryRegistry.activeCategories.map((cat) => (
                                      <option key={cat.id} value={cat.id}>
                                        {cat.label}
                                      </option>
                                    ))}
                                  </select>
                                  {!getRowPrivate(row) && (
                                    <select
                                      aria-label={`Reparto para ${rowConcept}`}
                                      value={getRowSplitOverride(row)}
                                      onChange={(e) =>
                                        setRowOverrides((prev) => ({
                                          ...prev,
                                          [row.rowIndex]: {
                                            ...prev[row.rowIndex],
                                            splitOverride: e.target.value as RowSplitOverride,
                                          },
                                        }))
                                      }
                                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                                    >
                                      <option value="rule">Según reparto</option>
                                      <option value="50_50">A medias (50/50)</option>
                                      {memberA && <option value="only_a">Solo {nameA}</option>}
                                      {hasPartner && memberB && <option value="only_b">Solo {nameB}</option>}
                                    </select>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRowOverrides((prev) => ({
                                        ...prev,
                                        [row.rowIndex]: {
                                          ...prev[row.rowIndex],
                                          isPrivate: !getRowPrivate(row),
                                        },
                                      }))
                                    }
                                    className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                                      getRowPrivate(row)
                                        ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                                    }`}
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>{getRowPrivate(row) ? 'Privado' : 'Compartido'}</span>
                                  </button>
                                </div>
                              )}

                              {/* Inline contributor selector for incoming contributions */}
                              {!dis.disabled && row.action === 'contribution' && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                    Aporta:
                                  </span>
                                  {memberA && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSelectContributorForRow(row, 'member', memberA.uid)
                                      }
                                      className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                                        contributor.origin === 'member' &&
                                        contributor.uid === memberA.uid
                                          ? 'border-[#0E5A64] bg-[#0E5A64] text-white'
                                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                      }`}
                                    >
                                      {nameA}
                                    </button>
                                  )}
                                  {hasPartner && memberB && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleSelectContributorForRow(row, 'member', memberB.uid)
                                      }
                                      className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                                        contributor.origin === 'member' &&
                                        contributor.uid === memberB.uid
                                          ? 'border-[#0E5A64] bg-[#0E5A64] text-white'
                                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                      }`}
                                    >
                                      {nameB}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleSelectContributorForRow(row, 'other', '')}
                                    className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                                      contributor.origin === 'other'
                                        ? 'border-[#0E5A64] bg-[#0E5A64] text-white'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    Otros
                                  </button>
                                  {row.detectedContributor.cardSuffix && (
                                    <span className="text-[11px] text-slate-400">
                                      (se recordará tarjeta {row.detectedContributor.cardSuffix})
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#B42318]/10 border border-[#B42318]/30 text-[#B42318] dark:text-[#FCA5A5] p-3 text-xs font-medium flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Sticky footer */}
        <div className="px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#132025] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {selectedRows.length > 0
              ? `${selectedRows.length} movimiento${selectedRows.length === 1 ? '' : 's'} listo${selectedRows.length === 1 ? '' : 's'} para sincronizar`
              : 'Sube un extracto CSV o selecciona filas nuevas'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={importing || selectedRows.length === 0}
              onClick={() => void handleApplySelected()}
              className="min-h-[44px] px-5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-sm font-bold transition-colors"
            >
              {importing
                ? 'Sincronizando...'
                : `Aplicar ${selectedRows.length} movimiento${selectedRows.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
