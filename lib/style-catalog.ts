/**
 * Style catalogue shared by the admin panel.
 *
 * Styles are stored in the Firestore `styles` collection (one document per
 * style). The Flutter app reads the collection directly and appends each
 * style's `promptSuffix` to the user's prompt.
 *
 * `DEFAULT_STYLES` mirrors the styles that used to be hardcoded in the app, so
 * seeding the collection reproduces the current behaviour exactly. Their
 * `imageUrl` points at the images bundled with the app. Admin-uploaded images
 * are stored as base64 in the document's `imageData` field — no Firebase
 * Storage bucket or billing account is needed.
 */

export interface StyleRecord {
  id: string;
  name: string;
  promptSuffix: string;
  imageUrl: string;
  /** Base64-encoded image bytes, empty when using a URL or bundled asset. */
  imageData: string;
  accentColor: string;
  sortOrder: number;
  isDeleted: boolean;
}

export type SeedStyle = Omit<StyleRecord, 'isDeleted'>;

export const DEFAULT_STYLES: SeedStyle[] = [
  {
    id: 'portrait',
    name: 'Portrait',
    promptSuffix: 'portrait style',
    imageUrl: 'assets/images/portrait.png',
    imageData: '',
    accentColor: '#EC4899',
    sortOrder: 10,
  },
  {
    id: 'graffiti',
    name: 'Graffiti',
    promptSuffix: 'graffiti style',
    imageUrl: 'assets/images/grafitti.png',
    imageData: '',
    accentColor: '#8B5CF6',
    sortOrder: 20,
  },
  {
    id: '3d',
    name: '3D',
    promptSuffix: '3D style',
    imageUrl: 'assets/images/3d.png',
    imageData: '',
    accentColor: '#EF4444',
    sortOrder: 30,
  },
  {
    id: 'dreamy',
    name: 'Dreamy',
    promptSuffix: 'dreamy style',
    imageUrl: 'assets/images/dreamy.png',
    imageData: '',
    accentColor: '#14B8A6',
    sortOrder: 40,
  },
  {
    id: 'illustration',
    name: 'Illustration',
    promptSuffix: 'illustration style',
    imageUrl: 'assets/images/illustration.png',
    imageData: '',
    accentColor: '#FFA726',
    sortOrder: 50,
  },
  {
    id: 'cinematic',
    name: 'Cinematic',
    promptSuffix: 'cinematic style',
    imageUrl: 'assets/images/cinematic.png',
    imageData: '',
    accentColor: '#8B5CF6',
    sortOrder: 60,
  },
  {
    id: 'anime',
    name: 'Anime',
    promptSuffix: 'anime style',
    imageUrl: 'assets/images/anime.png',
    imageData: '',
    accentColor: '#EF4444',
    sortOrder: 70,
  },
  {
    id: 'hyperreal',
    name: 'Hyperreal',
    promptSuffix: 'hyperreal style',
    imageUrl: 'assets/images/hyperreal.png',
    imageData: '',
    accentColor: '#14B8A6',
    sortOrder: 80,
  },
];

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Converts a raw Firestore document into the shape the UI expects. */
export function normalizeStyle(
  id: string,
  data: Record<string, unknown>
): StyleRecord {
  const name = str(data.name).trim() || id;
  return {
    id,
    name,
    promptSuffix:
      str(data.promptSuffix).trim() || `${name.toLowerCase()} style`,
    imageUrl: str(data.imageUrl),
    imageData: str(data.imageData),
    accentColor: str(data.accentColor, '#5B8DEF'),
    sortOrder: num(data.sortOrder),
    isDeleted: data.isDeleted === true,
  };
}

export function sortStyles(styles: StyleRecord[]): StyleRecord[] {
  return [...styles].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
  );
}
