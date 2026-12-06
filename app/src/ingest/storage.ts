import { Directory, File, Paths } from 'expo-file-system';

const SONGS = 'songs';

/** Songs live in the app's document directory, which the OS never clears. */
export function songsDir(): Directory {
  const dir = new Directory(Paths.document, SONGS);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/**
 * On iOS the absolute path of the app container changes between app updates,
 * so the database stores paths relative to the document directory.
 */
export function toStoredPath(file: File): string {
  return `${SONGS}/${file.name}`;
}

export function resolveStored(stored: string): File {
  return stored.startsWith('file://') ? new File(stored) : new File(Paths.document, stored);
}

/**
 * Files in songs/ no song points to, over an hour old (an import may be writing a newer one):
 * left by a cut or a conversion while the player had the old file loaded (0.22.0).
 */
export function removeOrphanFiles(songs: { originalUri: string | null; playableUri: string | null; fullUri: string | null }[]): number {
  const used = new Set(songs.flatMap((s) => [s.originalUri, s.playableUri, s.fullUri]).filter((u): u is string => !!u).map((u) => resolveStored(u).uri));
  const hourAgo = Date.now() - 3600_000;
  let removed = 0;
  for (const f of songsDir().list()) {
    if (f instanceof File && !used.has(f.uri) && (f.modificationTime ?? Date.now()) < hourAgo) {
      deleteStored(f.uri);
      removed += 1;
    }
  }
  return removed;
}

/** Remove a song's audio files from the device. */
export function deleteStored(...stored: (string | null)[]) {
  for (const s of stored) {
    if (!s) continue;
    try {
      const f = resolveStored(s);
      if (f.exists) f.delete();
    } catch {
      /* already gone */
    }
  }
}
