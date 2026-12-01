'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  createVideoUploadSignatureAction,
  moveLabItemAction,
  restoreLabItemAction,
  saveLabItemAction,
  seedDefaultLabItemsAction,
  setLabItemActiveAction,
  softDeleteLabItemAction,
} from './actions';
import {
  LAB_ASPECT_RATIOS,
  LAB_SECTIONS,
  type LabItemRecord,
  type LabSectionKey,
} from '@/lib/lab-catalog';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clapperboard,
  Eye,
  EyeOff,
  FlaskConical,
  ImageIcon,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';

interface LabClientProps {
  initialItems: LabItemRecord[];
}

interface LabItemForm {
  id: string;
  title: string;
  section: LabSectionKey;
  mediaType: 'image' | 'video';
  posterUrl: string;
  mediaUrl: string;
  aspectRatio: string;
  rating: string;
  sortOrder: number;
  isActive: boolean;
}

const EMPTY_FORM: LabItemForm = {
  id: '',
  title: '',
  section: 'trending',
  mediaType: 'image',
  posterUrl: '',
  mediaUrl: '',
  aspectRatio: '9:16',
  rating: '',
  sortOrder: 0,
  isActive: true,
};

const sortItems = (items: LabItemRecord[]) =>
  [...items].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
  );

/** Firestore caps a single document at 1 MiB and base64 inflates bytes by
 * ~33%. Re-encode uploads in the browser so they comfortably fit. */
const MAX_IMAGE_EDGE = 1024;
const TARGET_IMAGE_BYTES = 600 * 1024;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
/** Cloudinary's free plan caps a single video at 100 MB. */
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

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
  if (file.size <= TARGET_IMAGE_BYTES && file.type !== 'image/gif') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const longestEdge = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longestEdge) return file;

    let blob: Blob | null = null;

    for (const edge of [MAX_IMAGE_EDGE, 768, 512]) {
      const scale = Math.min(1, edge / longestEdge);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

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

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'poster';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Firestore stores raw base64; detect the MIME for the preview <img>. */
const posterMime = (base64: string) => {
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
};

const isHttp = (value: string) => /^https?:\/\//i.test(value);

/** Cloudinary can deliver a JPEG frame from any uploaded video. */
const derivePosterUrl = (videoUrl: string) => {
  if (!videoUrl.includes('/video/upload/')) return '';
  return videoUrl
    .replace('/video/upload/', '/video/upload/so_0,w_720,q_auto/')
    .replace(/\.(mp4|webm|mov|m4v|ogv)$/i, '.jpg');
};

export default function LabClient({ initialItems }: LabClientProps) {
  const router = useRouter();

  const [items, setItems] = useState<LabItemRecord[]>(
    sortItems(initialItems || [])
  );
  const [search, setSearch] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<LabItemForm>(EMPTY_FORM);
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [posterPreview, setPosterPreview] = useState<string | null>(null);
  const [removePoster, setRemovePoster] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [status, setStatus] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (posterPreview?.startsWith('blob:')) URL.revokeObjectURL(posterPreview);
    };
  }, [posterPreview]);

  const activeItems = useMemo(
    () => items.filter((item) => !item.isDeleted && item.isActive),
    [items]
  );
  const hiddenItems = useMemo(
    () => items.filter((item) => !item.isDeleted && !item.isActive),
    [items]
  );
  const deletedItems = useMemo(
    () => items.filter((item) => item.isDeleted),
    [items]
  );

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items
      .filter((item) => (showDeleted ? true : !item.isDeleted))
      .filter(
        (item) =>
          !query ||
          item.title.toLowerCase().includes(query) ||
          item.section.toLowerCase().includes(query)
      );
  }, [items, search, showDeleted]);

  const openCreate = () => {
    const nextOrder =
      items.length > 0
        ? Math.max(...items.map((item) => item.sortOrder)) + 10
        : 10;
    setForm({ ...EMPTY_FORM, sortOrder: nextOrder });
    setPosterFile(null);
    setPosterPreview(null);
    setRemovePoster(false);
    setStatus(null);
    setModalOpen(true);
  };

  const openEdit = (item: LabItemRecord) => {
    setForm({
      id: item.id,
      title: item.title,
      section: item.section,
      mediaType: item.mediaType,
      posterUrl: isHttp(item.posterUrl) ? item.posterUrl : '',
      mediaUrl: item.mediaUrl,
      aspectRatio: item.aspectRatio,
      rating: item.rating == null ? '' : String(item.rating),
      sortOrder: item.sortOrder,
      isActive: item.isActive,
    });
    setPosterFile(null);
    setPosterPreview(
      item.posterData
        ? `data:${posterMime(item.posterData)};base64,${item.posterData}`
        : isHttp(item.posterUrl)
          ? item.posterUrl
          : null
    );
    setRemovePoster(false);
    setStatus(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setForm(EMPTY_FORM);
    setPosterFile(null);
    setPosterPreview(null);
    setRemovePoster(false);
  };

  const pickPoster = (file: File | null) => {
    if (posterPreview?.startsWith('blob:')) URL.revokeObjectURL(posterPreview);
    if (file) {
      setPosterFile(file);
      setPosterPreview(URL.createObjectURL(file));
      setRemovePoster(false);
    } else {
      setPosterFile(null);
      setPosterPreview(null);
    }
  };

  /** Uploads the video straight to Cloudinary with a server-signed token. */
  const uploadVideoToCloudinary = async (file: File) => {
    if (!file.type.startsWith('video/')) {
      setStatus({ text: 'Please choose a video file.', error: true });
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setStatus({
        text: `That video is ${formatBytes(file.size)}. Cloudinary's limit is ${formatBytes(MAX_VIDEO_BYTES)}.`,
        error: true,
      });
      return;
    }

    setVideoUploading(true);
    setVideoProgress(0);
    setStatus(null);

    const signature = await createVideoUploadSignatureAction();
    if (!signature.success) {
      setVideoUploading(false);
      setStatus({
        text: signature.error || 'Cloudinary is not configured.',
        error: true,
      });
      return;
    }

    const body = new FormData();
    body.append('file', file);
    body.append('api_key', signature.apiKey);
    body.append('timestamp', String(signature.timestamp));
    body.append('signature', signature.signature);
    body.append('folder', signature.folder);

    const result = await new Promise<{ secureUrl: string; error?: string }>(
      (resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', signature.uploadUrl);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            setVideoProgress(
              Math.round((event.loaded / event.total) * 100)
            );
          }
        };
        xhr.onload = () => {
          try {
            const json = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 200 && xhr.status < 300 && json.secure_url) {
              resolve({ secureUrl: String(json.secure_url) });
              return;
            }
            resolve({
              secureUrl: '',
              error:
                json?.error?.message || `Upload failed (${xhr.status}).`,
            });
          } catch {
            resolve({
              secureUrl: '',
              error: `Upload failed (${xhr.status}).`,
            });
          }
        };
        xhr.onerror = () =>
          resolve({
            secureUrl: '',
            error: 'Network error while uploading the video.',
          });
        xhr.send(body);
      }
    );

    setVideoUploading(false);

    if (!result.secureUrl) {
      setStatus({
        text: result.error || 'Cloudinary upload failed.',
        error: true,
      });
      return;
    }

    const derivedPoster = derivePosterUrl(result.secureUrl);
    setForm((prev) => ({
      ...prev,
      mediaType: 'video',
      mediaUrl: result.secureUrl,
      posterUrl: prev.posterUrl.trim() ? prev.posterUrl : derivedPoster,
    }));
    if (!posterFile) {
      setPosterPreview((prev) => prev ?? (derivedPoster || null));
    }
    setStatus({
      text: 'Video uploaded to Cloudinary. Save the item to publish it.',
    });
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.title.trim()) {
      setStatus({ text: 'Title is required.', error: true });
      return;
    }
    if (form.mediaType === 'video' && !form.mediaUrl.trim()) {
      setStatus({ text: 'A video URL is required for video items.', error: true });
      return;
    }

    const existing = form.id
      ? items.find((item) => item.id === form.id)
      : undefined;
    const hasPoster = Boolean(
      posterFile || form.posterUrl.trim() || (existing && !removePoster && (existing.posterData || existing.posterUrl))
    );
    if (!hasPoster) {
      setStatus({ text: 'A poster image (upload or URL) is required.', error: true });
      return;
    }

    setSaving(true);
    setStatus(null);

    let uploadFile: File | null = null;
    if (posterFile) {
      if (posterFile.size > MAX_SOURCE_BYTES) {
        setSaving(false);
        setStatus({
          text: `That image is ${formatBytes(posterFile.size)}. Please choose one under ${formatBytes(MAX_SOURCE_BYTES)}.`,
          error: true,
        });
        return;
      }
      uploadFile = await compressImage(posterFile);
    }

    const payload = new FormData();
    payload.set('id', form.id);
    payload.set('title', form.title);
    payload.set('section', form.section);
    payload.set('mediaType', form.mediaType);
    payload.set('posterUrl', form.posterUrl);
    payload.set('mediaUrl', form.mediaUrl);
    payload.set('aspectRatio', form.aspectRatio);
    payload.set('rating', form.rating);
    payload.set('sortOrder', String(form.sortOrder));
    payload.set('isActive', String(form.isActive));
    if (uploadFile) payload.set('poster', uploadFile);
    if (removePoster) payload.set('removePoster', 'true');

    const res = await saveLabItemAction(payload);
    setSaving(false);

    if (!res.success) {
      setStatus({ text: res.error || 'Could not save the item.', error: true });
      return;
    }

    const saved: LabItemRecord = {
      id: res.id,
      title: form.title.trim(),
      section: form.section,
      mediaType: form.mediaType,
      posterUrl: res.posterUrl || '',
      posterData: res.posterData || '',
      mediaUrl: form.mediaType === 'video' ? form.mediaUrl.trim() : '',
      aspectRatio: form.aspectRatio || '9:16',
      rating: form.rating.trim() ? Number(form.rating) || null : null,
      sortOrder: Number(form.sortOrder) || 0,
      isActive: form.isActive,
      isDeleted: false,
    };

    setItems((prev) => {
      const next = form.id
        ? prev.map((item) => (item.id === saved.id ? saved : item))
        : [...prev, saved];
      return sortItems(next);
    });

    setStatus({ text: form.id ? 'Item updated.' : 'Item added.' });
    setModalOpen(false);
    setForm(EMPTY_FORM);
    setPosterFile(null);
    setPosterPreview(null);
    setRemovePoster(false);
    router.refresh();
  };

  const handleSoftDelete = async (item: LabItemRecord) => {
    if (
      !confirm(
        `Remove "${item.title}" from the Lab? It is soft-deleted and can be restored later.`
      )
    ) {
      return;
    }
    setBusyId(item.id);
    setStatus(null);
    const res = await softDeleteLabItemAction(item.id);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not remove the item.', error: true });
      return;
    }
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id ? { ...entry, isDeleted: true } : entry
      )
    );
    setStatus({ text: `"${item.title}" removed.` });
    router.refresh();
  };

  const handleRestore = async (item: LabItemRecord) => {
    setBusyId(item.id);
    setStatus(null);
    const res = await restoreLabItemAction(item.id);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not restore the item.', error: true });
      return;
    }
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id ? { ...entry, isDeleted: false } : entry
      )
    );
    setStatus({ text: `"${item.title}" restored.` });
    router.refresh();
  };

  const handleToggleActive = async (item: LabItemRecord) => {
    const nextActive = !item.isActive;
    setBusyId(item.id);
    setStatus(null);
    const res = await setLabItemActiveAction(item.id, nextActive);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not update the item.', error: true });
      return;
    }
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id ? { ...entry, isActive: nextActive } : entry
      )
    );
    setStatus({
      text: `"${item.title}" ${nextActive ? 'shown in' : 'hidden from'} the Lab.`,
    });
    router.refresh();
  };

  const handleMove = async (item: LabItemRecord, direction: 'up' | 'down') => {
    setBusyId(item.id);
    setStatus(null);
    const res = await moveLabItemAction(item.id, direction);
    setBusyId(null);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not reorder items.', error: true });
      return;
    }

    setItems((prev) => {
      const siblings = sortItems(
        prev.filter(
          (entry) => !entry.isDeleted && entry.section === item.section
        )
      );
      const index = siblings.findIndex((entry) => entry.id === item.id);
      const swapIndex = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || swapIndex < 0 || swapIndex >= siblings.length) {
        return prev;
      }

      [siblings[index], siblings[swapIndex]] = [
        siblings[swapIndex],
        siblings[index],
      ];
      const reordered = new Map(
        siblings.map((entry, position) => [entry.id, (position + 1) * 10])
      );

      return sortItems(
        prev.map((entry) =>
          reordered.has(entry.id)
            ? { ...entry, sortOrder: reordered.get(entry.id) as number }
            : entry
        )
      );
    });

    router.refresh();
  };

  const handleSeed = async () => {
    setSeeding(true);
    setStatus(null);
    const res = await seedDefaultLabItemsAction();
    setSeeding(false);
    if (!res.success) {
      setStatus({ text: res.error || 'Could not seed the Lab.', error: true });
      return;
    }
    setStatus({
      text:
        res.created > 0
          ? `${res.created} default item(s) written to Firestore.`
          : 'All default items already exist.',
    });
    router.refresh();
  };

  const renderPoster = (item: LabItemRecord) => {
    if (item.posterData) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`data:${posterMime(item.posterData)};base64,${item.posterData}`}
          alt={item.title}
          className="h-24 w-full object-cover"
        />
      );
    }
    if (isHttp(item.posterUrl)) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.posterUrl}
          alt={item.title}
          className="h-24 w-full object-cover"
        />
      );
    }
    return (
      <div className="h-24 w-full flex flex-col items-center justify-center gap-1 bg-slate-900 text-slate-400 px-3 text-center">
        <ImageIcon className="w-5 h-5" />
        <span className="text-[10px] leading-tight">
          {item.posterUrl ? (
            <>
              Bundled asset
              <br />
              <span className="font-mono text-[9px] text-slate-500">
                {item.posterUrl}
              </span>
            </>
          ) : (
            'No poster'
          )}
        </span>
      </div>
    );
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

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/20 p-4">
          <div className="text-[11px] font-medium text-emerald-300 uppercase tracking-wide">
            Visible
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {activeItems.length}
          </div>
        </div>
        <div className="rounded-2xl bg-amber-500/5 border border-amber-500/20 p-4">
          <div className="text-[11px] font-medium text-amber-300 uppercase tracking-wide">
            Hidden
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {hiddenItems.length}
          </div>
        </div>
        <div className="rounded-2xl bg-rose-500/5 border border-rose-500/20 p-4">
          <div className="text-[11px] font-medium text-rose-300 uppercase tracking-wide">
            Deleted
          </div>
          <div className="text-2xl font-bold text-white mt-1">
            {deletedItems.length}
          </div>
        </div>
        <div className="rounded-2xl bg-slate-800/40 border border-slate-700/50 p-4">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
            Total
          </div>
          <div className="text-2xl font-bold text-white mt-1">{items.length}</div>
        </div>
      </div>

      <section className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-fuchsia-500/10 flex items-center justify-center text-fuchsia-400">
            <FlaskConical className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Lab Feed</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Three rows in the app: Trending Now, People Recommend and
              Editor&apos;s Pick. Reorder inside each row with the arrows.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search items by title or section..."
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
            Add Item
          </button>
        </div>

        <div className="mt-6 space-y-7">
          {LAB_SECTIONS.map((section) => {
            const sectionItems = sortItems(
              visibleItems.filter((item) => item.section === section.key)
            );
            if (sectionItems.length === 0) return null;

            return (
              <div key={section.key}>
                <div className="flex items-center gap-2 mb-2.5">
                  <h3 className="text-sm font-semibold text-white">
                    {section.label}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    {sectionItems.length} item(s)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {sectionItems.map((item) => {
                    const isBusy = busyId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border overflow-hidden flex flex-col ${
                          item.isDeleted
                            ? 'border-rose-500/25 bg-rose-500/5 opacity-80'
                            : item.isActive
                              ? 'border-slate-700/60 bg-slate-800/40'
                              : 'border-amber-500/25 bg-amber-500/5'
                        }`}
                      >
                        <div className="relative">
                          {renderPoster(item)}
                          {item.mediaType === 'video' && (
                            <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/60 text-white border border-white/15">
                              <Clapperboard className="w-3 h-3" />
                              Video
                            </span>
                          )}
                          {item.isDeleted && (
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-500/30">
                              Deleted
                            </span>
                          )}
                          {!item.isDeleted && !item.isActive && (
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-500/30">
                              Hidden
                            </span>
                          )}
                        </div>

                        <div className="p-3 flex-1 flex flex-col gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {item.mediaType} · {item.aspectRatio}
                              {item.rating != null
                                ? ` · ★ ${item.rating.toFixed(1)}`
                                : ''}
                            </div>
                            {item.mediaType === 'video' && item.mediaUrl ? (
                              <div className="text-[10px] text-slate-500 truncate mt-0.5">
                                {item.mediaUrl}
                              </div>
                            ) : null}
                          </div>

                          <div className="mt-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-700/50 text-slate-200 hover:bg-slate-700 transition-all"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>

                            {!item.isDeleted && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleMove(item, 'up')}
                                  disabled={isBusy}
                                  className="p-1.5 rounded-lg bg-slate-700/40 text-slate-300 hover:text-white hover:bg-slate-700 transition-all disabled:opacity-40"
                                  title="Move up"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMove(item, 'down')}
                                  disabled={isBusy}
                                  className="p-1.5 rounded-lg bg-slate-700/40 text-slate-300 hover:text-white hover:bg-slate-700 transition-all disabled:opacity-40"
                                  title="Move down"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(item)}
                                  disabled={isBusy}
                                  className={`p-1.5 rounded-lg transition-all disabled:opacity-40 ${
                                    item.isActive
                                      ? 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                      : 'bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                                  }`}
                                  title={
                                    item.isActive ? 'Hide from app' : 'Show in app'
                                  }
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : item.isActive ? (
                                    <Eye className="w-3.5 h-3.5" />
                                  ) : (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSoftDelete(item)}
                                  disabled={isBusy}
                                  className="ml-auto p-1.5 rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 transition-all disabled:opacity-40"
                                  title="Soft delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}

                            {item.isDeleted && (
                              <button
                                type="button"
                                onClick={() => handleRestore(item)}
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
              </div>
            );
          })}

          {visibleItems.length === 0 && (
            <div className="py-12 text-center text-sm text-slate-400">
              {items.length === 0
                ? 'No Lab items yet. Click "Seed Defaults" to add the bundled sample feed.'
                : 'No items match your search.'}
            </div>
          )}
        </div>
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700/70 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <FlaskConical className="w-5 h-5 text-indigo-400" />
                <h2 className="text-base font-semibold text-white">
                  {form.id ? 'Edit Lab Item' : 'Add Lab Item'}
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
                  Poster image
                </label>
                <div className="flex items-center gap-3">
                  <div className="relative h-24 w-40 rounded-xl overflow-hidden border border-slate-700 bg-slate-800 shrink-0">
                    {posterPreview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={posterPreview}
                        alt="Poster preview"
                        className="h-24 w-40 object-cover"
                      />
                    ) : (
                      <div className="h-24 w-40 flex flex-col items-center justify-center text-slate-500 gap-1">
                        <ImagePlus className="w-5 h-5" />
                        <span className="text-[10px]">No poster</span>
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
                        pickPoster(event.target.files?.[0] || null)
                      }
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/60 text-xs font-semibold text-slate-200 hover:border-indigo-500/50 transition-all"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {posterFile ? 'Change image' : 'Upload image'}
                    </button>
                    {form.id && (
                      <button
                        type="button"
                        onClick={() => {
                          pickPoster(null);
                          setRemovePoster(true);
                        }}
                        className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 text-left"
                      >
                        Remove poster
                      </button>
                    )}
                    <span className="text-[10px] text-slate-500">
                      Auto-compressed to fit Firestore
                      {posterFile
                        ? ` · ${formatBytes(posterFile.size)} selected`
                        : ''}
                    </span>
                  </div>
                </div>

                <input
                  type="text"
                  value={form.posterUrl}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      posterUrl: event.target.value,
                    }))
                  }
                  placeholder="…or paste a poster URL (https://…)"
                  className="mt-2 w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Title
                </label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, title: event.target.value }))
                  }
                  placeholder="e.g. Ocean Run"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Section
                  </label>
                  <select
                    value={form.section}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        section: event.target.value as LabSectionKey,
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  >
                    {LAB_SECTIONS.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Media type
                  </label>
                  <select
                    value={form.mediaType}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        mediaType:
                          event.target.value === 'video' ? 'video' : 'image',
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  >
                    <option value="image">Image</option>
                    <option value="video">Video</option>
                  </select>
                </div>
              </div>

              {form.mediaType === 'video' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Video URL
                  </label>
                  <input
                    type="text"
                    value={form.mediaUrl}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        mediaUrl: event.target.value,
                      }))
                    }
                    placeholder="https://res.cloudinary.com/…/video/upload/…mp4"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                    required
                  />

                  <div className="mt-2.5 rounded-xl border border-dashed border-slate-700/70 bg-slate-800/30 p-3">
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/x-m4v"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void uploadVideoToCloudinary(file);
                        event.target.value = '';
                      }}
                    />
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="text-xs font-semibold text-slate-200">
                          Upload a video file
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          MP4 / WebM / MOV · up to{' '}
                          {formatBytes(MAX_VIDEO_BYTES)} · uploaded directly to
                          Cloudinary
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => videoInputRef.current?.click()}
                        disabled={videoUploading}
                        className="shrink-0 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-700/60 border border-slate-600/60 text-xs font-semibold text-slate-100 hover:border-indigo-500/60 hover:bg-slate-700 transition-all disabled:opacity-50"
                      >
                        {videoUploading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Clapperboard className="w-3.5 h-3.5" />
                        )}
                        {videoUploading ? 'Uploading…' : 'Choose video'}
                      </button>
                    </div>

                    {videoUploading && (
                      <div className="mt-2.5">
                        <div className="h-1.5 w-full rounded-full bg-slate-700/70 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-indigo-500 transition-all"
                            style={{ width: `${videoProgress}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[10px] text-slate-400">
                          {videoProgress}% uploaded
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Uploads go to Cloudinary using a server-signed token; the
                    API secret never reaches the browser. A poster frame is
                    filled in automatically if the poster field is empty.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Aspect ratio
                  </label>
                  <select
                    value={form.aspectRatio}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        aspectRatio: event.target.value,
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  >
                    {LAB_ASPECT_RATIOS.map((ratio) => (
                      <option key={ratio} value={ratio}>
                        {ratio}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Rating (optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={form.rating}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        rating: event.target.value,
                      }))
                    }
                    placeholder="e.g. 8.7"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800/70 border border-slate-700/60 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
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

                <label className="flex items-end gap-2 pb-2.5 text-xs font-medium text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        isActive: event.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-indigo-500"
                  />
                  Show in app
                </label>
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
                  disabled={saving || videoUploading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold shadow-lg shadow-indigo-600/25 transition-all disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {form.id ? 'Save changes' : 'Add item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
