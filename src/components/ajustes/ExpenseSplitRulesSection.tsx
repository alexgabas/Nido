import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Scale,
  Sparkles,
} from 'lucide-react';
import type { CategoryRegistry } from '../../domain/categories';
import {
  buildRentByIncomePresetPreview,
  computeSalarySplitInfo,
  formatSplitPair,
  RENT_CATEGORY_ID,
} from '../../domain/expenseSplitRules';
import type { HouseholdRepository, UserProfileInput } from '../../repositories/HouseholdRepository';
import { formatFirestoreFailureForUser } from '../../services/firebase';
import type { ExpenseSplitRuleType, Household } from '../../types/nido';
import { CategoryIcon } from '../CategoryIcon';

interface ExpenseSplitRulesSectionProps {
  household: Household | null;
  householdId: string | null;
  currentUserProfile: UserProfileInput | null;
  categoryRegistry: CategoryRegistry;
  nameA: string;
  nameB: string;
  repo: HouseholdRepository;
  showToast: (msg: string) => void;
}

type CategorySelectValue = 'default' | ExpenseSplitRuleType;

export const ExpenseSplitRulesSection: React.FC<ExpenseSplitRulesSectionProps> = ({
  household,
  householdId,
  currentUserProfile,
  categoryRegistry,
  nameA,
  nameB,
  repo,
  showToast,
}) => {
  const savedRules = household?.expenseSplitRules ?? null;

  const [defaultRule, setDefaultRule] = useState<ExpenseSplitRuleType>(() =>
    savedRules?.defaultRule ?? (household?.settings.splitMode === 'income' ? 'income' : 'equal')
  );
  const [byCategory, setByCategory] = useState<Record<string, ExpenseSplitRuleType>>(
    () => ({ ...(savedRules?.byCategory ?? {}) })
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showPresetPreview, setShowPresetPreview] = useState(false);
  const [showAllCategories, setShowAllCategories] = useState(false);

  useEffect(() => {
    if (dirty) return;
    if (savedRules) {
      setDefaultRule(savedRules.defaultRule);
      setByCategory({ ...savedRules.byCategory });
    } else {
      setDefaultRule(household?.settings.splitMode === 'income' ? 'income' : 'equal');
      setByCategory({});
    }
  }, [savedRules, household?.settings.splitMode, dirty]);

  const salaryInfo = useMemo(
    () => computeSalarySplitInfo(household?.settings, household?.incomeConfig),
    [household?.settings, household?.incomeConfig]
  );

  const salaryPairLabel =
    salaryInfo.hasValidSalaries && salaryInfo.pctA !== null
      ? formatSplitPair(salaryInfo.pctA)
      : 'sin ingresos';

  const presetPreview = useMemo(
    () => buildRentByIncomePresetPreview(savedRules, salaryInfo),
    [savedRules, salaryInfo]
  );

  const shortNameA = nameA.trim().split(' ')[0] || 'Persona A';
  const shortNameB = nameB.trim().split(' ')[0] || 'Pareja';

  const allRuleCategories = useMemo(() => {
    const active = categoryRegistry.activeCategories;
    const knownIds = new Set(active.map((c) => c.id));
    const extras = Object.keys(byCategory)
      .filter((id) => !knownIds.has(id))
      .map((id) => categoryRegistry.getMeta(id));
    return [...active, ...extras];
  }, [categoryRegistry, byCategory]);

  const highlightedCategories = useMemo(() => {
    return allRuleCategories.filter(
      (cat) => cat.id === RENT_CATEGORY_ID || Boolean(byCategory[cat.id])
    );
  }, [allRuleCategories, byCategory]);

  const otherCategories = useMemo(() => {
    const highlightedIds = new Set(highlightedCategories.map((c) => c.id));
    return allRuleCategories.filter((cat) => !highlightedIds.has(cat.id));
  }, [allRuleCategories, highlightedCategories]);

  const usesSalaryInDraft =
    defaultRule === 'income' || Object.values(byCategory).some((rule) => rule === 'income');

  const isPresetAlreadySaved =
    Boolean(savedRules) && !presetPreview.willChangeDefault && !presetPreview.willChangeRent;

  const handleCategoryRuleChange = (catId: string, val: CategorySelectValue) => {
    setDirty(true);
    setSaveError(null);
    setByCategory((prev) => {
      const next = { ...prev };
      if (val === 'default') {
        delete next[catId];
      } else {
        next[catId] = val;
      }
      return next;
    });
  };

  const persistRules = async (
    nextDefault: ExpenseSplitRuleType,
    nextByCategory: Record<string, ExpenseSplitRuleType>,
    successMsg: string
  ) => {
    if (!householdId || !currentUserProfile) return;
    setSaving(true);
    setSaveError(null);
    try {
      await repo.updateExpenseSplitRules(
        householdId,
        { defaultRule: nextDefault, byCategory: nextByCategory },
        currentUserProfile
      );
      setDefaultRule(nextDefault);
      setByCategory({ ...nextByCategory });
      setDirty(false);
      setShowPresetPreview(false);
      showToast(successMsg);
    } catch (err) {
      setSaveError(
        formatFirestoreFailureForUser(
          err,
          'No se pudieron guardar las reglas de reparto de gastos.'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveManual = async () => {
    await persistRules(defaultRule, byCategory, 'Reglas de reparto de gastos guardadas');
  };

  const handleConfirmPreset = async () => {
    await persistRules(
      presetPreview.proposedDefaultRule,
      presetPreview.proposedByCategory,
      'Configuración aplicada: Alquiler según salarios y resto a medias'
    );
  };

  const renderCategoryRow = (cat: (typeof allRuleCategories)[number]) => {
    const hasCustomRule = Object.prototype.hasOwnProperty.call(byCategory, cat.id);
    const currentValue: CategorySelectValue = hasCustomRule ? byCategory[cat.id] : 'default';
    const effectiveRule: ExpenseSplitRuleType = hasCustomRule ? byCategory[cat.id] : defaultRule;
    const effectiveLabel =
      effectiveRule === 'equal'
        ? '50/50'
        : salaryInfo.hasValidSalaries && salaryInfo.pctA !== null
          ? formatSplitPair(salaryInfo.pctA)
          : 'Sin ingresos';

    return (
      <div
        key={cat.id}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: cat.color }}
          />
          <CategoryIcon icon={cat.icon} className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold truncate">
              {cat.label}
              {cat.archived ? ' (Archivada)' : ''}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {currentValue === 'default'
                ? `Hereda regla general (${effectiveLabel})`
                : `Excepción activa (${effectiveLabel})`}
            </p>
          </div>
        </div>
        <select
          aria-label={`Regla de reparto para ${cat.label}`}
          data-testid={`split-rule-cat-${cat.id}`}
          value={currentValue}
          onChange={(e) => handleCategoryRuleChange(cat.id, e.target.value as CategorySelectValue)}
          className="w-full sm:w-56 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
        >
          <option value="default">
            Usar regla general ({defaultRule === 'equal' ? 'A medias' : 'Según salarios'})
          </option>
          <option value="equal">A medias (50/50)</option>
          <option value="income">Según salarios ({salaryPairLabel})</option>
        </select>
      </div>
    );
  };

  return (
    <div
      className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4"
      data-testid="expense-split-rules-section"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4]" />
            <h3 className="font-display text-sm sm:text-base font-bold">
              Reglas de reparto de gastos
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Define una regla general para gastos compartidos y excepciones por categoría. El ahorro
            mantiene su reparto habitual según ingresos. Cambiar estas reglas no modifica gastos ya
            registrados ni meses cerrados.
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
            savedRules
              ? 'bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          {savedRules ? 'Reglas activas' : 'Sin reglas por categoría'}
        </span>
      </div>

      {/* Propuesta rápida (con previsualización y confirmación explícita) */}
      <div className="rounded-xl border border-[#0E5A64]/25 dark:border-[#2AA1AE]/30 bg-[#0E5A64]/5 dark:bg-[#2AA1AE]/10 p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-[#0E5A64] dark:text-[#5EEAD4] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Configuración rápida: Alquiler según salarios y resto a medias</span>
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              {isPresetAlreadySaved
                ? 'Esta configuración ya está activa en vuestro hogar.'
                : 'Propuesta habitual para parejas: alquiler proporcional a ingresos y gastos diarios al 50/50.'}
            </p>
          </div>
          <button
            type="button"
            data-testid="open-rent-preset-preview"
            disabled={saving}
            onClick={() => {
              setSaveError(null);
              setShowPresetPreview((v) => !v);
            }}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-xs font-semibold shrink-0 transition-colors"
          >
            {showPresetPreview ? 'Ocultar vista previa' : 'Ver propuesta'}
          </button>
        </div>

        {showPresetPreview && (
          <div
            data-testid="rent-preset-preview"
            className="rounded-xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-700 p-3.5 space-y-3"
          >
            <p className="text-xs font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
              Vista previa de cambios antes de aplicar
            </p>
            <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
              {presetPreview.summaryLines.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
            {presetPreview.preservedExceptions.length > 0 && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-semibold">Excepciones conservadas: </span>
                {presetPreview.preservedExceptions
                  .map(
                    (ex) =>
                      `${categoryRegistry.getLabel(ex.categoryId)} (${
                        ex.rule === 'equal' ? '50/50' : 'Según salarios'
                      })`
                  )
                  .join(' · ')}
              </div>
            )}
            {presetPreview.missingSalaryData && (
              <div
                role="alert"
                className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 dark:border-amber-700/60 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Aún no tenéis ingresos configurados arriba. Puedes guardar la regla ahora, pero el
                  reparto «Según salarios» avisará hasta que guardéis vuestros ingresos netos.
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowPresetPreview(false)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-testid="confirm-rent-preset"
                disabled={saving}
                onClick={() => void handleConfirmPreset()}
                className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Aplicando...' : 'Confirmar y guardar propuesta'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Regla general de gastos */}
      <div className="space-y-2">
        <span className="block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Regla general para gastos compartidos
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={defaultRule === 'equal'}
            onClick={() => {
              setDirty(true);
              setSaveError(null);
              setDefaultRule('equal');
            }}
            className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
              defaultRule === 'equal'
                ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            <p className="text-xs font-bold">A medias (50/50)</p>
            <p className="text-[11px] opacity-80">
              {shortNameA} 50% · {shortNameB} 50%
            </p>
          </button>

          <button
            type="button"
            aria-pressed={defaultRule === 'income'}
            onClick={() => {
              setDirty(true);
              setSaveError(null);
              setDefaultRule('income');
            }}
            className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
              defaultRule === 'income'
                ? 'border-[#0E5A64] bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4]'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            <p className="text-xs font-bold">Según salarios ({salaryPairLabel})</p>
            <p className="text-[11px] opacity-80 tabular-nums">
              {salaryInfo.hasValidSalaries && salaryInfo.pctA !== null && salaryInfo.pctB !== null
                ? `${shortNameA} ${salaryInfo.pctA}% · ${shortNameB} ${salaryInfo.pctB}% (desde ingresos guardados)`
                : 'Requiere guardar vuestros ingresos netos arriba'}
            </p>
          </button>
        </div>
      </div>

      {usesSalaryInDraft && !salaryInfo.hasValidSalaries && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 dark:border-amber-700/60 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Hay reglas en modo <strong>«Según salarios»</strong>, pero no hay ingresos netos
            guardados (suma mayor que 0 €). Guarda vuestros ingresos en el bloque superior para
            calcular el reparto real por salarios.
          </span>
        </div>
      )}

      {/* Excepciones por categoría */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Excepciones por categoría
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {Object.keys(byCategory).length}{' '}
            {Object.keys(byCategory).length === 1 ? 'excepción' : 'excepciones'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F6F8F8]/60 dark:bg-slate-900/40 px-3.5 py-2.5 divide-y divide-slate-200/70 dark:divide-slate-800">
          {highlightedCategories.map(renderCategoryRow)}
        </div>

        {otherCategories.length > 0 && (
          <div className="space-y-2">
            <button
              type="button"
              aria-expanded={showAllCategories}
              onClick={() => setShowAllCategories((v) => !v)}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <span>
                {showAllCategories
                  ? 'Ocultar el resto de categorías'
                  : `Configurar otras categorías (${otherCategories.length})`}
              </span>
              {showAllCategories ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {showAllCategories && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 px-3.5 py-2.5 divide-y divide-slate-200/70 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {otherCategories.map(renderCategoryRow)}
              </div>
            )}
          </div>
        )}
      </div>

      {saveError && (
        <div
          role="alert"
          data-testid="expense-split-rules-error"
          className="rounded-xl bg-[#B42318]/10 border border-[#B42318]/30 text-[#B42318] dark:text-[#FCA5A5] px-3.5 py-3 text-xs font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{saveError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="save-expense-split-rules"
          disabled={saving || (!dirty && Boolean(savedRules))}
          onClick={() => void handleSaveManual()}
          className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
        >
          {saving ? 'Guardando reglas...' : 'Guardar reglas de reparto'}
        </button>
        {dirty && (
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setDirty(false);
              setSaveError(null);
            }}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            Descartar cambios
          </button>
        )}
      </div>
    </div>
  );
};
