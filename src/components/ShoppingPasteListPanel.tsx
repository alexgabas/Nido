import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardList,
  Info,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useNido } from '../context/NidoContext';
import { roundCents } from '../domain/finance';
import {
  formatShoppingQtyUnit,
  normalizeShoppingText,
  searchShoppingSuggestionsPaginated,
  SHOPPING_UNITS,
  type PreindexedMercadonaEntry,
  type ShoppingSuggestion,
} from '../domain/shoppingCatalog';
import {
  MAX_PASTED_SHOPPING_ROWS,
  parsePastedShoppingList,
  planPastedShoppingImport,
  type PastedShoppingDraftRow,
  type ShoppingBulkCatalogRememberOp,
} from '../domain/shoppingPasteParser';
import type { ShoppingTemplateApplyMode } from '../domain/shoppingTemplates';
import { usePwaUpdateBlock } from '../services/pwaUpdateGuard';
import { toUserFriendlyErrorMessage } from '../services/firebase';
import { MAX_LENGTHS } from '../types/nido';

interface ShoppingPasteListPanelProps {
  onClose: () => void;
  mercadonaEntries: readonly PreindexedMercadonaEntry[];
  mercadonaUnavailable?: boolean;
  initialRawText?: string | null;
}

interface EditablePasteRow extends PastedShoppingDraftRow {
  qtyInput: string;
  freeTextSnapshot: string;
}

function formatQtyInput(qty: number): string {
  return Number.isInteger(qty) ? String(qty) : String(qty).replace('.', ',');
}

function parseQtyField(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  if (!clean) return NaN;
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0 || num > 999) return NaN;
  return roundCents(num);
}

export const ShoppingPasteListPanel: React.FC<ShoppingPasteListPanelProps> = ({
  onClose,
  mercadonaEntries,
  mercadonaUnavailable = false,
  initialRawText = null,
}) => {
  const {
    householdId,
    shoppingItems,
    shoppingCatalog,
    shoppingSectionOverridesMap,
    currentUserProfile,
    repo,
    showToast,
  } = useNido();

  const [step, setStep] = useState<'input' | 'review'>('input');
  const [rawInput, setRawInput] = useState(() => initialRawText ?? '');
  React.useEffect(() => {
    if (initialRawText && initialRawText.trim().length > 0) {
      setRawInput(initialRawText);
      setStep('input');
    }
  }, [initialRawText]);
  const [rows, setRows] = useState<EditablePasteRow[]>([]);
  const [hadCheckedMarkers, setHadCheckedMarkers] = useState(false);
  const [truncatedCount, setTruncatedCount] = useState(0);
  const [applyMode, setApplyMode] = useState<ShoppingTemplateApplyMode>('missing_only');
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partialSummary, setPartialSummary] = useState<string | null>(null);
  const [pendingCatalogRetry, setPendingCatalogRetry] = useState<ShoppingBulkCatalogRememberOp[]>(
    []
  );
  const [expandedSugRowId, setExpandedSugRowId] = useState<string | null>(null);

  const hasDraft = rawInput.trim().length > 0 || rows.length > 0;
  usePwaUpdateBlock(hasDraft, 'edit');
  usePwaUpdateBlock(committing, 'write');

  // Cache ligera en memoria por texto para no re-escanear todo el catálogo al editar una sola fila
  const sugCacheRef = useRef<{
    catalogRef: typeof shoppingCatalog;
    mercadonaRef: typeof mercadonaEntries;
    overridesRef: typeof shoppingSectionOverridesMap;
    map: Map<string, ShoppingSuggestion[]>;
  }>({
    catalogRef: shoppingCatalog,
    mercadonaRef: mercadonaEntries,
    overridesRef: shoppingSectionOverridesMap,
    map: new Map(),
  });

  if (
    sugCacheRef.current.catalogRef !== shoppingCatalog ||
    sugCacheRef.current.mercadonaRef !== mercadonaEntries ||
    sugCacheRef.current.overridesRef !== shoppingSectionOverridesMap
  ) {
    sugCacheRef.current = {
      catalogRef: shoppingCatalog,
      mercadonaRef: mercadonaEntries,
      overridesRef: shoppingSectionOverridesMap,
      map: new Map(),
    };
  }

  const getSuggestionsForRow = (rowText: string): ShoppingSuggestion[] => {
    const clean = rowText.trim();
    if (!clean) return [];
    const cacheKey = clean.toLowerCase();
    const cached = sugCacheRef.current.map.get(cacheKey);
    if (cached) return cached;
    const found = searchShoppingSuggestionsPaginated(clean, shoppingCatalog, mercadonaEntries, {
      limit: 3,
      offset: 0,
      sectionOverrides: shoppingSectionOverridesMap,
    }).items;
    sugCacheRef.current.map.set(cacheKey, found);
    return found;
  };

  const pendingItems = useMemo(
    () => shoppingItems.filter((item) => !item.done),
    [shoppingItems]
  );

  const importPlan = useMemo(
    () =>
      planPastedShoppingImport({
        rows,
        livePendingItems: pendingItems,
        mode: applyMode,
        sectionOverrides: shoppingSectionOverridesMap,
      }),
    [rows, pendingItems, applyMode, shoppingSectionOverridesMap]
  );

  const hasAnyCommitted = importPlan.committedCount > 0;
  const activeCatalogOps = useMemo(() => {
    if (importPlan.pendingActionCount === 0 && pendingCatalogRetry.length > 0) {
      return pendingCatalogRetry;
    }
    const byKey = new Map<string, ShoppingBulkCatalogRememberOp>();
    for (const op of pendingCatalogRetry) {
      byKey.set(op.catalogKey, op);
    }
    for (const op of importPlan.catalogToRemember) {
      byKey.set(op.catalogKey, op);
    }
    return Array.from(byKey.values());
  }, [importPlan.pendingActionCount, importPlan.catalogToRemember, pendingCatalogRetry]);

  const totalPendingOps = importPlan.pendingActionCount + (importPlan.pendingActionCount === 0 ? pendingCatalogRetry.length : 0);

  const handleParse = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPartialSummary(null);
    setPendingCatalogRetry([]);

    const parsed = parsePastedShoppingList(rawInput);
    if (parsed.items.length === 0) {
      setError('No se ha detectado ningún producto en el texto pegado. Escribe o pega al menos una línea.');
      return;
    }

    setRows(
      parsed.items.map((item) => ({
        rowId: item.rowId,
        text: item.text,
        freeTextSnapshot: item.text,
        qty: item.qty,
        qtyInput: formatQtyInput(item.qty),
        unit: item.unit,
        included: true,
        committed: false,
        needsReview: item.needsReview,
        reviewReason: item.reviewReason,
        sourceType: 'custom',
      }))
    );
    setHadCheckedMarkers(parsed.hadCheckedMarkers);
    setTruncatedCount(parsed.truncatedCount);
    setExpandedSugRowId(null);
    setStep('review');
  };

  const updateRow = (rowId: string, updater: (prev: EditablePasteRow) => EditablePasteRow) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const handleApplySuggestion = (rowId: string, suggestion: ShoppingSuggestion) => {
    updateRow(rowId, (r) => ({
      ...r,
      text: suggestion.text.slice(0, MAX_LENGTHS.shoppingText),
      unit: r.unit || suggestion.defaultUnit || '',
      catalogId: suggestion.catalogId,
      brand: suggestion.brand,
      format: suggestion.format,
      section: suggestion.section,
      sourceType: suggestion.sourceType,
      needsReview: false,
      reviewReason: undefined,
    }));
    setExpandedSugRowId(null);
  };

  const handleRevertToFreeText = (rowId: string) => {
    updateRow(rowId, (r) => ({
      ...r,
      text: r.freeTextSnapshot || r.text,
      catalogId: undefined,
      brand: undefined,
      format: undefined,
      section: undefined,
      sourceType: 'custom',
    }));
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => prev.filter((r) => r.rowId !== rowId));
    if (expandedSugRowId === rowId) setExpandedSugRowId(null);
  };

  const handleConfirmImport = async () => {
    if (!householdId || !currentUserProfile || committing) return;
    if (importPlan.pendingActionCount === 0 && pendingCatalogRetry.length === 0) return;

    setCommitting(true);
    setError(null);
    setPartialSummary(null);

    try {
      const result = await repo.commitShoppingBulkImport(
        householdId,
        {
          toCreate: importPlan.toCreate,
          toUpdate: importPlan.toUpdate,
          catalogToRemember: activeCatalogOps,
        },
        currentUserProfile
      );

      if (result.committedRowIds.length > 0) {
        const committedSet = new Set(result.committedRowIds);
        setRows((prev) =>
          prev.map((r) => (committedSet.has(r.rowId) ? { ...r, committed: true } : r))
        );
      }

      const hasListFailures = result.failedRowIds.length > 0;
      const hasCatalogFailures = result.failedCatalogItems.length > 0;

      if (hasListFailures || hasCatalogFailures) {
        setPendingCatalogRetry(result.failedCatalogItems);
        setError(
          result.errorMessage ||
            'Se produjo un fallo parcial al guardar. Los productos ya guardados no se repetirán al reintentar.'
        );
        const savedOps = result.createdCount + result.updatedCount;
        if (savedOps > 0) {
          setPartialSummary(
            `Ya guardados en la lista: ${savedOps}. Quedan pendientes ${result.failedRowIds.length} en la lista${
              hasCatalogFailures ? ` y ${result.failedCatalogItems.length} por recordar en el catálogo` : ''
            }.`
          );
        }
        return;
      }

      const parts: string[] = [];
      if (result.createdCount > 0) {
        parts.push(
          `${result.createdCount} ${result.createdCount === 1 ? 'producto añadido' : 'productos añadidos'}`
        );
      }
      if (result.updatedCount > 0) {
        parts.push(
          `${result.updatedCount} ${result.updatedCount === 1 ? 'cantidad actualizada' : 'cantidades actualizadas'}`
        );
      }
      if (parts.length === 0 && result.committedCatalogKeys.length > 0) {
        parts.push('productos guardados en el catálogo del hogar');
      }

      showToast(parts.length > 0 ? `Lista actualizada: ${parts.join(' · ')}` : 'Lista actualizada');
      // Limpiar el texto pegado de memoria antes de cerrar (nunca se persiste)
      setRawInput('');
      setRows([]);
      setPendingCatalogRetry([]);
      onClose();
    } catch (err) {
      setError(
        toUserFriendlyErrorMessage(
          err,
          'No se pudieron añadir los productos. Revisa tu conexión e inténtalo de nuevo.'
        )
      );
    } finally {
      setCommitting(false);
    }
  };

  const handleCancel = () => {
    if (committing) return;
    setRawInput('');
    setRows([]);
    setPendingCatalogRetry([]);
    onClose();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-3">
      {/* Sub-header */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          disabled={committing}
          onClick={() => {
            if (step === 'review' && !hasAnyCommitted) {
              setStep('input');
              setError(null);
            } else {
              handleCancel();
            }
          }}
          className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{step === 'review' && !hasAnyCommitted ? 'Editar texto' : 'Volver a la lista'}</span>
        </button>

        {step === 'review' && rows.length > 0 && (
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {rows.filter((r) => r.included && !r.committed).length} de {rows.length} seleccionadas
          </span>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-[#DC4C3E]/10 text-[#B42318] dark:text-[#FCA5A5] px-3.5 py-2.5 text-xs font-medium space-y-1 shrink-0"
        >
          <p>{error}</p>
          {partialSummary && <p className="font-semibold">{partialSummary}</p>}
        </div>
      )}

      {/* PASO 1: PEGAR TEXTO */}
      {step === 'input' && (
        <form onSubmit={handleParse} className="flex-1 min-h-0 flex flex-col space-y-3">
          <div className="rounded-xl bg-[#F6F8F8] dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300 space-y-1 shrink-0">
            <p className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0" />
              <span>Pega tu lista desde Notas del iPhone o Google Keep</span>
            </p>
            <p>
              Mantén pulsado en el cuadro y elige «Pegar». Nido interpreta viñetas, números,
              casillas y cantidades localmente en tu dispositivo; podrás revisarlo todo antes de añadir.
            </p>
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            <label
              htmlFor="paste-shopping-textarea"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Texto de la lista
            </label>
            <textarea
              id="paste-shopping-textarea"
              aria-label="Pegar lista de la compra"
              rows={8}
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder={
                'Ejemplo:\n- leche x6\n- 12 huevos\n- 1,5 kg de patatas\n- 2 paquetes de arroz\n- detergente'
              }
              className="w-full flex-1 min-h-[180px] p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm leading-relaxed focus:outline-2 focus:outline-[#0E5A64] resize-y"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
              El texto original no se guarda en tu historial ni en copias de seguridad.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1 shrink-0">
            <button
              type="button"
              onClick={handleCancel}
              className="min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!rawInput.trim()}
              className="flex-1 sm:flex-none min-h-[48px] px-5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-40 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>Interpretar lista</span>
            </button>
          </div>
        </form>
      )}

      {/* PASO 2: VISTA PREVIA EDITABLE */}
      {step === 'review' && (
        <div className="flex-1 min-h-0 flex flex-col space-y-3">
          {/* Avisos informativos contextuales */}
          <div className="space-y-1.5 shrink-0">
            {hadCheckedMarkers && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-[11px] text-amber-950 dark:text-amber-100 flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
                <span>
                  Las casillas marcadas de la nota se han ignorado: ningún producto se marcará como
                  comprado automáticamente.
                </span>
              </div>
            )}

            {(mercadonaUnavailable || mercadonaEntries.length === 0) && (
              <div className="rounded-xl bg-[#F6F8F8] dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                <span>
                  Catálogo de Mercadona no disponible ahora: puedes revisar y añadir normalmente con
                  texto libre y los productos del hogar.
                </span>
              </div>
            )}

            {truncatedCount > 0 && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-[11px] text-amber-950 dark:text-amber-100">
                Se muestran los primeros {MAX_PASTED_SHOPPING_ROWS} productos (se omitieron{' '}
                {truncatedCount} líneas adicionales).
              </div>
            )}
          </div>

          {/* Criterio ante duplicados (reutiliza exactamente «Mis listas») */}
          <div
            role="radiogroup"
            aria-label="Cómo gestionar productos que ya están en la lista"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2 shrink-0"
          >
            <button
              type="button"
              role="radio"
              aria-checked={applyMode === 'missing_only'}
              disabled={committing}
              onClick={() => setApplyMode('missing_only')}
              className={`min-h-[52px] p-2.5 rounded-xl border text-left transition-colors ${
                applyMode === 'missing_only'
                  ? 'border-[#0E5A64] bg-[#0E5A64]/10'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] flex items-center gap-1.5">
                {applyMode === 'missing_only' && (
                  <Check className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                )}
                <span>Añadir solo los que faltan</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Por defecto: omite lo que ya esté pendiente en la lista.
              </p>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={applyMode === 'sum_quantities'}
              disabled={committing}
              onClick={() => setApplyMode('sum_quantities')}
              className={`min-h-[52px] p-2.5 rounded-xl border text-left transition-colors ${
                applyMode === 'sum_quantities'
                  ? 'border-[#0E5A64] bg-[#0E5A64]/10'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6] flex items-center gap-1.5">
                {applyMode === 'sum_quantities' && (
                  <Check className="w-3.5 h-3.5 text-[#0E5A64] dark:text-[#5EEAD4]" />
                )}
                <span>Sumar cantidades</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Suma solo con misma variante y unidad compatible; nunca mezcla variantes.
              </p>
            </button>
          </div>

          {/* Filas editables */}
          <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
            {rows.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No quedan productos en la vista previa.
              </div>
            ) : (
              rows.map((row, idx) => {
                const detail = importPlan.rowPlans[row.rowId];
                const isCommitted = Boolean(row.committed);
                const isLinkedToCatalog = Boolean(
                  row.catalogId || row.brand || row.format || row.sourceType === 'mercadona'
                );
                const rowSuggestions =
                  !isCommitted && row.included ? getSuggestionsForRow(row.text) : [];
                const showSuggestions =
                  !isCommitted &&
                  row.included &&
                  rowSuggestions.length > 0 &&
                  (!isLinkedToCatalog || expandedSugRowId === row.rowId);
                const visibleSuggestions =
                  expandedSugRowId === row.rowId ? rowSuggestions : rowSuggestions.slice(0, 2);

                return (
                  <div
                    key={row.rowId}
                    className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                      isCommitted
                        ? 'border-[#15803D]/40 bg-[#15803D]/5'
                        : !row.included
                          ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 opacity-65'
                          : row.needsReview
                            ? 'border-amber-300 dark:border-amber-700/70 bg-amber-50/40 dark:bg-amber-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#132025]'
                    }`}
                  >
                    {/* Fila principal: checkbox + nombre + eliminar */}
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Incluir fila ${idx + 1}: ${row.text || 'producto'}`}
                        checked={row.included}
                        disabled={isCommitted || committing}
                        onChange={(e) =>
                          updateRow(row.rowId, (r) => ({ ...r, included: e.target.checked }))
                        }
                        className="w-5 h-5 accent-[#0E5A64] shrink-0"
                      />
                      <input
                        type="text"
                        aria-label={`Nombre del producto ${idx + 1}`}
                        maxLength={MAX_LENGTHS.shoppingText}
                        disabled={isCommitted || committing}
                        value={row.text}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          updateRow(row.rowId, (r) => {
                            const changedFromLinked =
                              normalizeShoppingText(nextVal) !== normalizeShoppingText(r.text);
                            return {
                              ...r,
                              text: nextVal,
                              freeTextSnapshot: nextVal,
                              ...(changedFromLinked
                                ? {
                                    catalogId: undefined,
                                    brand: undefined,
                                    format: undefined,
                                    section: undefined,
                                    sourceType: 'custom',
                                  }
                                : {}),
                            };
                          });
                        }}
                        className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium disabled:opacity-70"
                      />
                      {!isCommitted && (
                        <button
                          type="button"
                          disabled={committing}
                          aria-label={`Quitar ${row.text || `fila ${idx + 1}`}`}
                          onClick={() => handleRemoveRow(row.rowId)}
                          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:text-[#B42318] dark:hover:text-[#FCA5A5] shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    {/* Cantidad + unidad + estado */}
                    <div className="flex flex-wrap items-center gap-2 pl-7">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Cantidad de ${row.text || `fila ${idx + 1}`}`}
                        disabled={isCommitted || committing}
                        value={row.qtyInput}
                        onChange={(e) => {
                          const nextRaw = e.target.value;
                          const parsed = parseQtyField(nextRaw);
                          updateRow(row.rowId, (r) => ({
                            ...r,
                            qtyInput: nextRaw,
                            qty: parsed,
                            ...(Number.isFinite(parsed) && r.needsReview
                              ? { needsReview: false, reviewReason: undefined }
                              : {}),
                          }));
                        }}
                        className="w-20 min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-center font-semibold tabular-nums disabled:opacity-70"
                      />
                      <select
                        aria-label={`Unidad de ${row.text || `fila ${idx + 1}`}`}
                        disabled={isCommitted || committing}
                        value={row.unit}
                        onChange={(e) =>
                          updateRow(row.rowId, (r) => ({
                            ...r,
                            unit: e.target.value,
                            needsReview: false,
                            reviewReason: undefined,
                          }))
                        }
                        className="min-w-[112px] min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium disabled:opacity-70"
                      >
                        {SHOPPING_UNITS.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.label}
                          </option>
                        ))}
                      </select>

                      {/* Etiqueta de estado */}
                      <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                        {detail?.status === 'committed' && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#15803D]/15 text-[#15803D] dark:text-[#86EFAC] text-[11px] font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Guardado</span>
                          </span>
                        )}
                        {detail?.status === 'already_in_list' && (
                          <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold">
                            Ya en la lista (
                            {formatShoppingQtyUnit(detail.existingQty ?? 1, detail.existingUnit)})
                          </span>
                        )}
                        {detail?.status === 'sum_existing' && (
                          <span className="px-2 py-1 rounded-lg bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4] text-[11px] font-bold">
                            Sumará ({formatShoppingQtyUnit(detail.existingQty ?? 1, detail.existingUnit)}{' '}
                            → {formatShoppingQtyUnit(detail.nextQty ?? row.qty, detail.existingUnit)})
                          </span>
                        )}
                        {detail?.status === 'create_separate_unit' && (
                          <span className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-[11px] font-semibold">
                            Aparte (unidad distinta)
                          </span>
                        )}
                        {detail?.status === 'invalid' && (
                          <span className="px-2 py-1 rounded-lg bg-[#DC4C3E]/15 text-[#B42318] dark:text-[#FCA5A5] text-[11px] font-bold">
                            Revisa nombre o cantidad
                          </span>
                        )}
                        {row.needsReview && !isCommitted && detail?.status !== 'invalid' && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-950 dark:text-amber-100 text-[11px] font-bold">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Revisar</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Motivo de revisión si la línea era ambigua */}
                    {row.needsReview && row.reviewReason && !isCommitted && (
                      <p className="pl-7 text-[11px] text-amber-900 dark:text-amber-200">
                        {row.reviewReason}
                      </p>
                    )}

                    {/* Vínculo activo de catálogo (si el usuario eligió una sugerencia) */}
                    {isLinkedToCatalog && !isCommitted && (
                      <div className="pl-7 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`px-2 py-0.5 rounded font-bold ${
                            row.sourceType === 'mercadona'
                              ? 'bg-[#15803D] text-white'
                              : row.sourceType === 'generic'
                                ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                                : 'bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4]'
                          }`}
                        >
                          {row.sourceType === 'mercadona'
                            ? 'Mercadona'
                            : row.sourceType === 'generic'
                              ? 'Básico'
                              : 'Del hogar'}
                        </span>
                        {(row.brand || row.format) && (
                          <span className="text-slate-500 dark:text-slate-400">
                            {[row.brand, row.format].filter(Boolean).join(' · ')}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRevertToFreeText(row.rowId)}
                          className="min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <X className="w-3 h-3" />
                          <span>Usar texto libre</span>
                        </button>
                      </div>
                    )}

                    {/* Sugerencias opcionales (nunca autoseleccionadas) */}
                    {showSuggestions && (
                      <div className="pl-7 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Sugerencias:
                          </span>
                          {visibleSuggestions.map((s) => {
                            const badge =
                              s.sourceType === 'mercadona'
                                ? 'Mercadona'
                                : s.source === 'hogar'
                                  ? 'Del hogar'
                                  : 'Básico';
                            const meta = [s.brand, s.format].filter(Boolean).join(' · ');
                            return (
                              <button
                                key={s.key}
                                type="button"
                                onClick={() => handleApplySuggestion(row.rowId, s)}
                                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F6F8F8] dark:bg-slate-900 hover:border-[#0E5A64] text-left text-[11px] inline-flex items-center gap-1.5 max-w-full"
                              >
                                <span className="font-semibold text-[#0F1F24] dark:text-[#F0F5F6] truncate max-w-[190px]">
                                  {s.text}
                                </span>
                                {meta && (
                                  <span className="text-slate-500 dark:text-slate-400 truncate max-w-[110px]">
                                    {meta}
                                  </span>
                                )}
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                    s.sourceType === 'mercadona'
                                      ? 'bg-[#15803D] text-white'
                                      : s.source === 'hogar'
                                        ? 'bg-[#0E5A64]/12 text-[#0E5A64] dark:text-[#5EEAD4]'
                                        : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {badge}
                                </span>
                              </button>
                            );
                          })}
                          {rowSuggestions.length > 2 && expandedSugRowId !== row.rowId && (
                            <button
                              type="button"
                              onClick={() => setExpandedSugRowId(row.rowId)}
                              className="min-h-[36px] px-2 rounded-lg text-[11px] font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-[#0E5A64]/10"
                            >
                              Ver más
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Resumen de impacto antes de confirmar */}
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl bg-[#F6F8F8] dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 shrink-0"
          >
            Se añadirán <strong>{importPlan.toAddCount}</strong>
            {importPlan.toUpdateCount > 0 && (
              <>
                {' '}
                · se sumarán <strong>{importPlan.toUpdateCount}</strong>
              </>
            )}
            {' · '}ya estaban en la lista <strong>{importPlan.alreadyInListCount}</strong>
            {importPlan.separateUnitCount > 0 && (
              <>
                {' '}
                · {importPlan.separateUnitCount} irán aparte por unidad distinta
              </>
            )}
            {importPlan.committedCount > 0 && (
              <>
                {' '}
                · ya guardados <strong>{importPlan.committedCount}</strong>
              </>
            )}
            . No se generan gastos.
          </div>

          {/* Botonera final */}
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={committing}
              onClick={handleCancel}
              className="min-h-[48px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              {hasAnyCommitted ? 'Cerrar' : 'Cancelar'}
            </button>
            <button
              type="button"
              disabled={committing || totalPendingOps === 0}
              onClick={() => void handleConfirmImport()}
              className="flex-1 sm:flex-none min-h-[48px] px-5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-40 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              {committing ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Guardando...</span>
                </>
              ) : hasAnyCommitted || pendingCatalogRetry.length > 0 ? (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Reintentar pendientes ({totalPendingOps})</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Añadir a la lista ({importPlan.pendingActionCount})</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
