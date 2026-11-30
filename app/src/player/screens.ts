import { router } from 'expo-router';
import { playerRoute } from '../core/playerNav';
import { createStore } from '../core/store';

/**
 * Where YouTube's player shows (ui/YouTubeHost keeps one player for the whole app, so a video
 * keeps playing while she browses): in the full player's slot (`frame`, window coordinates), or
 * as a small picture-in-picture window — always visible, as YouTube's terms require. `closed`:
 * she closed the small window, which stops the video.
 */
export interface YoutubeViewState {
  frame: { x: number; y: number; width: number; height: number } | null;
  closed: boolean;
  /** Where she dragged the small window (it snaps to a corner); kept while the app runs. */
  corner: PipCorner;
}
export type PipCorner = 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end';
export const youtubeView = createStore<YoutubeViewState>({ frame: null, closed: false, corner: 'bottom-end' });

/**
 * How many full-player screens are mounted (normally 0 or 1). A count, not a flag: with two
 * mounted, the first to close used to mark the player as closed while the other was still in
 * the stack, and every later song pushed one more player — back then seemed to do nothing.
 */
let playerScreens = 0;
/** When the last push that hasn't mounted yet happened (two taps or a song change at once). */
let pushedAt = 0;

export function setPlayerScreenOpen(open: boolean) {
  playerScreens = Math.max(0, playerScreens + (open ? 1 : -1));
  if (open) pushedAt = 0;
  // Leaving the full player doesn't stop YouTube: it carries on in the small window.
  if (!open) youtubeView.set({ frame: null });
}

/**
 * Show the full player — the one way every button gets there (mini player, the small window's
 * ⤢, a YouTube song starting). If it is already in the stack (details opened on top of it),
 * go back to it instead of stacking a second one.
 */
export function showPlayer() {
  youtubeView.set({ closed: false });
  const route = playerRoute(playerScreens, pushedAt, Date.now(), router.canDismiss());
  if (route === 'back-to-it') router.dismissTo('/player');
  else if (route === 'push') {
    pushedAt = Date.now();
    router.push('/player');
  }
}
