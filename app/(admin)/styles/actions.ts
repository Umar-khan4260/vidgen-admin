'use server';

import { revalidatePath } from 'next/cache';
import { adminDb, FieldValue } from '@/lib/firebase-admin';
import { requireAdmin } from '@/lib/admin-session';
import { DEFAULT_STYLES } from '@/lib/style-catalog';

const failure = (error: unknown) => ({
  success: false as const,
  error:
    error instanceof Error ? error.message : 'Something went wrong. Try again.',
});

/** Creates a style, or updates an existing one when `id` is present. */
export async function saveStyleAction(formData: FormData) {
  try {
    await requireAdmin();

    const id = String(formData.get('id') || '').trim();
    const name = String(formData.get('name') || '').trim();
    if (!name) {
      return { success: false as const, error: 'Style name is required.' };
    }

    const promptSuffix =
      String(formData.get('promptSuffix') || '').trim() ||
      `${name.toLowerCase()} style`;
    const accentColor =
      String(formData.get('accentColor') || '').trim() || '#5B8DEF';
    const sortOrder = Number(formData.get('sortOrder')) || 0;

    const imageEntry = formData.get('image');
    const image =
      imageEntry instanceof File && imageEntry.size > 0 ? imageEntry : null;
    const removeImage = String(formData.get('removeImage') || '') === 'true';

    const collection = adminDb.collection('styles');
    const docRef = id ? collection.doc(id) : collection.doc();
    const existing = id ? await docRef.get() : null;
    const existingData = existing?.exists ? existing.data() || {} : {};

    let imageUrl =
      typeof existingData.imageUrl === 'string' ? existingData.imageUrl : '';
    let imageData =
      typeof existingData.imageData === 'string' ? existingData.imageData : '';

    if (image) {
      // The browser resizes and re-encodes the photo before submitting; store
      // it as base64 so no Firebase Storage / billing is required.
      const buffer = Buffer.from(await image.arrayBuffer());
      imageData = buffer.toString('base64');
      imageUrl = '';

      // Firestore rejects documents over 1 MiB. Keep a safety margin and give
      // the admin a readable error instead of a raw Firestore failure.
      if (imageData.length > 900_000) {
        return {
          success: false as const,
          error:
            'That image is still too large after compression. Please try a smaller one.',
        };
      }
    } else if (removeImage) {
      imageData = '';
      imageUrl = '';
    }

    const payload: Record<string, unknown> = {
      name,
      promptSuffix,
      accentColor,
      sortOrder,
      imageUrl,
      imageData,
      isDeleted: false,
      deletedAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!existing?.exists) {
      payload.createdAt = FieldValue.serverTimestamp();
    }

    await docRef.set(payload, { merge: true });

    revalidatePath('/styles');
    return { success: true as const, id: docRef.id, imageUrl, imageData };
  } catch (error) {
    console.error('saveStyleAction error:', error);
    return failure(error);
  }
}

/** Soft-deletes a style so the app stops showing it without losing the doc. */
export async function softDeleteStyleAction(id: string) {
  try {
    await requireAdmin();
    if (!id) throw new Error('Style id is required.');

    await adminDb.collection('styles').doc(id).set(
      {
        isDeleted: true,
        deletedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/styles');
    return { success: true as const };
  } catch (error) {
    console.error('softDeleteStyleAction error:', error);
    return failure(error);
  }
}

/** Brings a soft-deleted style back into the app. */
export async function restoreStyleAction(id: string) {
  try {
    await requireAdmin();
    if (!id) throw new Error('Style id is required.');

    await adminDb.collection('styles').doc(id).set(
      {
        isDeleted: false,
        deletedAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/styles');
    return { success: true as const };
  } catch (error) {
    console.error('restoreStyleAction error:', error);
    return failure(error);
  }
}

/** Moves a style one slot up/down by re-writing every active style's sortOrder. */
export async function moveStyleAction(id: string, direction: 'up' | 'down') {
  try {
    await requireAdmin();
    if (!id) throw new Error('Style id is required.');

    const snapshot = await adminDb.collection('styles').get();
    const active = snapshot.docs
      .map((doc) => ({
        id: doc.id,
        sortOrder: Number(doc.data().sortOrder) || 0,
        name: String(doc.data().name || doc.id),
        isDeleted: doc.data().isDeleted === true,
      }))
      .filter((style) => !style.isDeleted)
      .sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
      );

    const index = active.findIndex((style) => style.id === id);
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= active.length) {
      return { success: true as const };
    }

    [active[index], active[swapIndex]] = [active[swapIndex], active[index]];

    const batch = adminDb.batch();
    active.forEach((style, position) => {
      batch.set(
        adminDb.collection('styles').doc(style.id),
        {
          sortOrder: (position + 1) * 10,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });
    await batch.commit();

    revalidatePath('/styles');
    return { success: true as const };
  } catch (error) {
    console.error('moveStyleAction error:', error);
    return failure(error);
  }
}

/** Writes the current hardcoded styles into Firestore (idempotent). */
export async function seedDefaultStylesAction() {
  try {
    await requireAdmin();

    const batch = adminDb.batch();
    let created = 0;

    for (const seed of DEFAULT_STYLES) {
      const ref = adminDb.collection('styles').doc(seed.id);
      const existing = await ref.get();
      if (existing.exists) continue;

      batch.set(ref, {
        ...seed,
        imageData: '',
        isDeleted: false,
        deletedAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      created += 1;
    }

    if (created > 0) await batch.commit();

    revalidatePath('/styles');
    return { success: true as const, created };
  } catch (error) {
    console.error('seedDefaultStylesAction error:', error);
    return failure(error);
  }
}
