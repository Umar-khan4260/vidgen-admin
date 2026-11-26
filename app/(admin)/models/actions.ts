"use server";

import { adminDb, FieldValue } from '@/lib/firebase-admin';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/admin-session';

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

    await adminDb.collection('modelPricing').doc(modelId).set(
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
