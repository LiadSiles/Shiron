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
 * gallery's may go away), the previous one removed. False when she cancelled.
 */
export async function pickPhoto(): Promise<boolean> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
  const picked = res.canceled ? null : res.assets?.[0];
  if (!picked) return false;
  const dir = new Directory(Paths.document, DIR);
  if (!dir.exists) dir.create({ intermediates: true });
  const ext = /\.(png|jpe?g|heic|webp)$/i.exec(picked.uri)?.[1] ?? 'jpg';
  const name = `${DIR}/${Date.now()}.${ext.toLowerCase()}`;
  new File(picked.uri).copy(new File(Paths.document, name));
  removePhotoFile(backdrop.get().photo);
  saveBackdrop({ photo: name });
  return true;
}

export function removePhoto() {
  removePhotoFile(backdrop.get().photo);
  saveBackdrop({ photo: null });
}

function removePhotoFile(photo: string | null) {
  if (!photo) return;
  try {
    const f = new File(Paths.document, photo);
    if (f.exists) f.delete();
  } catch (e) {
    diag('backdrop photo not removed', e);
  }
}
