import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { ShareIntent } from 'expo-share-intent';
import { extensionOf, fallbackTitle, isMediaFile, isNativelyPlayable, isShareCopy, isShareLeftover, youtubeIdFrom, youtubeLinksIn } from '../core/ingestRules';
import { createStore } from '../core/store';
import type { Song } from '../core/types';
import { findBySha, findByYoutube, insertSong } from '../db/repo';
import { processQueue } from './processor';
import { addToBatch } from './batch';
import { diag } from '../diag/log';
import { isNoSpace, type ImportSummary } from '../core/importSummary';
import { songsDir, toStoredPath } from './storage';


function toFileUri(path: string): string {
  return path.startsWith('/') ? `file://${path}` : path;
}

function newSong(partial: Partial<Song> & Pick<Song, 'id' | 'kind' | 'title'>): Song {
  const now = Date.now();
  return {
    titleSource: 'file', lyrics: null, summary: null, keywords: [], originalUri: null,
    playableUri: null, youtubeId: null, sourceName: null, contextText: null, sha256: null,
    durationSec: null, audioState: 'raw', status: 'pending', error: null, pinnedAt: null, cut: null, fullUri: null,
    createdAt: now, updatedAt: now,
    ...partial,
  };
}

/** Copy one audio or video file into the app's own storage and add it to the library. */
async function importMediaFile(
  source: File,
  fileName: string,
  context: string | null,
  summary: ImportSummary,
  move = false,
): Promise<void> {
  const id = Crypto.randomUUID();
  const ext = extensionOf(fileName) || extensionOf(source.uri) || 'audio';
  const dest = new File(songsDir(), `${id}-original.${ext}`);
  try {
    if (move) await source.move(dest);
    else await source.copy(dest);
    diag('import', fileName, `${Math.round((dest.size ?? 0) / 1024)} KB`, `from ${source.uri.slice(0, 60)}`);
    const sha256 = await dest.digest('SHA-256');
    const existing = await findBySha(sha256);
    if (existing) {
      dest.delete();
      summary.duplicates.push({ title: existing.title });
      return;
    }
    await insertSong(newAudioSong(id, dest, fileName, context, sha256));
    summary.added.push(id);
  } catch (e) {
    // Don't leave an orphan copy behind (a failed insert, a full disk…).
    if (dest.exists) dest.delete();
    throw e;
  }
}

function newAudioSong(id: string, dest: File, fileName: string, context: string | null, sha256: string): Song {
  const createdAt = Date.now();
  return newSong({
    id,
    kind: 'audio',
    title: fallbackTitle(fileName, createdAt),
    originalUri: toStoredPath(dest),
    playableUri: isNativelyPlayable(fileName, Platform.OS) ? toStoredPath(dest) : null,
    sourceName: fileName,
    contextText: context,
    sha256,
    createdAt,
  });
}

async function importYoutube(url: string, context: string | null, title: string | null, summary: ImportSummary) {
  const youtubeId = youtubeIdFrom(url);
  if (!youtubeId) return;
  const existing = await findByYoutube(youtubeId);
  if (existing) {
    summary.duplicates.push({ title: existing.title });
    return;
  }
  const id = Crypto.randomUUID();
  await insertSong(
    newSong({
      id,
      kind: 'youtube',
      audioState: 'done', // no audio step: played in YouTube's own player
      title: title?.trim() || 'שיר מיוטיוב',
      youtubeId,
      sourceName: url,
      contextText: context,
    }),
  );
  summary.added.push(id);
}

/** What is being saved right now, for the activity dock (src/ui/ActivityDock). */
interface ImportState {
  saving: boolean;
  /** Files of the current share or pick: saved so far, and in total. */
  done: number;
  total: number;
  /** Shares waiting behind the current one. */
  queued: number;
}

/** Read with `useStore(importStore)`; only this module writes it. */
export const importStore = createStore<ImportState>({ saving: false, done: 0, total: 0, queued: 0 });
const setImportState = importStore.set;

/** One file failing (unreadable, full disk) never stops the others. */
async function importFiles(
  files: { file: File; name: string; mime: string | null | undefined; move?: boolean }[],
  context: string | null,
  summary: ImportSummary,
) {
  setImportState({ saving: true, done: 0, total: files.length });
  for (const [i, f] of files.entries()) {
    setImportState({ done: i });
    if (!isMediaFile(f.name, f.mime)) {
      summary.unsupported.push(f.name);
      // A copy made for us is not kept (and never stops the others).
      if (f.move) {
        try {
          f.file.delete();
        } catch (e) {
          diag('share copy not removed', f.name, e);
        }
      }
      continue;
    }
    try {
      await importMediaFile(f.file, f.name, context, summary, f.move);
    } catch (e) {
      diag('import failed', f.name, e);
      summary.failed.push({ name: f.name, noSpace: isNoSpace(String((e as Error)?.message ?? e)) });
    }
  }
  setImportState({ done: files.length });
}

/**
 * Shares are queued: she can share again (and again) while earlier ones are still being saved;
 * each waits its turn, none is lost. Saving is quick (copy + hash); conversion and naming run
 * afterwards in the processor's lanes.
 */
let shareQueue: Promise<unknown> = Promise.resolve();
let waiting = 0;

export function enqueueShare(intent: ShareIntent): Promise<ImportSummary> {
  return enqueue(() => importShareIntent(intent));
}

function enqueue(job: () => Promise<ImportSummary>): Promise<ImportSummary> {
  waiting += 1;
  setImportState({ saving: true, queued: waiting - 1 });
  const done = shareQueue.then(job).finally(() => {
    waiting -= 1;
    setImportState(waiting ? { queued: waiting - 1 } : { saving: false, queued: 0, done: 0, total: 0 });
  });
  shareQueue = done.catch(() => undefined);
  return done;
}

/** Handles everything that arrives through the system share sheet. */
async function importShareIntent(intent: ShareIntent): Promise<ImportSummary> {
  const summary: ImportSummary = { added: [], duplicates: [], unsupported: [], failed: [] };
  const text = intent.text?.trim() || null;

  diag('share received', `type ${intent.type}`, `${intent.files?.length ?? 0} files`,
    (intent.files ?? []).map((f) => `${f.fileName} (${f.mimeType}) ${f.path.slice(0, 50)}`).join(', ') || intent.webUrl || '');
  await importFiles(
    (intent.files ?? []).map((f) => {
      const uri = toFileUri(f.path);
      return { file: new File(uri), name: f.fileName, mime: f.mimeType, move: isShareCopy(uri, Paths.cache.uri) };
    }),
    text,
    summary,
  );

  // Every YouTube link in it: several links shared together arrive as one text.
  const links = youtubeLinksIn(text, intent.webUrl);
  for (const { url, context } of links) {
    await importYoutube(url, context, links.length === 1 ? intent.meta?.title ?? null : null, summary);
  }
  if (!links.length && !intent.files?.length && text) summary.unsupported.push(text.slice(0, 40));

  if (summary.added.length) {
    addToBatch(summary.added);
    processQueue();
  }
  return summary;
}

/**
 * A picked file with the name she sees in the picker. Android hands over a content address
 * whose last part is an id ("msf:1000000019"), so songs were titled with it and lost their
 * extension (format checks, playing before conversion). Copying into a folder of ours names the
 * copy after the file's real display name; that copy is then moved, not copied again.
 */
async function withItsName(f: File, staging: Directory): Promise<{ file: File; name: string; move?: boolean }> {
  if (!f.uri.startsWith('content://')) return { file: f, name: f.name };
  try {
    const dir = new Directory(staging, Crypto.randomUUID());
    dir.create({ intermediates: true });
    await f.copy(dir);
    const copy = dir.list().find((x): x is File => x instanceof File);
    if (copy) return { file: copy, name: copy.name, move: true };
  } catch (e) {
    diag('picked file name unknown', f.uri.slice(0, 60), e);
  }
  return { file: f, name: f.name };
}

/**
 * Pick audio or video files from the Files app (for files already on the phone, and the way in
 * for recordings when sharing can't pass files). Null when she cancelled; throws when the
 * picker fails. Shown with ui/importResult.
 */
export async function importFromPicker(): Promise<ImportSummary | null> {
  try {
    const picked = await File.pickFileAsync({ multipleFiles: true, mimeTypes: ['audio/*', 'video/*'] });
    if (picked.canceled) return null;
    const summary: ImportSummary = { added: [], duplicates: [], unsupported: [], failed: [] };
    const staging = new Directory(Paths.cache, `picked-${Crypto.randomUUID()}`);
    try {
      const files = [];
      for (const f of picked.result) files.push({ ...(await withItsName(f, staging)), mime: f.type });
      await importFiles(files, null, summary);
    } finally {
      if (staging.exists) staging.delete();
    }
    if (summary.added.length) {
      addToBatch(summary.added);
      processQueue();
    }
    return summary;
  } catch (e) {
    diag('file picker failed', e);
    throw e;
  } finally {
    if (!waiting) setImportState({ saving: false, done: 0, total: 0 });
  }
}

/**
 * Once after start, when the shares in hand are saved: copies the iOS share extension left in
 * the App Group container before 0.21.6 are removed (each shared video took the phone's space
 * twice). `group`: the granted App Group, if any.
 */
export async function removeShareLeftovers(group: string | undefined) {
  const container = group ? Paths.appleSharedContainers[group] : undefined;
  if (!container?.exists) return;
  await shareQueue;
  let removed = 0;
  for (const f of container.list()) {
    if (!(f instanceof File) || !isShareLeftover(f.name, f.modificationTime, Date.now())) continue;
    try {
      f.delete();
      removed += 1;
    } catch (e) {
      diag('share leftover not removed', f.name, e);
    }
  }
  if (removed) diag('share leftovers removed', `${removed} files`);
}
