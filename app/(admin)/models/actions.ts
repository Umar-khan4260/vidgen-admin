"use server";

import { adminDb, FieldValue } from '@/lib/firebase-admin';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/admin-session';

/**
 * Sanitizes a model ID for use as a Firestore document ID.
 * Model IDs like `wan/2-6-video-to-video` contain `/` which Firestore
 * interprets as a path separator, causing an odd-component-path error.
 * Replaces `/` with `-` so the ID becomes a single valid document segment.
 */
const sanitizeModelId = (modelId: string) => modelId.replace(/\//g, '-');

/**
 * Persists the model availability policy (`admin/config.disabledModels`).
 *
 * Only this field is written — system settings are managed on /settings. This
 * keeps the two pages independent so saving one can never wipe the other.
 */
export async function updateModelsAction(data: { disabledModels: string[] }) {
  try {
    await requireAdmin();
    const configRef = adminDb.collection('admin').doc('config');

    const disabledModels = Array.isArray(data.disabledModels)
      ? Array.from(
          new Set(
            data.disabledModels
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean)
          )
        )
      : [];

    await configRef.set(
      {
        disabledModels,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/models');
    revalidatePath('/settings');
    revalidatePath('/');

    return { success: true as const };
  } catch (error) {
    console.error('updateModelsAction error:', error);
    return {
      success: false as const,
      error:
        error instanceof Error
          ? error.message
          : 'Failed to update model availability',
    };
  }
}

/**
 * Persists the global profit margin percentage (`admin/config.globalMarginPercent`).
 * This margin is applied uniformly to every model's KIE cost to calculate the
 * user-charged price: userCost = round2(kieCost * (1 + globalMargin / 100)).
 * Also updates all existing modelPricing documents with the new margin.
 */
export async function saveGlobalMarginAction(data: {
  globalMarginPercent: number;
}) {
  try {
    await requireAdmin();

    const { globalMarginPercent } = data;

    if (
      typeof globalMarginPercent !== 'number' ||
      globalMarginPercent < 0 ||
      globalMarginPercent > 1000
    ) {
      return {
        success: false as const,
        error: 'Margin must be between 0 and 1000 percent.',
      };
    }

    const configRef = adminDb.collection('admin').doc('config');

    // Save global margin to admin config
    await configRef.set(
      {
        globalMarginPercent,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    // Update all existing modelPricing documents with the new global margin
    const pricingSnapshot = await adminDb.collection('modelPricing').get();
    const batch = adminDb.batch();
    for (const doc of pricingSnapshot.docs) {
      batch.set(
        doc.ref,
        { marginPercent: globalMarginPercent, updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    }
    await batch.commit();

    revalidatePath('/models');
    return { success: true as const };
  } catch (error) {
    console.error('saveGlobalMarginAction error:', error);
    return {
      success: false as const,
      error:
        error instanceof Error
          ? error.message
          : 'Failed to save global margin',
    };
  }
}

/**
 * Seeds default credit pricing into the `modelPricing` Firestore collection
 * (idempotent — skips models that already have pricing).
 *
 * Defaults are based on KIE's published pricing (kie.ai/pricing) converted to
 * credits (1 credit ≈ $0.005). Admin can override per model on /models.
 */
export async function seedModelPricingAction() {
  try {
    await requireAdmin();

    // Default pricing per model (kieCost in credits, marginPercent default 20)
    // Source: kie.ai/pricing — "From" price for each model's cheapest config.
    const defaults: Record<string, { kieCost: number; marginPercent: number }> = {
      // Text to Image
      'flux-kontext-max': { kieCost: 14, marginPercent: 20 },
      'flux-kontext-pro': { kieCost: 14, marginPercent: 20 },
      'flux-2/flex-text-to-image': { kieCost: 5, marginPercent: 20 },
      'flux-2/pro-text-to-image': { kieCost: 5, marginPercent: 20 },
      'google/imagen4': { kieCost: 4, marginPercent: 20 },
      'google/imagen4-fast': { kieCost: 4, marginPercent: 20 },
      'google/imagen4-ultra': { kieCost: 4, marginPercent: 20 },
      'google/nano-banana': { kieCost: 4, marginPercent: 20 },
      'google/nanobanana2': { kieCost: 8, marginPercent: 20 },
      'google/nano-banana-2-lite': { kieCost: 4, marginPercent: 20 },
      'nano-banana-pro': { kieCost: 18, marginPercent: 20 },
      'gpt-image/1.5-text-to-image': { kieCost: 4, marginPercent: 20 },
      'gpt/gpt-image-2-text-to-image': { kieCost: 6, marginPercent: 20 },
      'gpt-4o-image': { kieCost: 6, marginPercent: 20 },
      'grok-imagine/text-to-image': { kieCost: 4, marginPercent: 20 },
      'ideogram/v3-text-to-image': { kieCost: 3, marginPercent: 20 },
      'qwen/text-to-image': { kieCost: 4, marginPercent: 20 },
      'qwen2/text-to-image': { kieCost: 4, marginPercent: 20 },
      'bytedance/seedream': { kieCost: 3, marginPercent: 20 },
      'bytedance/seedream-v4-text-to-image': { kieCost: 5, marginPercent: 20 },
      'seedream/4.5-text-to-image': { kieCost: 6, marginPercent: 20 },
      'seedream/5-lite-text-to-image': { kieCost: 5, marginPercent: 20 },
      'seedream/5-pro-text-to-image': { kieCost: 5, marginPercent: 20 },
      'wan/2-7-image': { kieCost: 4, marginPercent: 20 },
      'wan/2-7-image-pro': { kieCost: 12, marginPercent: 20 },
      'z-image': { kieCost: 0, marginPercent: 20 },

      // Text to Video
      'bytedance/v1-lite-text-to-video': { kieCost: 2, marginPercent: 20 },
      'bytedance/v1-pro-text-to-video': { kieCost: 2, marginPercent: 20 },
      'grok-imagine/text-to-video': { kieCost: 2, marginPercent: 20 },
      'grok-imagine-video-1.5-preview': { kieCost: 2, marginPercent: 20 },
      'hailuo/02-text-to-video-pro': { kieCost: 30, marginPercent: 20 },
      'hailuo/02-text-to-video-standard': { kieCost: 12, marginPercent: 20 },
      'hailuo/2-3-text-to-video-pro': { kieCost: 22, marginPercent: 20 },
      'hailuo/2-3-text-to-video-standard': { kieCost: 22, marginPercent: 20 },
      'happy-horse/text-to-video': { kieCost: 28, marginPercent: 20 },
      'kling-2.6/text-to-video': { kieCost: 63, marginPercent: 20 },
      'kling/v2-1-master-text-to-video': { kieCost: 50, marginPercent: 20 },
      'kling/v2-1-pro-text-to-video': { kieCost: 50, marginPercent: 20 },
      'kling/v2-1-standard-text-to-video': { kieCost: 50, marginPercent: 20 },
      'kling/v2-5-turbo-text-to-video-pro': { kieCost: 63, marginPercent: 20 },
      'omnihuman/1-5-text-to-video': { kieCost: 27, marginPercent: 20 },
      'pika-1.5-text-to-video': { kieCost: 12, marginPercent: 20 },
      'pixverse/v4-5-text-to-video': { kieCost: 4, marginPercent: 20 },
      'pixverse/v5-text-to-video': { kieCost: 4, marginPercent: 20 },
      'runway/gen3-alpha-turbo': { kieCost: 12, marginPercent: 20 },
      'bytedance/seedance-1.5-lite-text-to-video': { kieCost: 2, marginPercent: 20 },
      'bytedance/seedance-1.5-pro-text-to-video': { kieCost: 2, marginPercent: 20 },
      'sora-2-text-to-video': { kieCost: 30, marginPercent: 20 },
      'sora-2-pro-text-to-video': { kieCost: 30, marginPercent: 20 },
      'veo3': { kieCost: 5, marginPercent: 20 },
      'veo3_fast': { kieCost: 5, marginPercent: 20 },
      'veo3_lite': { kieCost: 5, marginPercent: 20 },
      'volcengine/text-to-video': { kieCost: 8, marginPercent: 20 },
      'wan/2-2-a14b-text-to-video-turbo': { kieCost: 8, marginPercent: 20 },
      'wan/2-5-text-to-video': { kieCost: 60, marginPercent: 20 },
      'wan/2-6-text-to-video': { kieCost: 70, marginPercent: 20 },

      // Image to Video
      'bytedance/v1-lite-image-to-video': { kieCost: 2, marginPercent: 20 },
      'bytedance/v1-pro-image-to-video': { kieCost: 2, marginPercent: 20 },
      'bytedance/v1-pro-fast-image-to-video': { kieCost: 2, marginPercent: 20 },
      'grok-imagine/image-to-video': { kieCost: 2, marginPercent: 20 },
      'hailuo/02-image-to-video-pro': { kieCost: 30, marginPercent: 20 },
      'hailuo/02-image-to-video-standard': { kieCost: 12, marginPercent: 20 },
      'hailuo/2-3-image-to-video-pro': { kieCost: 22, marginPercent: 20 },
      'hailuo/2-3-image-to-video-standard': { kieCost: 22, marginPercent: 20 },
      'happy-horse/image-to-video': { kieCost: 28, marginPercent: 20 },
      'kling-2.6/image-to-video': { kieCost: 63, marginPercent: 20 },
      'kling-2.6/motion-control': { kieCost: 12, marginPercent: 20 },
      'kling/v2-1-master-image-to-video': { kieCost: 50, marginPercent: 20 },
      'kling/v2-1-pro': { kieCost: 50, marginPercent: 20 },
      'kling/v2-1-standard': { kieCost: 50, marginPercent: 20 },
      'kling/v2-5-turbo-image-to-video-pro': { kieCost: 63, marginPercent: 20 },
      'omnihuman/1-5-image-to-video': { kieCost: 27, marginPercent: 20 },
      'pika-1.5-image-to-video': { kieCost: 12, marginPercent: 20 },
      'pixverse/v4-5-image-to-video': { kieCost: 4, marginPercent: 20 },
      'pixverse/v5-image-to-video': { kieCost: 4, marginPercent: 20 },
      'runway-gen3-image-to-video': { kieCost: 12, marginPercent: 20 },
      'bytedance/seedance-1.5-pro': { kieCost: 2, marginPercent: 20 },
      'sora-2-image-to-video': { kieCost: 30, marginPercent: 20 },
      'sora-2-pro-image-to-video': { kieCost: 30, marginPercent: 20 },
      'volcengine/image-to-video': { kieCost: 8, marginPercent: 20 },
      'wan/2-2-a14b-image-to-video-turbo': { kieCost: 8, marginPercent: 20 },
      'wan/2-6-image-to-video': { kieCost: 70, marginPercent: 20 },

      // Video to Video
      'gemini-omni-video': { kieCost: 63, marginPercent: 20 },
      'minimax-h3/reference-to-video': { kieCost: 4, marginPercent: 20 },
      'aleph': { kieCost: 12, marginPercent: 20 },
      'bytedance/seedance-2': { kieCost: 17, marginPercent: 20 },
      'wan/2-6-video-to-video': { kieCost: 70, marginPercent: 20 },

      // Chat
      'gemini-3.1-pro': { kieCost: 100, marginPercent: 20 },
      'gemini-3.5-flash': { kieCost: 12, marginPercent: 20 },
      'gpt-5-2': { kieCost: 87, marginPercent: 20 },
      'grok-4-5': { kieCost: 24, marginPercent: 20 },
    };

    const batch = adminDb.batch();
    let created = 0;

    for (const [modelId, price] of Object.entries(defaults)) {
      const safeModelId = sanitizeModelId(modelId);
      const ref = adminDb.collection('modelPricing').doc(safeModelId);
      const existing = await ref.get();
      if (existing.exists) continue;

      batch.set(ref, {
        ...price,
        updatedAt: FieldValue.serverTimestamp(),
      });
      created += 1;
    }

    if (created > 0) await batch.commit();

    revalidatePath('/models');
    return { success: true as const, created };
  } catch (error) {
    console.error('seedModelPricingAction error:', error);
    return {
      success: false as const,
      error:
        error instanceof Error ? error.message : 'Failed to seed model pricing',
    };
  }
}

/**
 * Saves (or updates) the credit pricing for a single model in the
 * `modelPricing` Firestore collection. The Flutter app reads this directly to
 * check whether a user has enough credits before generating.
 */
export async function saveModelPricingAction(data: {
  modelId: string;
  kieCost: number;
  marginPercent: number;
}) {
  try {
    await requireAdmin();

    const { modelId, kieCost, marginPercent } = data;

    if (!modelId || typeof modelId !== 'string') {
      return { success: false as const, error: 'Model id is required.' };
    }

    if (typeof kieCost !== 'number' || kieCost < 0) {
      return { success: false as const, error: 'Kie cost must be a valid number.' };
    }

    if (typeof marginPercent !== 'number' || marginPercent < 0 || marginPercent > 1000) {
      return { success: false as const, error: 'Margin must be between 0 and 1000 percent.' };
    }

    const safeModelId = sanitizeModelId(modelId);

    await adminDb.collection('modelPricing').doc(safeModelId).set(
      {
        kieCost,
        marginPercent,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/models');
    return { success: true as const };
  } catch (error) {
    console.error('saveModelPricingAction error:', error);
    return {
      success: false as const,
      error:
        error instanceof Error
          ? error.message
          : 'Failed to save model pricing',
    };
  }
}
