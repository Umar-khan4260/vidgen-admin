'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import {
  adminDb,
  adminStorage,
  FieldValue,
  STYLE_BUCKET_NAME,
} from '@/lib/firebase-admin';
import { requireAdmin } from '@/lib/admin-session';
import {
  DEFAULT_STYLES,
  normalizeStyle,
  sortStyles,
} from '@/lib/style-catalog';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/**
 * Uploads a style image to Firebase Storage and returns a long-lived
 * download URL. The token in the URL grants read access, so no Storage
 * security rule is needed for the app to display it.
 */
async function uploadStyleImage(file: File, styleId: string): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Please upload a PNG, JPEG, WebP or GIF image.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }

  const ext =
    (file.name.split('.').pop() || 'png')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'png';
  const path = `styles/${styleId}/${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
  const token = randomUUID();

  const bucket = adminStorage.bucket(STYLE_BUCKET_NAME);
  const buffer = Buffer.from(await file.arrayBuffer());

  await bucket.file(path).save(buffer, {
    contentType: file.type,
    resumable: false,
    metadata: {
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });

  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
    path
  )}?alt=media&token=${token}`;
}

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
    const removeImage =
      String(formData.get('removeImage') || '') === 'true';

    const collection = adminDb.collection('styles');
    const docRef = id ? collection.doc(id) : collection.doc();
    const existing = id ? await docRef.get() : null;

    let imageUrl =
      existing?.exists && typeof existing.data()?.imageUrl === 'string'
        ? String(existing.data()?.imageUrl)
        : '';

    if (image) {
      imageUrl = await uploadStyleImage(image, docRef.id);
    } else if (removeImage) {
      imageUrl = '';
    }

    const payload: Record<string, unknown> = {
      name,
      promptSuffix,
      accentColor,
      sortOrder,
      imageUrl,
      isDeleted: false,
      deletedAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!existing?.exists) {
      payload.createdAt = FieldValue.serverTimestamp();
    }

    await docRef.set(payload, { merge: true });

    revalidatePath('/styles');
    return { success: true as const, id: docRef.id, imageUrl };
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

/**
 * Moves a style one slot up/down by re-writing every active style's
 * `sortOrder`. Re-numbering the whole list keeps ordering stable even when
 * existing documents share the same sortOrder value.
 */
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
        isDeleted: false,
        deletedAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      created += 1;
    }

    if (created > 0) await batch.commit();

    const snapshot = await adminDb.collection('styles').get();
    const styles = sortStyles(
      snapshot.docs.map((doc) => normalizeStyle(doc.id, doc.data()))
    );

    revalidatePath('/styles');
    return { success: true as const, created, styles };
  } catch (error) {
    console.error('seedDefaultStylesAction error:', error);
    return failure(error);
  }
}
