import { adminDb } from '@/lib/firebase-admin';
import ModelsClient from './ModelsClient';

export const dynamic = 'force-dynamic';

export default async function ModelsPage() {
  const [configDoc, pricingSnapshot] = await Promise.all([
    adminDb.collection('admin').doc('config').get(),
    adminDb.collection('modelPricing').get(),
  ]);

  const config = configDoc.data() || {};

  const disabledModels = Array.isArray(config.disabledModels)
    ? config.disabledModels.filter(
        (id: unknown): id is string => typeof id === 'string'
      )
    : [];

  const globalMarginPercent =
    typeof config.globalMarginPercent === 'number'
      ? config.globalMarginPercent
      : 0;

  // Build a map of modelId -> pricing for quick lookup in the client.
  const modelPricing: Record<string, { kieCost: number; marginPercent: number }> = {};
  for (const doc of pricingSnapshot.docs) {
    const data = doc.data();
    modelPricing[doc.id] = {
      kieCost: typeof data.kieCost === 'number' ? data.kieCost : 0,
      marginPercent: typeof data.marginPercent === 'number' ? data.marginPercent : 0,
    };
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Model Management
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Enable or disable the AI models served by the backend. Disabled models
          are blocked on every generation and chat request, and are hidden from
          the app&apos;s model lists.
        </p>
      </div>

      <ModelsClient
        initialDisabledModels={disabledModels}
        initialModelPricing={modelPricing}
        initialGlobalMarginPercent={globalMarginPercent}
      />
    </div>
  );
}
