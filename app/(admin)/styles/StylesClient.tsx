'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  moveStyleAction,
  restoreStyleAction,
  saveStyleAction,
  seedDefaultStylesAction,
  softDeleteStyleAction,
} from './actions';
import { type StyleRecord } from '@/lib/style-catalog';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';

interface StylesClientProps {
  initialStyles: StyleRecord[];
}

interface StyleForm {
  id: string;
  name: string;
  promptSuffix: string;
  accentColor: string;
  sortOrder: number;
}

const EMPTY_FORM: StyleForm = {
  id: '',
  name: '',
  promptSuffix: '',
  accentColor: '#5B8DEF',
  sortOrder: 0,
};

const sortStyles = (styles: StyleRecord[]) =>
  [...styles].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
  );

const isHexColor = (value: string) => /^#[0-9a-fA-F]{6}$/.test(value);

/**
 * Firestore caps a single document at 1 MiB and base64 inflates bytes by ~33%.
 * Re-encode uploads in the browser so they comfortably fit: longest edge is
 * capped and JPEG quality drops until the blob is under the target size.
 */
const MAX_IMAGE_EDGE = 1024;
const TARGET_IMAGE_BYTES = 600 * 1024;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const loadImageElement = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be decoded.'));
    img.src = url;
  });

const canvasToJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });

async function compressImage(file: File): Promise<File> {
  // Already small — keep the original bytes (and any transparency/animation).
  if (file.size <= TARGET_IMAGE_BYTES && file.type !== 'image/gif') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const longestEdge = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longestEdge) return file;

    let blob: Blob | null = null;

    // Try progressively smaller canvases until the encoded size fits.
    for (const edge of [MAX_IMAGE_EDGE, 768, 512]) {
      const scale = Math.min(1, edge / longestEdge);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      // JPEG has no alpha channel; paint white so transparent PNGs do not
      // come out with a black background.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      for (let quality = 0.85; quality >= 0.5; quality -= 0.1) {
        blob = await canvasToJpeg(canvas, quality);
        if (!blob || blob.size <= TARGET_IMAGE_BYTES) break;
      }

      if (blob && blob.size <= TARGET_IMAGE_BYTES) break;
    }

    if (!blob) return file;
    if (blob.size >= file.size && file.size <= TARGET_IMAGE_BYTES) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'style';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    // If the browser cannot decode it, let the server report the real error.
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function StylesClient({ initialStyles }: StylesClientProps) {
  const router = useRouter();

  const [styles, setStyles] = useState<StyleRecord[]>(
    sortStyles(initialStyles || [])
  );
  const [search, setSearch] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<StyleForm>(EMPTY_FORM);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [status, setStatus] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Release the object URL used for the new-image preview.
  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  const activeStyles = useMemo(
    () => styles.filter((style) => !style.isDeleted),
    [styles]
  );
  const deletedStyles = useMemo(
    () => styles.filter((style) => style.isDeleted),
    [styles]
  );

  const visibleStyles = useMemo(() => {
    const query = search.trim().toLowerCase();
    return styles
      .filter((style) => (showDeleted ? true : !style.isDeleted))
      .filter(
        (style) =>
          !query ||
          style.name.toLowerCase().includes(query) ||
          style.promptSuffix.toLowerCase().includes(query)
      );
  }, [styles, search, showDeleted]);

  const openCreate = () => {
    const nextOrder =
      activeStyles.length > 0
        ? Math.max(...activeStyles.map((style) => style.sortOrder)) + 10
        : 10;
    setForm({ ...EMPTY_FORM, sortOrder: nextOrder });
    setImageFile(null);
    setImagePreview(null);
    setRemoveImage(false);
    setStatus(null);
    setModalOpen(true);
  };

  const openEdit = (style: StyleRecord) => {
    setForm({
      id: style.id,
      name: style.name,
      promptSuffix: style.promptSuffix,
      accentColor: style.accentColor,
      sortOrder: style.sortOrder,
    });
    setImageFile(null);
    setImagePreview(
      style.imageData
        ? `data:image/jpeg;base64,${style.imageData}`
        : style.imageUrl.startsWith('http')
          ? style.imageUrl
          : null
    );
    setRemoveImage(false);
    setStatus(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setImagePreview(null);
    setRemoveImage(false);
  };

  const pickImage = (file: File | null) => {
    if (imagePreview?.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
    if (file) {
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
      setRemoveImage(false);
    } else {
      setImageFile(null);
      setImagePreview(null);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setStatus({ text: 'Style name is required.', error: true });
      return;
    }

    setSaving(true);
    setStatus(null);

    let uploadFile: File | null = null;
    if (imageFile) {
      if (imageFile.size > MAX_SOURCE_BYTES) {
        setSaving(false);
        setStatus({
          text: `That image is ${formatBytes(imageFile.size)}. Please choose one under ${formatBytes(MAX_SOURCE_BYTES)}.`,
          error: true,
        });
        return;
      }
      uploadFile = await compressImage(imageFile);
    }

    const payload = new FormData();
    payload.set('id', form.id);
    payload.set('name', form.name);
    payload.set('promptSuffix', form.promptSuffix);
    payload.set('accentColor', form.accentColor);
    payload.set('sortOrder', String(form.sortOrder));
    if (uploadFile) payload.set('image', uploadFile);
    if (removeImage) payload.set('removeImage', 'true');

    const res = await saveStyleAction(payload);
    setSaving(false);

    if (!res.success) {
      setStatus({ text: res.error || 'Could not save the style.', error: true });
      return;
    }

    const saved: StyleRecord = {
      id: res.id,
      name: form.name.trim(),
      promptSuffix:
        form.promptSuffix.trim() || `${form.name.trim().toLowerCase()} style`,
      imageUrl: res.imageUrl || '',
      imageData: res.imageData || '',
      accentColor: form.accentColor || '#5B8DEF',
      sortOrder: Number(form.sortOrder) || 0,
      isDeleted: false,
    };

    setStyles((prev) => {
      const next = form.id
        ? prev.map((item) => (item.id === saved.id ? saved : item))
        : [...prev, saved];
      return sortStyles(next);
    });

    setStatus({
      text: form.id ? 'Style updated.' : 'Style added.',
    });
    setModalOpen(false);
    setForm(EMPTY_FORM);
    setImageFile(null);
    setImagePreview(null);
    setRemoveImage(false);
    router.refresh();
  };

  const handleSoftDelete = async (style: StyleRecord) => {
    if (
      !confirm(
        `Remove "${style.name}" from the app? It is soft-deleted and can be restored later.`
      )
    ) {
      return;
    }
    setBusyId(style.id);
    setStatus(null);
    const res = await softDeleteStyleAction(style.id);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not remove the style.', error: true });
      return;
    }
    setStyles((prev) =>
      prev.map((item) =>
        item.id === style.id ? { ...item, isDeleted: true } : item
      )
    );
    setStatus({ text: `"${style.name}" removed.` });
    router.refresh();
  };

  const handleRestore = async (style: StyleRecord) => {
    setBusyId(style.id);
    setStatus(null);
    const res = await restoreStyleAction(style.id);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not restore the style.', error: true });
      return;
    }
    setStyles((prev) =>
      prev.map((item) =>
        item.id === style.id ? { ...item, isDeleted: false } : item
      )
    );
    setStatus({ text: `"${style.name}" restored.` });
    router.refresh();
  };

  const handleMove = async (style: StyleRecord, direction: 'up' | 'down') => {
    setBusyId(style.id);
    setStatus(null);
    const res = await moveStyleAction(style.id, direction);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not reorder styles.', error: true });
      return;
    }

    setStyles((prev) => {
      const active = sortStyles(prev.filter((item) => !item.isDeleted));
      const index = active.findIndex((item) => item.id === style.id);
      const swapIndex = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || swapIndex < 0 || swapIndex >= active.length) return prev;

      [active[index], active[swapIndex]] = [active[swapIndex], active[index]];
      const reordered = new Map(
        active.map((item, position) => [item.id, (position + 1) * 10])
      );

      return sortStyles(
        prev.map((item) =>
          reordered.has(item.id)
            ? { ...item, sortOrder: reordered.get(item.id) as number }
            : item
        )
      );
    });

    router.refresh();
  };

  const handleSeed = async () => {
    setSeeding(true);
    setStatus(null);
    const res = await seedDefaultStylesAction();
    setSeeding(false);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not seed styles.', error: true });
      return;
    }
    setStatus({
      text:
        res.created > 0
          ? `${res.created} default style(s) written to Firestore.`
          : 'All default styles already exist.',
    });
    router.refresh();
  };

  return (
    <div className="space-y-5">
      {status && (
        <div
          className={`p-4 rounded-2xl text-sm font-medium flex items-center gap-2 ${
            status.error
              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
              : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
          }`}
        >
          {status.error ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{status.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/20 p-4">
          <div className="text-[11px] font-medium text-emerald-300 uppercase tracking-wide">
            Active
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {activeStyles.length}
          </div>
        </div>
        <div className="rounded-2xl bg-rose-500/5 border border-rose-500/20 p-4">
          <div className="text-[11px] font-medium text-rose-300 uppercase tracking-wide">
            Deleted
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {deletedStyles.length}
          </div>
        </div>
        <div className="rounded-2xl bg-slate-800/40 border border-slate-700/50 p-4">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
            Total
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {styles.length}
          </div>
        </div>
      </div>

      <section className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-violet-500/10 flex items-center justify-center text-violet-400">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              Studio Styles
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              The app fetches this list directly from Firestore. Changes appear
              within ~5 minutes without an app release.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search styles by name or prompt text..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-400 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 shrink-0">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(event) => setShowDeleted(event.target.checked)}
              className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-indigo-500"
            />
            Show deleted
          </label>

          <button
            type="button"
            onClick={handleSeed}
            disabled={seeding}
            className="shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-[11px] font-semibold text-slate-300 hover:text-white hover:border-indigo-500/50 transition-all disabled:opacity-50"
          >
            {seeding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            Seed Defaults
          </button>

          <button
            type="button"
            onClick={openCreate}
            className="shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-lg shadow-indigo-600/25 transition-all"
          >
            <Plus className="w-4 h-4" />
            Add Style
          </button>
        </div>

        {visibleStyles.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            {styles.length === 0
              ? 'No styles yet. Click "Seed Defaults" to add the current app styles.'
              : 'No styles match your search.'}
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {visibleStyles.map((style) => {
              const isBusy = busyId === style.id;
              return (
                <div
                  key={style.id}
                  className={`rounded-2xl border overflow-hidden flex flex-col ${
                    style.isDeleted
                      ? 'border-rose-500/25 bg-rose-500/5 opacity-80'
                      : 'border-slate-700/60 bg-slate-800/40'
                  }`}
                >
                  <div className="relative h-28 w-full bg-slate-900">
                    {style.imageData ? (
                      // Base64 image stored in Firestore — render inline
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`data:image/jpeg;base64,${style.imageData}`}
                        alt={style.name}
                        className="h-28 w-full object-cover"
                      />
                    ) : style.imageUrl.startsWith('http') ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={style.imageUrl}
                        alt={style.name}
                        className="h-28 w-full object-cover"
                      />
                    ) : (
                      <div
                        className="h-28 w-full flex items-center justify-center"
                        style={{
                          background: `linear-gradient(135deg, ${style.accentColor}55, ${style.accentColor}11)`,
                        }}
                      >
                        <span className="text-[10px] text-slate-300 text-center px-3 leading-relaxed">
                          Bundled image
                          <br />
                          <span className="font-mono text-[9px] text-slate-400">
                            {style.imageUrl || 'no image'}
                          </span>
                        </span>
                      </div>
                    )}

                    {style.isDeleted && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-500/30">
                        Deleted
                      </span>
                    )}
                  </div>

                  <div className="p-3 flex-1 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {style.name}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          &ldquo;{style.promptSuffix}&rdquo;
                        </div>
                      </div>
                      <span
                        className="mt-1 h-4 w-4 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: style.accentColor }}
                        title={style.accentColor}
                      />
                    </div>

                    <div className="mt-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(style)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-700/50 text-slate-200 hover:bg-slate-700 transition-all"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>

                      {!style.isDeleted && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleMove(style, 'up')}
                            disabled={isBusy}
                            className="p-1.5 rounded-lg bg-slate-700/40 text-slate-300 hover:text-white hover:bg-slate-700 transition-all disabled:opacity-40"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMove(style, 'down')}
                            disabled={isBusy}
                            className="p-1.5 rounded-lg bg-slate-700/40 text-slate-300 hover:text-white hover:bg-slate-700 transition-all disabled:opacity-40"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSoftDelete(style)}
                            disabled={isBusy}
                            className="ml-auto p-1.5 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-all disabled:opacity-40"
                            title="Soft delete"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </>
                      )}

                      {style.isDeleted && (
                        <button
                          type="button"
                          onClick={() => handleRestore(style)}
                          disabled={isBusy}
                          className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 hover:bg-emerald-500/20 transition-all disabled:opacity-40"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Undo2 className="w-3 h-3" />
                          )}
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700/70 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <Palette className="w-5 h-5 text-indigo-400" />
                <h2 className="text-base font-semibold text-white">
                  {form.id ? 'Edit Style' : 'Add Style'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-all disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Style image
                </label>
                <div className="flex items-center gap-3">
                  <div className="relative h-24 w-40 rounded-xl overflow-hidden border border-slate-700 bg-slate-800 shrink-0">
                    {imagePreview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imagePreview}
                        alt="Style preview"
                        className="h-24 w-40 object-cover"
                      />
                    ) : (
                      <div className="h-24 w-40 flex flex-col items-center justify-center text-slate-500 gap-1">
                        <ImagePlus className="w-5 h-5" />
                        <span className="text-[10px]">No image</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(event) =>
                        pickImage(event.target.files?.[0] || null)
                      }
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-xs font-semibold text-slate-200 hover:border-indigo-500/50 transition-all"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {imageFile ? 'Change image' : 'Upload image'}
                    </button>
                    {form.id && (
                      <button
                        type="button"
                        onClick={() => {
                          pickImage(null);
                          setRemoveImage(true);
                        }}
                        className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 text-left"
                      >
                        Remove image
                      </button>
                    )}
                    <span className="text-[10px] text-slate-500">
                      PNG, JPEG, WebP or GIF · auto-compressed to fit Firestore
                      {imageFile ? ` · ${formatBytes(imageFile.size)} selected` : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Name
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="e.g. Watercolor"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Prompt suffix
                </label>
                <input
                  type="text"
                  value={form.promptSuffix}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      promptSuffix: event.target.value,
                    }))
                  }
                  placeholder={`e.g. ${form.name || 'watercolor'} style`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                />
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Appended as: <span className="font-mono">prompt, {form.promptSuffix || `${form.name || 'style'} style`}</span>
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Accent color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={
                        isHexColor(form.accentColor)
                          ? form.accentColor
                          : '#5B8DEF'
                      }
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          accentColor: event.target.value,
                        }))
                      }
                      className="h-10 w-12 rounded-lg border border-slate-700/60 bg-slate-800/70 p-1 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={form.accentColor}
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          accentColor: event.target.value,
                        }))
                      }
                      className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white font-mono text-xs focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Sort order
                  </label>
                  <input
                    type="number"
                    value={form.sortOrder}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        sortOrder: Number(event.target.value) || 0,
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="px-4 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-slate-300 text-sm font-semibold hover:text-white transition-all disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {form.id ? 'Save changes' : 'Add style'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
