import { savedStore } from '../db/savedStore';

/** How playing behaves; set in Settings, remembered across launches. */
interface PlayPrefs {
  /**
   * A list or category playing with the app in the background reaches a YouTube song, which
   * can't play there (YouTube's terms): "skip" goes on with the next audio song; "stop" stops
   * the music there, and the YouTube song is ready when she opens the app.
   */
  youtubeInBackground: 'skip' | 'stop';
}

const saved = savedStore<PlayPrefs>('playPrefs', { youtubeInBackground: 'skip' });

/** Read with `useStore(playPrefs)`. */
export const playPrefs = saved.store;
export const setPlayPref = saved.save;
