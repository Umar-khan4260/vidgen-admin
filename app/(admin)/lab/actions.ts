'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { adminDb, FieldValue } from '@/lib/firebase-admin';
import { requireAdmin } from '@/lib/admin-session';
import { DEFAULT_LAB_ITEMS, LAB_SECTIONS } from '@/lib/lab-catalog';

const failure = (error: unknown) => ({
  success: false as const,
  error:
    error instanceof Error ? error.message : 'Something went wrong. Try again.',
});

/** Cloudinary signed-upload handshake for Lab video files.
 *
 * The browser uploads the file straight to Cloudinary (so Next.js server
 * actions never see a multi-megabyte body), but it can only do so with a
 * short-lived signature created here using the API secret. The secret never
 * leaves the server.
 *
 * Required environment variables:
 *   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
 * Optional:
 *   CLOUDINARY_LAB_FOLDER (defaults to `vidgen/lab`)
 */
export async function createVideoUploadSignatureAction() {
  try {
    await requireAdmin();

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

    if (!cloudName || !apiKey || !apiSecret) {
      return {
        success: false as const,
        error:
          'Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to the admin environment.',
      };
    }

    const folder =
      process.env.CLOUDINARY_LAB_FOLDER?.trim() || 'vidgen/lab';
    const timestamp = Math.floor(Date.now() / 1000);

    // Cloudinary signatures: params sorted alphabetically, joined as
    // `key=value&…`, then the API secret is appended before SHA-1.
    const toSign = `folder=${folder}&timestamp=${timestamp}`;
    const signature = createHash('sha1')
      .update(`${toSign}${apiSecret}`)
      .digest('hex');

    return {
      success: true as const,
      cloudName,
      apiKey,
      timestamp,
      signature,
      folder,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/video/upload`,
    };
  } catch (error) {
    console.error('createVideoUploadSignatureAction error:', error);
    return failure(error);
  }
}

const sectionKeys = LAB_SECTIONS.map((entry) => entry.key);
const normalizeSection = (value: string) =>
  sectionKeys.includes(value as (typeof sectionKeys)[number])
    ? value
    : 'trending';

/** Creates a Lab item, or updates an existing one when `id` is present. */
export async function saveLabItemAction(formData: FormData) {
  try {
    await requireAdmin();

    const id = String(formData.get('id') || '').trim();
    const title = String(formData.get('title') || '').trim();
    if (!title) {
      return { success: false as const, error: 'Title is required.' };
    }

    const section = normalizeSection(
      String(formData.get('section') || 'trending')
    );
    const mediaType =
      String(formData.get('mediaType') || 'image') === 'video'
        ? 'video'
        : 'image';
    const mediaUrl = String(formData.get('mediaUrl') || '').trim();
    const aspectRatio =
      String(formData.get('aspectRatio') || '').trim() || '9:16';
    const ratingRaw = String(formData.get('rating') || '').trim();
    const sortOrder = Number(formData.get('sortOrder')) || 0;
    const isActive = String(formData.get('isActive') || 'true') !== 'false';
    const posterUrlInput = String(formData.get('posterUrl') || '').trim();

    const posterEntry = formData.get('poster');
    const poster =
      posterEntry instanceof File && posterEntry.size > 0 ? posterEntry : null;
    const removePoster = String(formData.get('removePoster') || '') === 'true';

    const collection = adminDb.collection('labItems');
    const docRef = id ? collection.doc(id) : collection.doc();
    const existing = id ? await docRef.get() : null;
    const existingData = existing?.exists ? existing.data() || {} : {};

    let posterUrl =
      posterUrlInput ||
      (typeof existingData.posterUrl === 'string'
        ? existingData.posterUrl
        : '');
    let posterData =
      typeof existingData.posterData === 'string'
        ? existingData.posterData
        : '';

    if (poster) {
      // The browser resizes and re-encodes the photo before submitting; store
      // it as base64 so no Firebase Storage / billing is required.
      const buffer = Buffer.from(await poster.arrayBuffer());
      posterData = buffer.toString('base64');
      posterUrl = '';

      // Firestore rejects documents over 1 MiB. Keep a safety margin and give
      // the admin a readable error instead of a raw Firestore failure.
      if (posterData.length > 900_000) {
        return {
          success: false as const,
          error:
            'That poster is still too large after compression. Please try a smaller one.',
        };
      }
    } else if (removePoster) {
      posterData = '';
      posterUrl = '';
    } else if (posterUrlInput) {
      // New URL replaces any previously uploaded base64 poster.
      posterData = '';
    }

    if (!posterData && !posterUrl) {
      return {
        success: false as const,
        error: 'A poster image (upload or URL) is required.',
      };
    }

    let rating: number | null = null;
    if (ratingRaw) {
      const parsed = Number(ratingRaw);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
        return {
          success: false as const,
          error: 'Rating must be a number between 0 and 10.',
        };
      }
      rating = parsed > 0 ? parsed : null;
    }

    if (mediaType === 'video' && !mediaUrl) {
      return {
        success: false as const,
        error: 'A video URL is required for video items.',
      };
    }

    const payload: Record<string, unknown> = {
      title,
      section,
      mediaType,
      posterUrl,
      posterData,
      mediaUrl: mediaType === 'video' ? mediaUrl : '',
      aspectRatio,
      rating,
      sortOrder,
      isActive,
      isDeleted: false,
      deletedAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!existing?.exists) {
      payload.createdAt = FieldValue.serverTimestamp();
    }

    await docRef.set(payload, { merge: true });

    revalidatePath('/lab');
    return {
      success: true as const,
      id: docRef.id,
      posterUrl,
      posterData,
    };
  } catch (error) {
    console.error('saveLabItemAction error:', error);
    return failure(error);
  }
}

/** Soft-deletes an item so the app stops showing it without losing the doc. */
export async function softDeleteLabItemAction(id: string) {
  try {
    await requireAdmin();
    if (!id) throw new Error('Item id is required.');

    await adminDb.collection('labItems').doc(id).set(
      {
        isDeleted: true,
        deletedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/lab');
    return { success: true as const };
  } catch (error) {
    console.error('softDeleteLabItemAction error:', error);
    return failure(error);
  }
}

/** Brings a soft-deleted item back into the app. */
export async function restoreLabItemAction(id: string) {
  try {
    await requireAdmin();
    if (!id) throw new Error('Item id is required.');

    await adminDb.collection('labItems').doc(id).set(
      {
        isDeleted: false,
        deletedAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/lab');
    return { success: true as const };
  } catch (error) {
    console.error('restoreLabItemAction error:', error);
    return failure(error);
  }
}

/** Shows/hides an item in the app without deleting it. */
export async function setLabItemActiveAction(id: string, isActive: boolean) {
  try {
    await requireAdmin();
    if (!id) throw new Error('Item id is required.');

    await adminDb.collection('labItems').doc(id).set(
      {
        isActive,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    revalidatePath('/lab');
    return { success: true as const };
  } catch (error) {
    console.error('setLabItemActiveAction error:', error);
    return failure(error);
  }
}

/** Moves an item one slot up/down inside its own section. */
export async function moveLabItemAction(id: string, direction: 'up' | 'down') {
  try {
    await requireAdmin();
    if (!id) throw new Error('Item id is required.');

    const doc = await adminDb.collection('labItems').doc(id).get();
    if (!doc.exists) throw new Error('Item not found.');
    const targetSection = String(doc.data()?.section || 'trending');

    const snapshot = await adminDb.collection('labItems').get();
    const siblings = snapshot.docs
      .map((entry) => ({
        id: entry.id,
        section: String(entry.data().section || 'trending'),
        sortOrder: Number(entry.data().sortOrder) || 0,
        title: String(entry.data().title || entry.id),
        isDeleted: entry.data().isDeleted === true,
      }))
      .filter((entry) => !entry.isDeleted && entry.section === targetSection)
      .sort(
        (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
      );

    const index = siblings.findIndex((entry) => entry.id === id);
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= siblings.length) {
      return { success: true as const };
    }

    [siblings[index], siblings[swapIndex]] = [
      siblings[swapIndex],
      siblings[index],
    ];

    const batch = adminDb.batch();
    siblings.forEach((entry, position) => {
      batch.set(
        adminDb.collection('labItems').doc(entry.id),
        {
          sortOrder: (position + 1) * 10,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });
    await batch.commit();

    revalidatePath('/lab');
    return { success: true as const };
  } catch (error) {
    console.error('moveLabItemAction error:', error);
    return failure(error);
  }
}

/** Writes the bundled sample items into Firestore (idempotent). */
export async function seedDefaultLabItemsAction() {
  try {
    await requireAdmin();

    const batch = adminDb.batch();
    let created = 0;

    for (const seed of DEFAULT_LAB_ITEMS) {
      const ref = adminDb.collection('labItems').doc(seed.id);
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

    revalidatePath('/lab');
    return { success: true as const, created };
  } catch (error) {
    console.error('seedDefaultLabItemsAction error:', error);
    return failure(error);
  }
}
