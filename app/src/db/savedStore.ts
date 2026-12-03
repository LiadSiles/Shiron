import { createStore, Store } from '../core/store';
import { getSetting, setSetting } from './repo';

/**
 * A store whose value is kept across launches in the settings table under `key` (as JSON,
 * merged over `defaults`, so a setting added later starts at its default). `loaded` resolves
 * once the saved value is in — or there was none.
 */
export function savedStore<T extends object>(key: string, defaults: T): { store: Store<T>; save: (patch: Partial<T>) => void; loaded: Promise<void> } {
  const store = createStore<T>(defaults);
  const loaded = getSetting(key)
    .then((raw) => {
      if (raw) store.set({ ...defaults, ...(JSON.parse(raw) as Partial<T>) });
    })
    .catch(() => undefined);
  const save = (patch: Partial<T>) => {
    store.set(patch);
    setSetting(key, JSON.stringify(store.get())).catch(() => undefined);
  };
  return { store, save, loaded };
}
