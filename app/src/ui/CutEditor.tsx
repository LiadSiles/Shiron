import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';
import { cutPlan, MIN_KEPT, movedHandle } from '../core/cut';
import { formatTime } from '../core/time';
import type { SongWithCategories } from '../core/types';
import { diag } from '../diag/log';
import { cutSong, uncutSong } from '../ingest/cut';
import { resolveStored } from '../ingest/storage';
import { togglePlay, usePlayerSelect } from '../player/player';
import { Button, T } from './components';
import { toast } from './toast';
import { space, useTheme } from './theme';

/** How much of the song "האזנה" plays at a handle. */
const HEAR = 4;

/**
 * "חיתוך השיר" (owner, 0.22.0): two handles over the whole recording — where the song starts
 * and where it ends — a listen at each, and save. The whole recording is kept, so the handles
 * can be moved again later, or the whole song brought back.
 */
export function CutEditor({ song }: { song: SongWithCategories }) {
  const full = song.cut?.full ?? song.durationSec ?? 0;
  const kept = useMemo(() => ({ from: song.cut?.from ?? 0, to: song.cut?.to ?? full }), [song.cut, full]);
  const [range, setRange] = useState(kept);
  useEffect(() => setRange(kept), [kept]);
  const [saving, setSaving] = useState(false);
  const playing = usePlayerSelect((p) => p.playing);

  // The whole recording, for listening at the handles (the song's own file may be cut already).
  const whole = song.fullUri ?? song.playableUri;
  const preview = useAudioPlayer(whole ? { uri: resolveStored(whole).uri } : null);
  const status = useAudioPlayerStatus(preview);
  const stopAt = useRef(0);
  useEffect(() => {
    if (status.playing && status.currentTime >= stopAt.current) preview.pause();
  }, [status.playing, status.currentTime, preview]);
  const hear = (from: number, to: number) => {
    if (playing) void togglePlay(); // the song playing in the app pauses meanwhile
    stopAt.current = to;
    void preview.seekTo(from).then(() => preview.play());
  };

  if (!whole || full < MIN_KEPT * 2) return null;
  const plan = cutPlan(range, full, song.cut);
  const save = async (next: typeof plan) => {
    if (next === 'same') return;
    setSaving(true);
    try {
      preview.pause();
      if (next === 'whole') await uncutSong(song);
      else await cutSong(song, next);
      toast(next === 'whole' ? 'השיר המלא חזר' : `השיר נחתך: ${formatTime(next.to - next.from)}`, 'success');
    } catch (e) {
      diag('cut failed', song.title, e);
      toast('לא הצלחנו לחתוך את השיר', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: space.s }}>
      <T weight="bold" size={18}>חיתוך השיר</T>
      <T soft size={14}>גררי את הנקודות למקום שבו השיר מתחיל ולמקום שבו הוא נגמר. ההקלטה המלאה נשמרת.</T>
      <CutBar range={range} full={full} onChange={setRange} />
      <View style={styles.row}>
        <Button label="האזנה להתחלה" icon="play" kind="quiet" onPress={() => hear(range.from, range.from + HEAR)} />
        <Button label="האזנה לסוף" icon="play" kind="quiet" onPress={() => hear(Math.max(range.from, range.to - HEAR), range.to)} />
      </View>
      <View style={styles.row}>
        <Button label="שמירת החיתוך" icon="cut-outline" disabled={plan === 'same' || saving} onPress={() => void save(plan)} />
        {song.cut ? <Button label="החזרת השיר המלא" icon="refresh" kind="quiet" disabled={saving} onPress={() => void save('whole')} /> : null}
      </View>
    </View>
  );
}

const HANDLE = 28;

/**
 * The whole recording as a bar, left to right like every timeline; the kept part filled. The
 * handles sit inside the bar's own box (Android drops touches outside a view's parent), so the
 * line is inset by half a handle on each side.
 */
function CutBar({ range, full, onChange }: { range: { from: number; to: number }; full: number; onChange: (r: { from: number; to: number }) => void }) {
  const c = useTheme();
  const [width, setWidth] = useState(0);
  const line = Math.max(1, width - HANDLE);
  const latest = useRef({ range, full, onChange, line });
  latest.current = { range, full, onChange, line };
  const handles = useMemo(() => {
    const make = (which: 'from' | 'to') => {
      let start = 0;
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          start = latest.current.range[which];
        },
        onPanResponderMove: (_e, g) => {
          const { range: r, full: f, onChange: change, line: l } = latest.current;
          change(movedHandle(which, start + (g.dx / l) * f, r, f));
        },
      });
    };
    return { from: make('from'), to: make('to') };
  }, []);
  const x = (t: number) => (t / full) * line;
  const step = (which: 'from' | 'to', by: number) => onChange(movedHandle(which, range[which] + by, range, full));
  return (
    <View style={{ direction: 'ltr' }}>
      <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={styles.bar}>
        <View style={[styles.track, { backgroundColor: c.surfaceAlt }]} />
        <View style={[styles.kept, { left: HANDLE / 2 + x(range.from), width: x(range.to) - x(range.from), backgroundColor: c.primary }]} />
        {width
          ? (['from', 'to'] as const).map((which) => (
              <View
                key={which}
                {...handles[which].panHandlers}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={which === 'from' ? 'תחילת השיר' : 'סוף השיר'}
                accessibilityValue={{ text: formatTime(range[which]) }}
                accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                onAccessibilityAction={(e) => step(which, e.nativeEvent.actionName === 'increment' ? 1 : -1)}
                style={[styles.handle, { left: x(range[which]), backgroundColor: c.primary, borderColor: c.bg }]}
              />
            ))
          : null}
      </View>
      <View style={styles.times}>
        <T size={13}>{formatTime(range.from)}</T>
        <T soft size={13}>{formatTime(range.to - range.from)}</T>
        <T size={13}>{formatTime(range.to)}</T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  bar: { height: 48, justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, marginHorizontal: HANDLE / 2 },
  kept: { position: 'absolute', height: 8, borderRadius: 4 },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2, top: 24 - HANDLE / 2, borderWidth: 3 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
});
