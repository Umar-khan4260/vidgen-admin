/**
 * Lab feed catalogue shared by the admin panel.
 *
 * Items are stored in the Firestore `labItems` collection (one document per
 * item). The Flutter app reads the collection directly and renders three rows
 * (Trending / Recommended / Editor's pick).
 *
 * Media rules:
 *  - Posters are either base64 JPEG bytes in `posterData` (uploads from this
 *    panel, no Firebase Storage required) or a URL in `posterUrl`
 *    (`https://…` for remote/CDN media, `assets/…` for app-bundled seed media).
 *  - Videos are NEVER stored in Firestore (documents are capped at 1 MiB).
 *    `mediaUrl` must point at an HTTPS URL (CDN / Hostinger / KIE result URL)
 *    or an app-bundled `assets/…` path.
 */

export type LabSectionKey = 'trending' | 'recommended' | 'editorsPick';

export interface LabItemRecord {
  id: string;
  title: string;
  section: LabSectionKey;
  mediaType: 'image' | 'video';
  posterUrl: string;
  /** Base64-encoded JPEG bytes, empty when using a URL or bundled asset. */
  posterData: string;
  mediaUrl: string;
  aspectRatio: string;
  rating: number | null;
  sortOrder: number;
  isActive: boolean;
  isDeleted: boolean;
}

export type SeedLabItem = Omit<LabItemRecord, 'isDeleted'>;

export const LAB_SECTIONS: { key: LabSectionKey; label: string }[] = [
  { key: 'trending', label: 'Trending Now' },
  { key: 'recommended', label: 'People Recommend' },
  { key: 'editorsPick', label: "Editor's Pick For You" },
];

export const LAB_ASPECT_RATIOS = ['9:16', '16:9', '1:1', '3:4', '4:3'];

/** Mirrors `kDefaultLabItems` in the Flutter app. */
export const DEFAULT_LAB_ITEMS: SeedLabItem[] = [
  {
    id: 'seed-ocean',
    title: 'Ocean Run',
    section: 'trending',
    mediaType: 'image',
    posterUrl: 'assets/lab/ocean-run.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '16:9',
    rating: 8.7,
    sortOrder: 10,
    isActive: true,
  },
  {
    id: 'seed-castle-clip',
    title: 'Floating Kingdom',
    section: 'trending',
    mediaType: 'video',
    posterUrl: 'assets/lab/clip-1-poster.jpg',
    posterData: '',
    mediaUrl: 'assets/lab/clip-1.mp4',
    aspectRatio: '16:9',
    rating: 9.1,
    sortOrder: 20,
    isActive: true,
  },
  {
    id: 'seed-storm-castle',
    title: 'Storm Citadel',
    section: 'trending',
    mediaType: 'image',
    posterUrl: 'assets/lab/storm-castle.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '16:9',
    rating: 8.9,
    sortOrder: 30,
    isActive: true,
  },
  {
    id: 'seed-window-cat',
    title: 'Window Cat',
    section: 'recommended',
    mediaType: 'image',
    posterUrl: 'assets/lab/window-cat.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '16:9',
    rating: 8.5,
    sortOrder: 40,
    isActive: true,
  },
  {
    id: 'seed-coffee-clip',
    title: 'Rainy Morning',
    section: 'recommended',
    mediaType: 'video',
    posterUrl: 'assets/lab/clip-2-poster.jpg',
    posterData: '',
    mediaUrl: 'assets/lab/clip-2.mp4',
    aspectRatio: '9:16',
    rating: 8.8,
    sortOrder: 50,
    isActive: true,
  },
  {
    id: 'seed-rainy-coffee',
    title: 'Window Seat',
    section: 'recommended',
    mediaType: 'image',
    posterUrl: 'assets/lab/rainy-coffee.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '9:16',
    rating: 8.4,
    sortOrder: 60,
    isActive: true,
  },
  {
    id: 'seed-cloud-dashboard',
    title: 'Cloud Dashboard',
    section: 'editorsPick',
    mediaType: 'image',
    posterUrl: 'assets/lab/cloud-dashboard.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '1:1',
    rating: 8.6,
    sortOrder: 70,
    isActive: true,
  },
  {
    id: 'seed-moody-coffee',
    title: 'Moody Brew',
    section: 'editorsPick',
    mediaType: 'image',
    posterUrl: 'assets/lab/moody-coffee.jpg',
    posterData: '',
    mediaUrl: '',
    aspectRatio: '9:16',
    rating: 8.9,
    sortOrder: 80,
    isActive: true,
  },
];

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const section = (value: unknown): LabSectionKey =>
  LAB_SECTIONS.some((entry) => entry.key === value)
    ? (value as LabSectionKey)
    : 'trending';

/** Converts a raw Firestore document into the shape the UI expects. */
export function normalizeLabItem(
  id: string,
  data: Record<string, unknown>
): LabItemRecord {
  const rawRating = data.rating;
  const rating =
    typeof rawRating === 'number' && Number.isFinite(rawRating) && rawRating > 0
      ? rawRating
      : null;

  return {
    id,
    title: str(data.title).trim() || id,
    section: section(data.section),
    mediaType: str(data.mediaType) === 'video' ? 'video' : 'image',
    posterUrl: str(data.posterUrl),
    posterData: str(data.posterData),
    mediaUrl: str(data.mediaUrl),
    aspectRatio: str(data.aspectRatio, '9:16'),
    rating,
    sortOrder: num(data.sortOrder),
    isActive: data.isActive !== false,
    isDeleted: data.isDeleted === true,
  };
}

export function sortLabItems(items: LabItemRecord[]): LabItemRecord[] {
  return [...items].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)
  );
}
