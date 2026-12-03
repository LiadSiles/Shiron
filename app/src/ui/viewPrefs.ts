import type { CategorySort, Layout, SongSort } from '../core/sorting';
import { Appearance as RNAppearance } from 'react-native';
import { savedStore } from '../db/savedStore';
import { launchReady } from './launch';

/** How she likes to see things; remembered across launches (settings table). */
interface ViewPrefs {
  /** Library: category tiles or rows. */
  libraryLayout: Layout;
  categorySort: CategorySort;
  /** Song lists (a category, all songs, a playlist): rows or tiles. */
  songLayout: Layout;
  songSort: SongSort;
  /** Inside a playlist: her order unless she picks another. */
  playlistSort: SongSort;
  /** Light or dark colours, or as the phone is set. */
  appearance: Appearance;
}

export type Appearance = 'system' | 'light' | 'dark';

const saved = savedStore<ViewPrefs>('viewPrefs', {
  libraryLayout: 'tiles',
  categorySort: 'smart',
  songLayout: 'rows',
  songSort: 'smart',
  playlistSort: 'manual',
  appearance: 'system',
});

/** Read with `useStore(viewPrefs)`. */
export const viewPrefs = saved.store;

// Before the first screen shows: no rows → tiles switch, no light → dark flash.
void saved.loaded.then(applyAppearance).finally(() => launchReady('prefs'));

export function setViewPref(patch: Partial<ViewPrefs>) {
  saved.save(patch);
  if (patch.appearance) applyAppearance();
}

/** Light or dark as she chose, or as the phone is set ("system"). Native parts (alerts, keyboard) follow too. */
function applyAppearance() {
  const a = viewPrefs.get().appearance;
  RNAppearance.setColorScheme(a === 'system' ? 'unspecified' : a);
}
