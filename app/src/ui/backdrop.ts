import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Backdrop, NO_BACKDROP } from '../core/backdrop';
import { savedStore } from '../db/savedStore';
import { diag } from '../diag/log';

/** Her background (core/backdrop), kept across launches. Read with `useStore(backdrop)`. */
const saved = savedStore<Backdrop>('backdrop', NO_BACKDROP);
export const backdrop = saved.store;
export const saveBackdrop = saved.save;

const DIR = 'backdrop';

/** The photo's file:// URL (it is kept as a path in the app's documents: their URL changes on iOS updates). */
export const photoUrl = (photo: string) => new File(Paths.document, photo).uri;

/**
 * She picks a photo from the phone's gallery: a copy is kept in the app's documents (the
 * gallery's may go away). Its path, or null when she cancelled. The editor saves it, so
 * "ביטול" can bring the previous photo back — hence old copies stay until `keepOnlyPhoto`.
 */
export async function pickPhoto(): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
  const picked = res.canceled ? null : res.assets?.[0];
  if (!picked) return null;
  const dir = new Directory(Paths.document, DIR);
  if (!dir.exists) dir.create({ intermediates: true });
  const ext = /\.(png|jpe?g|heic|webp)$/i.exec(picked.uri)?.[1] ?? 'jpg';
  const name = `${DIR}/${Date.now()}.${ext.toLowerCase()}`;
  new File(picked.uri).copy(new File(Paths.document, name));
  return name;
}

/**
 * Leaving the editor: photo copies the background no longer shows are removed. Not sooner —
 * an undo there could bring one back (0.21.4: "ניקוי" then "ביטול" left a deleted photo's path).
 */
export function keepOnlyPhoto() {
  const dir = new Directory(Paths.document, DIR);
  if (!dir.exists) return;
  const keep = backdrop.get().photo;
  for (const f of dir.list()) {
    if (f instanceof File && `${DIR}/${f.name}` !== keep) {
      try {
        f.delete();
      } catch (e) {
        diag('backdrop photo not removed', e);
      }
    }
  }
}
