import { router } from 'expo-router';

/**
 * Every screen the app opens from code, in one place: a route's path and params are written
 * once, and a renamed screen is one change. (expo-router: files under src/app.)
 */

/** A category's songs — or one of the lists in core/library LIST_NAMES ("כל השירים"…). */
export function openCategory(id: string) {
  router.push({ pathname: '/category/[id]', params: { id } });
}

/** The category editor: this category (`id`), or a new one — added to `song` when given. */
export function openCategoryEditor(params: { id?: string; song?: string } = {}) {
  router.push({ pathname: '/category/edit', params });
}

/** One of her lists; `rename` opens it with its name being edited. */
export function openPlaylist(id: string, rename = false) {
  router.push({ pathname: '/playlist/[id]', params: rename ? { id, rename: '1' } : { id } });
}

/** A song's edit screen: name, categories, words, transcribe again, delete. */
export function openSongEdit(id: string) {
  router.push({ pathname: '/song/[id]/edit', params: { id } });
}

/** Her background's editor: photo, stickers, drawing. */
export function openBackgroundEditor() {
  router.push('/background');
}

/** A song's details: summary, length, files, state. */
export function openSongDetails(id: string) {
  router.push({ pathname: '/song/[id]/details', params: { id } });
}
