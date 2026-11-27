"use client";

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { updateModelsAction, saveModelPricingAction, seedModelPricingAction, saveGlobalMarginAction } from './actions';
import {
  MODEL_CATALOG,
  MODEL_CATEGORIES,
  type CatalogModel,
  type ModelCategory,
} from '@/lib/model-catalog';

/**
 * Sanitizes a model ID for use as a Firestore document ID.
 * Model IDs like `wan/2-6-video-to-video` contain `/` which Firestore
 * interprets as a path separator. Replaces `/` with `-`.
 */
const sanitizeModelId = (modelId: string) => modelId.replace(/\//g, '-');
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Loader2,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';

interface ModelsClientProps {
  initialDisabledModels: string[];
  initialModelPricing?: Record<string, { kieCost: number; marginPercent: number }>;
  initialGlobalMarginPercent?: number;
}

const CATEGORY_LABEL: Record<ModelCategory, string> = MODEL_CATEGORIES.reduce(
  (acc, category) => {
    acc[category.key] = category.label;
    return acc;
  },
  {} as Record<ModelCategory, string>
);

const sortIds = (ids: string[]) => [...ids].sort().join('|');

const calcUserCost = (kieCost: number, marginPercent: number) =>
  Math.ceil(kieCost * (1 + marginPercent / 100));

export default function ModelsClient({
  initialDisabledModels,
  initialModelPricing,
  initialGlobalMarginPercent,
}: ModelsClientProps) {
  const router = useRouter();

  const [disabledModels, setDisabledModels] = useState<string[]>(
    initialDisabledModels || []
  );
  const [modelPricing, setModelPricing] = useState<Record<string, { kieCost: number; marginPercent: number }>>(
    initialModelPricing || {}
  );
  const [globalMarginPercent, setGlobalMarginPercent] = useState<number>(
    initialGlobalMarginPercent || 0
  );
  const [globalMarginDraft, setGlobalMarginDraft] = useState<string>(
    String(initialGlobalMarginPercent || 0)
  );
  const [pricingEditDraft, setPricingEditDraft] = useState<Record<string, { kieCost: string; marginPercent: string }>>(
    {}
  );
  const [editingPricing, setEditingPricing] = useState<Set<string>>(new Set());
  const [savingPricing, setSavingPricing] = useState<Set<string>>(new Set());
  const [savingGlobalMargin, setSavingGlobalMargin] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set()
  );

  const disabledModelSet = useMemo(
    () => new Set(disabledModels),
    [disabledModels]
  );

  const visibleGroups = useMemo(() => {
    const query = modelSearch.trim().toLowerCase();
    return MODEL_CATEGORIES.map((category) => ({
      ...category,
      models: MODEL_CATALOG.filter(
        (model) =>
          model.category === category.key &&
          (!query ||
            model.name.toLowerCase().includes(query) ||
            model.id.toLowerCase().includes(query))
      ),
    })).filter((group) => group.models.length > 0);
  }, [modelSearch]);

  const knownDisabledCount = disabledModels.filter((id) =>
    MODEL_CATALOG.some((model) => model.id === id)
  ).length;
  const enabledCount = MODEL_CATALOG.length - knownDisabledCount;
  const isSearching = modelSearch.trim().length > 0;
  const allExpanded = MODEL_CATEGORIES.every((category) =>
    expandedCategories.has(category.key)
  );
  const hasChanges =
    sortIds(disabledModels) !== sortIds(initialDisabledModels || []);

  const toggleModel = (modelId: string) => {
    setDisabledModels((prev) =>
      prev.includes(modelId)
        ? prev.filter((m) => m !== modelId)
        : [...prev, modelId]
    );
  };

  const toggleCategory = (categoryKey: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryKey)) {
        next.delete(categoryKey);
      } else {
        next.add(categoryKey);
      }
      return next;
    });
  };

  const setCategoryEnabled = (models: CatalogModel[], enabled: boolean) => {
    const ids = models.map((model) => model.id);
    setDisabledModels((prev) =>
      enabled
        ? prev.filter((id) => !ids.includes(id))
        : Array.from(new Set([...prev, ...ids]))
    );
  };

  const togglePricingEdit = (modelId: string) => {
    const safeModelId = sanitizeModelId(modelId);
    setEditingPricing((prev) => {
      const next = new Set(prev);
      if (next.has(safeModelId)) {
        next.delete(safeModelId);
        setPricingEditDraft((prev) => {
          const nextDraft = { ...prev };
          delete nextDraft[safeModelId];
          return nextDraft;
        });
      } else {
        next.add(safeModelId);
        const current = modelPricing[safeModelId] || { kieCost: 0, marginPercent: 0 };
        setPricingEditDraft((prev) => ({
          ...prev,
          [safeModelId]: { kieCost: String(current.kieCost), marginPercent: String(current.marginPercent) },
        }));
      }
      return next;
    });
  };

  const handleSavePricing = async (modelId: string) => {
    const safeModelId = sanitizeModelId(modelId);
    const draft = pricingEditDraft[safeModelId];
    if (!draft) return;

    setSavingPricing((prev) => new Set([...prev, safeModelId]));
    setStatusMsg(null);

    const res = await saveModelPricingAction({
      modelId,
      kieCost: Number(draft.kieCost) || 0,
      marginPercent: Number(draft.marginPercent) || 0,
    });

    setSavingPricing((prev) => {
      const next = new Set(prev);
      next.delete(safeModelId);
      return next;
    });

    if (res.success) {
      setModelPricing((prev) => ({
        ...prev,
        [safeModelId]: { kieCost: Number(draft.kieCost) || 0, marginPercent: Number(draft.marginPercent) || 0 },
      }));
      setEditingPricing((prev) => {
        const next = new Set(prev);
        next.delete(safeModelId);
        return next;
      });
      setPricingEditDraft((prev) => {
        const nextDraft = { ...prev };
        delete nextDraft[safeModelId];
        return nextDraft;
      });
      setStatusMsg({
        text: 'Model pricing saved.',
      });
    } else {
      setStatusMsg({
        text: res.error || 'Failed to save model pricing',
        error: true,
      });
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    setStatusMsg(null);
    const res = await seedModelPricingAction();
    setSeeding(false);
    if (!res.success) {
      setStatusMsg({
        text: res.error || 'Failed to seed model pricing.',
        error: true,
      });
      return;
    }
    setStatusMsg({
      text: res.created > 0 ? `${res.created} model(s) seeded with default pricing.` : 'All models already have pricing.',
    });
    router.refresh();
  };

  const handleSaveGlobalMargin = async () => {
    const value = Number(globalMarginDraft);
    if (isNaN(value) || value < 0 || value > 1000) {
      setStatusMsg({
        text: 'Margin must be between 0 and 1000 percent.',
        error: true,
      });
      return;
    }
    setSavingGlobalMargin(true);
    setStatusMsg(null);

    const res = await saveGlobalMarginAction({ globalMarginPercent: value });

    setSavingGlobalMargin(false);
    if (res.success) {
      setGlobalMarginPercent(value);
      setGlobalMarginDraft(String(value));
      setStatusMsg({
        text: `Global margin saved: ${value}% profit on all models.`,
      });
    } else {
      setStatusMsg({
        text: res.error || 'Failed to save global margin',
        error: true,
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);

    const res = await updateModelsAction({ disabledModels });

    setSaving(false);
    if (res.success) {
      setStatusMsg({
        text: 'Model availability saved. The backend enforces this within ~30 seconds and the app hides disabled models on its next refresh.',
      });
      router.refresh();
    } else {
      setStatusMsg({
        text: res.error || 'Failed to save model availability',
        error: true,
      });
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Status toast */}
      {statusMsg && (
        <div
          className={`p-4 rounded-2xl text-sm font-medium flex items-center gap-2 ${
            statusMsg.error
              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
              : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
          }`}
        >
          {statusMsg.error ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/20 p-4">
          <div className="text-[11px] font-medium text-emerald-300 uppercase tracking-wide">
            Enabled
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {enabledCount}
          </div>
        </div>
        <div className="rounded-2xl bg-rose-500/5 border border-rose-500/20 p-4">
          <div className="text-[11px] font-medium text-rose-300 uppercase tracking-wide">
            Disabled
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {knownDisabledCount}
          </div>
        </div>
        <div className="rounded-2xl bg-slate-800/40 border border-slate-700/50 p-4">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
            Total models
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {MODEL_CATALOG.length}
          </div>
        </div>
      </div>

      <section className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-violet-500/10 flex items-center justify-center text-violet-400">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              AI Model Catalogue
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Grouped by capability. Models shared across modes are disabled
              everywhere.
            </p>
          </div>
        </div>

        {/* Global profit margin */}
        <div className="mt-4 mb-4 rounded-xl border border-slate-700/50 bg-slate-800/40 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-white">Global Profit Margin</div>
              <div className="text-[10px] text-slate-400">
                Applied to all models. User price = ceil(KIE price × (1 + margin%))
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={globalMarginDraft}
                onChange={(e) => setGlobalMarginDraft(e.target.value)}
                className="w-20 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-600 text-white text-sm focus:ring-1 focus:ring-indigo-500 focus:outline-none"
              />
              <span className="text-xs text-slate-400">%</span>
              <button
                type="button"
                onClick={handleSaveGlobalMargin}
                disabled={savingGlobalMargin}
                className="px-3 py-1.5 rounded-lg text-[10px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition-all"
              >
                {savingGlobalMargin ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  'Save'
                )}
              </button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[10px] text-slate-400">
            <span className="font-mono">Current global margin:</span>
            <span className="font-semibold text-indigo-400">{globalMarginPercent}%</span>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder={`Search ${MODEL_CATALOG.length} models by name or ID...`}
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-400 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              setExpandedCategories(
                allExpanded
                  ? new Set()
                  : new Set(MODEL_CATEGORIES.map((category) => category.key))
              )
            }
            className="shrink-0 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-[11px] font-semibold text-slate-300 hover:text-white hover:border-indigo-500/50 transition-all"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>

          <button
            type="button"
            onClick={handleSeed}
            disabled={seeding}
            className="shrink-0 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-[11px] font-semibold text-slate-300 hover:text-white hover:border-indigo-500/50 transition-all disabled:opacity-50"
          >
            {seeding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            Seed Defaults
          </button>
        </div>

        {knownDisabledCount > 0 && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-rose-500/5 border border-rose-500/20 px-3.5 py-2">
            <span className="text-xs text-rose-300">
              {knownDisabledCount} model(s) disabled
            </span>
            <button
              type="button"
              onClick={() => setDisabledModels([])}
              className="text-[11px] font-semibold text-rose-300 hover:text-white transition-colors"
            >
              Enable all
            </button>
          </div>
        )}

        <div className="mt-4 space-y-3">
          {visibleGroups.length === 0 && (
            <div className="py-8 text-center text-sm text-slate-400">
              No models match &ldquo;{modelSearch}&rdquo;.
            </div>
          )}

          {visibleGroups.map((group) => {
            const isOpen = isSearching || expandedCategories.has(group.key);
            const disabledInGroup = group.models.filter((model) =>
              disabledModelSet.has(model.id)
            ).length;
            const allDisabled = disabledInGroup === group.models.length;

            return (
              <div
                key={group.key}
                className="rounded-xl border border-slate-800/80 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-3 bg-slate-800/40 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleCategory(group.key)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-white whitespace-nowrap">
                      {group.label}
                    </span>
                    <span className="text-[11px] text-slate-400 truncate hidden sm:block">
                      {group.description}
                    </span>
                    <span className="ml-auto text-[10px] font-medium text-slate-400 whitespace-nowrap">
                      {group.models.length - disabledInGroup}/
                      {group.models.length}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCategoryEnabled(group.models, true)}
                      disabled={disabledInGroup === 0}
                      className="px-2 py-1 rounded-md text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      Enable all
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategoryEnabled(group.models, false)}
                      disabled={allDisabled}
                      className="px-2 py-1 rounded-md text-[10px] font-semibold bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      Disable all
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="grid grid-cols-1 gap-2 p-3">
                    {group.models.map((model) => {
                      const safeModelId = sanitizeModelId(model.id);
                      const isDisabled = disabledModelSet.has(model.id);
                      const pricing = modelPricing[safeModelId];
                      const isConfigured = pricing != null;
                      const kieCost = isConfigured ? pricing.kieCost : 0;
                      const isEditing = editingPricing.has(safeModelId);
                      const isSaving = savingPricing.has(safeModelId);
                      const userCost = calcUserCost(kieCost, globalMarginPercent);

                      return (
                        <div
                          key={model.id}
                          className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 transition-colors ${
                            isDisabled
                              ? 'bg-rose-500/5 border-rose-500/20'
                              : 'bg-slate-800/40 border-slate-700/50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-semibold truncate ${
                                isDisabled ? 'text-slate-400' : 'text-white'
                              }`}
                              title={model.name}
                            >
                              {model.name}
                            </div>
                            <div
                              className="text-[10px] font-mono text-slate-400 truncate"
                              title={model.id}
                            >
                              {model.id}
                            </div>
                            {model.alsoUsedIn &&
                              model.alsoUsedIn.length > 0 && (
                                <div className="text-[10px] text-indigo-400/80 mt-1 truncate">
                                  Also in{' '}
                                  {model.alsoUsedIn
                                    .map((c) => CATEGORY_LABEL[c])
                                    .join(', ')}
                                </div>
                              )}
                          </div>

                          {/* Pricing controls */}
                          <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
                            {isEditing ? (
                              <>
                                <div className="flex-1 min-w-0">
                                  <input
                                    type="number"
                                    value={pricingEditDraft[safeModelId]?.kieCost ?? String(kieCost)}
                                    onChange={(e) =>
                                      setPricingEditDraft((prev) => ({
                                        ...prev,
                                        [safeModelId]: {
                                          kieCost: e.target.value,
                                          marginPercent: String(globalMarginPercent),
                                        },
                                      }))
                                    }
                                    placeholder="KIE price"
                                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-600 text-white text-sm focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                                  />
                                </div>
                                <div className="flex-1 min-w-0 flex flex-col justify-end">
                                  <div className="text-[10px] text-slate-400 uppercase tracking-wider mb-0.5">
                                    User price
                                  </div>
                                  <div className="font-bold text-indigo-400">
                                    {calcUserCost(
                                      Number(
                                        pricingEditDraft[safeModelId]?.kieCost ??
                                          kieCost
                                      ),
                                      globalMarginPercent
                                    )}
                                    {' credits'}
                                  </div>
                                </div>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleSavePricing(model.id)}
                                    disabled={isSaving}
                                    className="px-3 py-2 rounded-lg text-[10px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition-all"
                                  >
                                    {isSaving ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Save className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => togglePricingEdit(model.id)}
                                    className="px-3 py-2 rounded-lg text-[10px] font-semibold text-slate-400 hover:text-white transition-all"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                {isConfigured ? (
                                  <div className="flex flex-col gap-1.5 w-full sm:w-auto">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5">
                                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-700/50 border border-slate-600/50">
                                          <span className="text-[9px] text-slate-400 font-mono">
                                            {kieCost}
                                          </span>
                                          <span className="text-[9px] text-indigo-400/70">
                                            KIE
                                          </span>
                                        </span>
                                        <span className="text-[10px] text-slate-500">
                                          platform price
                                        </span>
                                      </div>
                                      <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                                        <span className="text-[10px] font-bold text-emerald-400">
                                          {userCost}
                                        </span>
                                        <span className="text-[9px] text-emerald-300">
                                          credits charged to user
                                        </span>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1 px-2 py-1 rounded bg-rose-500/5 border border-rose-500/10">
                                      <span className="text-[9px] text-rose-400/80 font-mono">
                                        +{globalMarginPercent}%
                                      </span>
                                      <span className="text-[9px] text-slate-500">
                                        admin margin
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-center gap-2 w-full sm:w-auto">
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[10px] text-rose-400">
                                      <AlertTriangle className="w-3 h-3" />
                                      Not configured
                                    </span>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => togglePricingEdit(model.id)}
                                  className="shrink-0 px-3 py-1.5 rounded-lg text-[10px] font-medium transition-all text-indigo-400 hover:text-indigo-300 border border-transparent hover:border-indigo-500/20"
                                >
                                  Edit pricing
                                </button>
                              </>
                            )}
                          </div>

                          {/* Enable/Disable toggle */}
                          <button
                            type="button"
                            onClick={() => toggleModel(model.id)}
                            className={`mt-2 sm:mt-0 shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-medium transition-all ${
                              isDisabled
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30'
                                : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20'
                            }`}
                          >
                            {isDisabled ? 'Disabled' : 'Enabled'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Save bar */}
      <div className="flex items-center justify-end gap-2 pt-2">
        {hasChanges && (
          <button
            type="button"
            onClick={() => setDisabledModels(initialDisabledModels || [])}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-800/70 border border-slate-700/60 text-slate-300 text-sm font-semibold hover:text-white hover:border-slate-600 transition-all disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Discard Changes</span>
          </button>
        )}
        <button
          type="submit"
          disabled={saving || !hasChanges}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          <span>Save Changes</span>
        </button>
      </div>
    </form>
  );
}
