/**
 * Style catalogue shared by the admin panel.
 *
 * Styles are stored in the Firestore `styles` collection (one document per
 * style). The Flutter app reads the collection directly and appends each
 * style's `promptSuffix` to the user's prompt.
 *
 * `DEFAULT_STYLES` mirrors the styles that used to be hardcoded in the app, so
 * seeding the collection reproduces the current behaviour exactly. Their
 * `imageUrl` points at the images bundled with the app; admins can upload a
 * replacement image at any time, after which `imageUrl` becomes a Firebase
 * Storage download URL.
 */

export interface StyleRecord {
  id: string;
  name: string;
  promptSuffix: string;
  imageUrl: string;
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
    accentColor: '#EC4899',
    sortOrder: 10,
  },
  {
    id: 'graffiti',
    name: 'Graffiti',
    promptSuffix: 'graffiti style',
    imageUrl: 'assets/images/grafitti.png',
    accentColor: '#8B5CF6',
    sortOrder: 20,
  },
  {
    id: '3d',
    name: '3D',
    promptSuffix: '3D style',
    imageUrl: 'assets/images/3d.png',
    accentColor: '#EF4444',
    sortOrder: 30,
  },
  {
    id: 'dreamy',
    name: 'Dreamy',
    promptSuffix: 'dreamy style',
    imageUrl: 'assets/images/dreamy.png',
    accentColor: '#14B8A6',
    sortOrder: 40,
  },
  {
    id: 'illustration',
    name: 'Illustration',
    promptSuffix: 'illustration style',
    imageUrl: 'assets/images/illustration.png',
    accentColor: '#FFA726',
    sortOrder: 50,
  },
  {
    id: 'cinematic',
    name: 'Cinematic',
    promptSuffix: 'cinematic style',
    imageUrl: 'assets/images/cinematic.png',
    accentColor: '#8B5CF6',
    sortOrder: 60,
  },
  {
    id: 'anime',
    name: 'Anime',
    promptSuffix: 'anime style',
    imageUrl: 'assets/images/anime.png',
    accentColor: '#EF4444',
    sortOrder: 70,
  },
  {
    id: 'hyperreal',
    name: 'Hyperreal',
    promptSuffix: 'hyperreal style',
    imageUrl: 'assets/images/hyperreal.png',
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
