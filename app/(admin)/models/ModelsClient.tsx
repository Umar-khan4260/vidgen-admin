"use client";

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  updateModelsAction,
  saveModelPricingAction,
  saveGlobalMarginAction,
  seedModelPricingAction,
} from './actions';
import {
  MODEL_CATALOG,
  MODEL_CATEGORIES,
  type CatalogModel,
  type ModelCategory,
} from '@/lib/model-catalog';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';

/**
 * Sanitizes a model ID for use as a Firestore document ID.
 * Model IDs like `wan/2-6-video-to-video` contain `/` which Firestore
 * interprets as a path separator. Replaces `/` with `-`.
 */
const sanitizeModelId = (modelId: string) => modelId.replace(/\//g, '-');

interface ModelsClientProps {
  initialDisabledModels: string[];
  initialModelPricing?: Record<string, { kieCost: number; marginPercent: number }>;
  initialGlobalMarginPercent?: number;
}

interface ModelPricing {
  kieCost: number;
  marginPercent: number;
}

const CATEGORY_LABEL: Record<ModelCategory, string> = MODEL_CATEGORIES.reduce(
  (acc, category) => {
    acc[category.key] = category.label;
    return acc;
  },
  {} as Record<ModelCategory, string>
);

const sortIds = (ids: string[]) => [...ids].sort().join('|');

/** Charges can be fractional, so round to 2 decimal places instead of to a
 * whole credit (ceil pushed a 0.6-credit charge up to 1). */
const roundCredits = (value: number) => Math.round(value * 100) / 100;

const calcUserCost = (kieCost: number, marginPercent: number) =>
  roundCredits(kieCost * (1 + marginPercent / 100));

/** Whole credits stay whole, fractional credits show 2 decimals. */
const formatCredits = (value: number) =>
  Number.isInteger(value) ? value.toString() : value.toFixed(2);

const ALL_CATEGORY_KEYS = MODEL_CATEGORIES.map((category) => category.key);

export default function ModelsClient({
  initialDisabledModels,
  initialModelPricing,
  initialGlobalMarginPercent,
}: ModelsClientProps) {
  const router = useRouter();

  const [disabledModels, setDisabledModels] = useState<string[]>(
    initialDisabledModels || []
  );
  const [modelPricing, setModelPricing] = useState<Record<string, ModelPricing>>(
    initialModelPricing || {}
  );
  const [globalMarginPercent, setGlobalMarginPercent] = useState<number>(
    initialGlobalMarginPercent || 0
  );
  const [marginDraft, setMarginDraft] = useState<string>(
    String(initialGlobalMarginPercent || 0)
  );
  const [savingMargin, setSavingMargin] = useState(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [editingPricing, setEditingPricing] = useState<Set<string>>(new Set());
  const [savingPricing, setSavingPricing] = useState<Set<string>>(new Set());
  const [seeding, setSeeding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(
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
  const allCollapsed =
    ALL_CATEGORY_KEYS.length > 0 &&
    ALL_CATEGORY_KEYS.every((key) => collapsedCategories.has(key));
  const hasChanges =
    sortIds(disabledModels) !== sortIds(initialDisabledModels || []);
  const marginDirty = Number(marginDraft) !== globalMarginPercent;

  const toggleModel = (modelId: string) => {
    setDisabledModels((prev) =>
      prev.includes(modelId)
        ? prev.filter((m) => m !== modelId)
        : [...prev, modelId]
    );
  };

  const toggleCategory = (categoryKey: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryKey)) {
        next.delete(categoryKey);
      } else {
        next.add(categoryKey);
      }
      return next;
    });
  };

  const toggleAllCategories = () => {
    setCollapsedCategories(allCollapsed ? new Set() : new Set(ALL_CATEGORY_KEYS));
  };

  const setCategoryEnabled = (models: CatalogModel[], enabled: boolean) => {
    const ids = models.map((model) => model.id);
    setDisabledModels((prev) =>
      enabled
        ? prev.filter((id) => !ids.includes(id))
        : Array.from(new Set([...prev, ...ids]))
    );
  };

  const startEditing = (modelId: string, currentCost: number) => {
    const safeModelId = sanitizeModelId(modelId);
    setEditingPricing((prev) => new Set([...prev, safeModelId]));
    setPriceDrafts((prev) => ({
      ...prev,
      [safeModelId]: String(currentCost),
    }));
  };

  const cancelEditing = (modelId: string) => {
    const safeModelId = sanitizeModelId(modelId);
    setEditingPricing((prev) => {
      const next = new Set(prev);
      next.delete(safeModelId);
      return next;
    });
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[safeModelId];
      return next;
    });
  };

  const handleSavePricing = async (modelId: string) => {
    const safeModelId = sanitizeModelId(modelId);
    const rawDraft = priceDrafts[safeModelId];
    if (rawDraft === undefined) return;

    const kieCost = Number(rawDraft);
    if (!Number.isFinite(kieCost) || kieCost < 0) {
      setStatusMsg({
        text: 'Platform price must be a valid number of 0 or more.',
        error: true,
      });
      return;
    }

    const existing = modelPricing[safeModelId];
    const marginPercent = existing ? existing.marginPercent : globalMarginPercent;

    setSavingPricing((prev) => new Set([...prev, safeModelId]));
    setStatusMsg(null);

    const res = await saveModelPricingAction({
      modelId,
      kieCost,
      marginPercent,
    });

    setSavingPricing((prev) => {
      const next = new Set(prev);
      next.delete(safeModelId);
      return next;
    });

    if (res.success) {
      setModelPricing((prev) => ({
        ...prev,
        [safeModelId]: { kieCost, marginPercent },
      }));
      cancelEditing(modelId);
      setStatusMsg({ text: 'Model pricing saved.' });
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
      text:
        res.created > 0
          ? `${res.created} model(s) seeded with default pricing.`
          : 'All models already have pricing.',
    });
    router.refresh();
  };

  const handleSaveMargin = async () => {
    const margin = Number(marginDraft);
    if (!Number.isFinite(margin) || margin < 0 || margin > 1000) {
      setStatusMsg({
        text: 'Global margin must be between 0 and 1000 percent.',
        error: true,
      });
      return;
    }

    setSavingMargin(true);
    setStatusMsg(null);

    const res = await saveGlobalMarginAction({ globalMarginPercent: margin });

    setSavingMargin(false);
    if (!res.success) {
      setStatusMsg({
        text: res.error || 'Failed to save global margin',
        error: true,
      });
      return;
    }

    setGlobalMarginPercent(margin);
    setModelPricing((prev) => {
      const next: Record<string, ModelPricing> = {};
      for (const [id, price] of Object.entries(prev)) {
        next[id] = { ...price, marginPercent: margin };
      }
      return next;
    });
    setStatusMsg({
      text: `Global margin set to ${margin}%. All existing model prices updated.`,
    });
    router.refresh();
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
    <form onSubmit={handleSave} className="space-y-4">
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

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder={`Search ${MODEL_CATALOG.length} models by name or ID...`}
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-400 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/70 border border-slate-700/60">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Margin
            </span>
            <input
              type="number"
              min={0}
              max={1000}
              step="any"
              aria-label="Global margin percent"
              value={marginDraft}
              onChange={(e) => setMarginDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveMargin();
                }
              }}
              className="w-12 bg-transparent text-right text-xs font-mono text-white focus:outline-none"
            />
            <span className="text-xs text-slate-400">%</span>
            <button
              type="button"
              onClick={() => void handleSaveMargin()}
              disabled={savingMargin || !marginDirty}
              className="ml-1 flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              title="Apply this margin to every model"
            >
              {savingMargin ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Check className="w-3 h-3" />
              )}
              Apply
            </button>
          </div>
          <button
            type="button"
            onClick={toggleAllCategories}
            disabled={isSearching}
            className="px-3 py-2 rounded-lg bg-slate-800/70 border border-slate-700/60 text-slate-300 text-xs font-semibold hover:bg-slate-700/70 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            {allCollapsed ? 'Expand all' : 'Collapse all'}
          </button>
          <button
            type="button"
            onClick={handleSeed}
            disabled={seeding || saving}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800/70 border border-slate-700/60 text-slate-300 text-xs font-semibold hover:bg-slate-700/70 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            {seeding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Seed defaults
          </button>
          <button
            type="button"
            onClick={() =>
              setCategoryEnabled(
                visibleGroups.flatMap((g) => g.models),
                true
              )
            }
            disabled={saving}
            className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            Enable all
          </button>
          <button
            type="button"
            onClick={() =>
              setCategoryEnabled(
                visibleGroups.flatMap((g) => g.models),
                false
              )
            }
            disabled={saving}
            className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-400 text-xs font-semibold hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            Disable all
          </button>
          <button
            type="submit"
            disabled={saving || !hasChanges}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            Save changes
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        {enabledCount} of {MODEL_CATALOG.length} models enabled ·{' '}
        {globalMarginPercent}% default margin
      </p>

      {/* Categories */}
      <div className="space-y-3">
        {visibleGroups.length === 0 && (
          <div className="py-10 text-center text-sm text-slate-400">
            No models match &ldquo;{modelSearch}&rdquo;.
          </div>
        )}

        {visibleGroups.map((group) => {
          const isOpen = isSearching || !collapsedCategories.has(group.key);
          const disabledInGroup = group.models.filter((model) =>
            disabledModelSet.has(model.id)
          ).length;
          const allDisabled = disabledInGroup === group.models.length;
          const enabledInGroup = group.models.length - disabledInGroup;

          return (
            <div
              key={group.key}
              className="rounded-xl border border-slate-800/80 bg-slate-900/40 overflow-hidden"
            >
              {/* Category header */}
              <div className="flex items-center justify-between gap-3 bg-slate-900/70 px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleCategory(group.key)}
                  disabled={isSearching}
                  className="flex items-center gap-2 text-left min-w-0 disabled:cursor-default"
                >
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white truncate">
                      {group.label}
                    </span>
                    <span className="block text-[10px] text-slate-500">
                      {group.description} · {enabledInGroup}/
                      {group.models.length} enabled
                    </span>
                  </span>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCategoryEnabled(group.models, true)}
                    disabled={disabledInGroup === 0 || saving}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    Enable all
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryEnabled(group.models, false)}
                    disabled={allDisabled || saving}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    Disable all
                  </button>
                </div>
              </div>

              {isOpen && (
                <div>
                  {/* Table header */}
                  <div className="grid grid-cols-12 gap-3 px-4 py-2 text-[10px] font-semibold text-slate-500 uppercase tracking-wider border-y border-slate-800/60 bg-slate-800/20">
                    <div className="col-span-4">Model</div>
                    <div className="col-span-2">Platform price</div>
                    <div className="col-span-2">Admin margin</div>
                    <div className="col-span-2">User credits</div>
                    <div className="col-span-1 text-center">Status</div>
                    <div className="col-span-1 text-right">Actions</div>
                  </div>

                  {/* Rows */}
                  <div className="divide-y divide-slate-800/50">
                    {group.models.map((model) => {
                      const safeModelId = sanitizeModelId(model.id);
                      const isDisabled = disabledModelSet.has(model.id);
                      const pricing = modelPricing[safeModelId];
                      const isConfigured = pricing != null;
                      const kieCost = isConfigured ? pricing.kieCost : 0;
                      const modelMargin = isConfigured
                        ? pricing.marginPercent
                        : globalMarginPercent;
                      const isEditing = editingPricing.has(safeModelId);
                      const isSavingRow = savingPricing.has(safeModelId);
                      const userCost = calcUserCost(kieCost, modelMargin);

                      return (
                        <div
                          key={model.id}
                          className={`grid grid-cols-12 gap-3 px-4 py-2.5 items-center transition-colors ${
                            isDisabled
                              ? 'bg-rose-500/[0.04]'
                              : 'hover:bg-slate-800/30'
                          }`}
                        >
                          {/* Model */}
                          <div className="col-span-4 min-w-0">
                            <div
                              className={`text-xs font-semibold truncate ${
                                isDisabled ? 'text-slate-400' : 'text-white'
                              }`}
                              title={model.name}
                            >
                              {model.name}
                            </div>
                            <div
                              className="text-[10px] font-mono text-slate-500 truncate"
                              title={model.id}
                            >
                              {model.id}
                            </div>
                            {model.alsoUsedIn && model.alsoUsedIn.length > 0 && (
                              <div className="text-[10px] text-indigo-400/80 mt-0.5 truncate">
                                Also in{' '}
                                {model.alsoUsedIn
                                  .map((c) => CATEGORY_LABEL[c])
                                  .join(', ')}
                              </div>
                            )}
                          </div>

                          {/* Platform price (editable) */}
                          <div className="col-span-2">
                            {isEditing ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  autoFocus
                                  value={priceDrafts[safeModelId] ?? ''}
                                  onChange={(e) =>
                                    setPriceDrafts((prev) => ({
                                      ...prev,
                                      [safeModelId]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleSavePricing(model.id);
                                    }
                                    if (e.key === 'Escape') {
                                      cancelEditing(model.id);
                                    }
                                  }}
                                  className="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-indigo-500/60 text-white text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSavePricing(model.id)}
                                  disabled={isSavingRow}
                                  className="p-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition-all"
                                  title="Save price"
                                >
                                  {isSavingRow ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Save className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => cancelEditing(model.id)}
                                  disabled={isSavingRow}
                                  className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-700/60 disabled:opacity-50 transition-all"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-baseline gap-1">
                                <span
                                  className={`font-mono text-xs ${
                                    isConfigured
                                      ? 'text-slate-200'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  {isConfigured ? kieCost : '—'}
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  KIE
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Admin margin (read-only) */}
                          <div className="col-span-2">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-300 text-[11px] font-mono">
                              +{modelMargin}%
                            </span>
                          </div>

                          {/* User credits (calculated) */}
                          <div className="col-span-2">
                            <div className="flex items-baseline gap-1">
                              <span className="font-bold text-emerald-400 text-sm">
                                {isConfigured ? formatCredits(userCost) : '—'}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                credits
                              </span>
                            </div>
                          </div>

                          {/* Status */}
                          <div className="col-span-1 flex justify-center">
                            <button
                              type="button"
                              onClick={() => toggleModel(model.id)}
                              aria-label={
                                isDisabled
                                  ? `Enable ${model.name}`
                                  : `Disable ${model.name}`
                              }
                              className={`relative inline-flex h-4 w-8 shrink-0 items-center rounded-full border transition-colors duration-200 focus:outline-none ${
                                isDisabled
                                  ? 'bg-slate-700/60 border-slate-600'
                                  : 'bg-emerald-500/30 border-emerald-500/40'
                              }`}
                            >
                              <span
                                className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform duration-200 ${
                                  isDisabled
                                    ? 'translate-x-0.5'
                                    : 'translate-x-4'
                                }`}
                              />
                            </button>
                          </div>

                          {/* Actions */}
                          <div className="col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                isEditing
                                  ? cancelEditing(model.id)
                                  : startEditing(model.id, kieCost)
                              }
                              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 transition-all"
                            >
                              {isEditing ? (
                                <>
                                  <X className="w-3 h-3" />
                                  Cancel
                                </>
                              ) : (
                                <>
                                  <Pencil className="w-3 h-3" />
                                  Edit price
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </form>
  );
}
