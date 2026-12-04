import { Directory, File, Paths } from 'expo-file-system';
import { getCategory } from '../core/categories';
import { playlistColor } from '../core/playlists';
import { createStore } from '../core/store';
import { diag } from '../diag/log';

/**
 * The lock screen's and notification's picture for a song: the badge of what it plays from —
 * the list or category she started — drawn as an image (owner, 0.21.0). The lock screen takes
 * only an image file, so each badge is drawn once by ui/ArtworkPainter (an emoji on its colour)
 * and kept in the app's documents; later it is ready at once, in the background too.
 */
export interface Art {
  emoji: string;
  color: string;
}

/** A category's badge: its emoji on its colour. */
export function categoryArt(id: string): Art {
  const cat = getCategory(id);
  return { emoji: cat.icon, color: cat.color };
}

/** One of her lists: a note on the list's colour (as its tile). */
export const playlistArt = (id: string): Art => ({ emoji: '🎵', color: playlistColor(id) });

const DIR = 'artwork';

/** The file a badge is kept in: one per emoji and colour. */
function fileFor(art: Art): File {
  const name = [...art.emoji].map((ch) => ch.codePointAt(0)!.toString(16)).join('-') + '_' + art.color.replace(/[^0-9a-z]/gi, '');
  return new File(Paths.document, DIR, `${name}.png`);
}

/** Badges waiting to be drawn, oldest first; the painter takes the first. */
export const artQueue = createStore<{ waiting: Art[] }>({ waiting: [] });
const ready = new Set<() => void>();
/** Badges that couldn't be drawn this run: the app's icon stays for them, no retry loop. */
const failed = new Set<string>();

/**
 * The badge's picture as a file:// URL, or null while it is being drawn — `onArtReady` says
 * when to ask again.
 */
export function artworkUrl(art: Art): string | null {
  const file = fileFor(art);
  if (file.exists) return file.uri;
  if (failed.has(file.name)) return null;
  const { waiting } = artQueue.get();
  if (!waiting.some((a) => a.emoji === art.emoji && a.color === art.color)) artQueue.set({ waiting: [...waiting, art] });
  return null;
}

/** Called once a badge has been drawn. */
export function onArtReady(listener: () => void): () => void {
  ready.add(listener);
  return () => {
    ready.delete(listener);
  };
}

/** The painter drew `art` into the temporary image `uri`: keep it and say so. */
export function artDrawn(art: Art, uri: string) {
  try {
    const dir = new Directory(Paths.document, DIR);
    if (!dir.exists) dir.create({ intermediates: true });
    const file = fileFor(art);
    if (file.exists) file.delete();
    new File(uri).move(file);
  } catch (e) {
    // Not asked for again this run: each ask would draw it anew, and fail again.
    diag('artwork not kept', e);
    failed.add(fileFor(art).name);
  }
  artQueue.set({ waiting: artQueue.get().waiting.filter((a) => a !== art) });
  ready.forEach((l) => l());
}

/** Drawing failed: the app's icon stays. */
export function artFailed(art: Art, e: unknown) {
  diag('artwork failed', art.emoji, e);
  failed.add(fileFor(art).name);
  artQueue.set({ waiting: artQueue.get().waiting.filter((a) => a !== art) });
}
