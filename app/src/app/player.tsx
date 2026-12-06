import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View, ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getCategory, primaryCategoryId, UNSORTED_ID } from '../core/categories';
import { nextRepeat } from '../core/queue';
import { sectionOf, speedLabel } from '../core/practice';
import { formatTime } from '../core/time';
import { cycleRepeat, cycleSpeed, markSection, next, parkCount, previous, seek, togglePlay, upNext, usePlayer } from '../player/player';
import { setPlayerScreenOpen, youtubeView } from '../player/screens';
import { Button, CategoryBadge, T } from '../ui/components';
import { Icon, IconName } from '../ui/Icon';
import { toast } from '../ui/toast';
import { PlayPauseIcon, SkipIcon } from '../ui/icons';
import { Scrubber } from '../ui/Scrubber';
import { ActionBar } from '../ui/list';
import { Lyrics } from '../ui/songParts';
import { addToPlaylist, togglePin } from '../ui/menus';
import { shareSong } from '../ui/share';
import { cardShadow, radius, space, useTheme } from '../ui/theme';
import { openSongDetails, openSongEdit } from '../ui/routes';

/** The repeat button's name: off → the whole list → this song → stop after this song. */
const REPEAT_LABEL = {
  off: 'בלי חזרה',
  all: 'חזרה על הכול',
  one: 'חזרה על השיר',
  stop: 'עצירה בסוף השיר',
} as const;

/** What the toast says after a tap: the button is an icon, so the change is said in words. */
const REPEAT_TOLD = {
  off: 'הניגון ייעצר בסוף הרשימה',
  all: 'הרשימה תתנגן שוב ושוב',
  one: 'השיר יתנגן שוב ושוב',
  stop: 'הניגון ייעצר בסוף השיר',
} as const;

/**
 * Full player: one huge play/pause button with previous, next and repeat around it, a bar to
 * drag through the song; then add to a list, share, pin, edit and details (app/song/[id]/), and the
 * words.
 * A YouTube song shows YouTube's own player at the top (it may only play visibly): the app-wide
 * player (ui/YouTubeHost) is placed over this screen's slot, and shrinks to a small window when
 * she leaves, so the video keeps playing while she browses.
 */
export default function PlayerScreen() {
  const c = useTheme();
  const p = usePlayer();
  // A drag carries the park count from when it began (player.seek); VoiceOver's ±10 s has none.
  const grabbedAt = useRef<number | null>(null);
  const grab = () => {
    grabbedAt.current = parkCount();
  };
  const seekFromBar = (s: number) => {
    const at = grabbedAt.current ?? parkCount();
    grabbedAt.current = null;
    void seek(s, at);
  };

  useEffect(() => {
    setPlayerScreenOpen(true);
    return () => setPlayerScreenOpen(false);
  }, []);
  // The song was deleted (from its edit screen, on top of this one): nothing left to show.
  const gone = !p.song;
  useFocusEffect(
    useCallback(() => {
      if (gone && router.canGoBack()) router.back();
    }, [gone]),
  );

  if (!p.song) {
    return (
      <View style={styles.center}>
        <T soft>אין שיר שמתנגן</T>
      </View>
    );
  }

  const catId = primaryCategoryId(p.song);
  // After the list ended, "next" plays it again from the start.
  const atEnd = p.index >= p.queue.length - 1 && p.repeat !== 'all' && !p.listEnded;
  const waiting = upNext();
  const following = p.queue[p.index + 1];
  const cat = getCategory(catId);

  const isYoutube = p.song.kind === 'youtube' && !!p.song.youtubeId;
  const section = sectionOf(p.section, p.song.id);
  return (
    <View style={{ flex: 1 }}>
    {isYoutube ? <YouTubeSlot /> : null}
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      {isYoutube ? null : (
        <View style={[styles.art, { backgroundColor: cat.color + '26' }]}>
          <CategoryBadge id={catId} size={120} />
        </View>
      )}
      <T weight="bold" size={26} style={{ textAlign: 'center' }}>{p.song.title}</T>
      {catId !== UNSORTED_ID ? <T soft style={{ textAlign: 'center' }}>{cat.name}</T> : null}

      {p.error ? (
        <T style={{ color: c.bad, textAlign: 'center' }}>לא הצלחנו לנגן את השיר: {p.error}</T>
      ) : null}

      <View style={{ marginTop: space.l }}>
        <Scrubber position={p.position} duration={p.duration} onGrab={grab} onSeek={seekFromBar} section={section} />
      </View>
      {/* Practising (0.22.0): slower, and one part again and again. The phone's own player
          speeds and loops audio only; YouTube's has its own settings. */}
      {isYoutube ? null : (
        <View style={styles.practice}>
          <Chip
            icon="speedometer-outline"
            label={`מהירות ${speedLabel(p.rate)}`}
            on={p.rate !== 1}
            hint="מחליף בין רגילה, איטית, איטית מאוד ומהירה"
            onPress={cycleSpeed}
          />
          <Chip
            icon={section?.to != null ? 'close-circle' : section ? 'flag-outline' : 'sync'}
            // The range isolated left to right: in the RTL line it read backwards ("0:33–0:10").
            label={section?.to != null ? `קטע \u2066${formatTime(section.from)}–${formatTime(section.to)}\u2069` : section ? 'סימון סוף הקטע' : 'חזרה על קטע'}
            on={!!section}
            hint={section?.to != null ? 'הקשה מפסיקה את החזרה על הקטע' : 'הקשה בתחילת הקטע ושוב בסופו'}
            onPress={markSection}
          />
        </View>
      )}

      {/* Media controls are not mirrored in RTL: previous on the left, next on the right. */}
      <View style={styles.controls}>
        <View style={styles.repeat} />
        <Pressable onPress={() => previous()} accessibilityLabel="שיר קודם / לתחילת השיר" style={[styles.side, { backgroundColor: c.surfaceAlt }]}>
          <SkipIcon to="previous" size={20} color={c.ink} />
        </Pressable>
        <Pressable
          onPress={() => togglePlay()}
          accessibilityLabel={p.playing ? 'השהיה' : 'ניגון'}
          style={[styles.main, { backgroundColor: c.primary }]}
        >
          <PlayPauseIcon playing={p.playing} size={34} color={c.primaryInk} />
        </Pressable>
        <Pressable
          onPress={() => next()}
          disabled={atEnd}
          accessibilityLabel="השיר הבא"
          style={[styles.side, { backgroundColor: c.surfaceAlt, opacity: atEnd ? 0.35 : 1 }]}
        >
          <SkipIcon to="next" size={20} color={c.ink} />
        </Pressable>
        {/* Repeat sits with the controls, where music apps put it; on, it takes the accent
            colour, and "1" marks repeating this song. */}
        <Pressable
          onPress={() => {
            cycleRepeat();
            toast(REPEAT_TOLD[nextRepeat(p.repeat)], 'info');
          }}
          accessibilityRole="button"
          accessibilityLabel={REPEAT_LABEL[p.repeat]}
          accessibilityHint="מחליף בין בלי חזרה, חזרה על הכול, חזרה על השיר ועצירה בסוף השיר"
          hitSlop={6}
          style={[styles.repeat, { backgroundColor: p.repeat === 'off' ? 'transparent' : c.primarySoft }]}
        >
          {/* Stop after this song: a stop sign, not the repeat arrows — nothing comes round. */}
          <Icon
            name={p.repeat === 'stop' ? 'stop-circle-outline' : 'repeat'}
            size={24}
            color={p.repeat === 'off' ? c.inkSoft : c.primary}
          />
          {p.repeat === 'one' ? (
            <View style={[styles.one, { backgroundColor: c.primary }]}>
              <T weight="bold" size={10} style={{ color: c.primaryInk, lineHeight: 12 }}>1</T>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* The list ended: say so, and offer both ways on (the song again is the play button). */}
      {p.listEnded ? (
        <View style={[styles.ended, { backgroundColor: c.surfaceAlt }]}>
          <T weight="medium" style={{ flex: 1 }}>הרשימה הסתיימה</T>
          <Pressable onPress={() => void next()} accessibilityRole="button" hitSlop={6} style={styles.endedBtn}>
            <Icon name="play-skip-back" size={18} color={c.primary} />
            <T weight="bold" style={{ color: c.primary }}>מההתחלה</T>
          </Pressable>
        </View>
      ) : p.repeat === 'stop' ? (
        // Stop after this song (0.17.0): nothing follows by itself, so no "הבא" — say so instead.
        <View style={styles.upNext} accessible accessibilityLabel="הניגון ייעצר בסוף השיר">
          <Icon name="stop-circle-outline" size={16} color={c.inkSoft} />
          <T soft size={14}>הניגון ייעצר בסוף השיר</T>
        </View>
      ) : following ? (
        // What comes next — and the songs she asked to hear next, in order.
        // Read as one: says "בתור" whenever the badge shows (0.16.3 — with one queued song it was
        // left out, so VoiceOver never said the song had been queued).
        <View style={styles.upNext} accessible accessibilityLabel={upNextLabel(following.title, !!following.once, waiting.length)}>
          <T soft size={14}>הבא</T>
          <T weight="medium" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{following.title}</T>
          {following.once ? (
            <View style={[styles.badge, { backgroundColor: c.primarySoft }]}>
              <T size={12} weight="medium" style={{ color: c.primary }}>{waiting.length > 1 ? `בתור · ${waiting.length}` : 'בתור'}</T>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ marginTop: space.xl }}>
        <ActionBar
          actions={[
            { icon: 'list', label: 'לרשימה', onPress: () => addToPlaylist([p.song!.id]) },
            { icon: Platform.OS === 'ios' ? 'share-outline' : 'share-social-outline', label: 'שיתוף', onPress: () => void shareSong(p.song!) },
            {
              icon: p.song.pinnedAt ? 'pin' : 'pin-outline',
              label: p.song.pinnedAt ? 'מוצמד' : 'הצמדה',
              active: !!p.song.pinnedAt,
              onPress: () => void togglePin(p.song!),
            },
            { icon: 'create-outline', label: 'עריכה', onPress: () => openSongEdit(p.song!.id) },
            { icon: 'information-circle-outline', label: 'פרטים', onPress: () => openSongDetails(p.song!.id) },
          ]}
        />
      </View>

      {p.song.kind === 'youtube' && p.song.youtubeId ? (
        <Button
          label="פתיחה באפליקציית יוטיוב"
          icon="logo-youtube"
          kind="quiet"
          onPress={() => Linking.openURL(`https://youtu.be/${p.song!.youtubeId}`)}
          style={{ marginTop: space.s }}
        />
      ) : null}

      {p.song.lyrics ? (
        <View style={{ marginTop: space.xl }}>
          <Lyrics song={p.song} />
        </View>
      ) : null}
    </ScrollView>
    </View>
  );
}

/**
 * Where YouTube's player shows on this screen: it reports its place on the window, and
 * ui/YouTubeHost puts the app's one player there (measured again after the screen slides in).
 */
/** How often the slot is measured while the player is on screen. */
const MEASURE_MS = 250;

/** Below the status bar and the header ("חזרה" must stay tappable). */
const HEADER_MIN = 44;

/**
 * Where the app's one YouTube player sits on this screen. Measured again and again while the
 * player is the screen in front: a measurement taken while the screen slides in can be wrong
 * (on the simulator the video then covered the header and its back button). A measurement is
 * used only while the screen is still in front (one arriving after "חזרה" put the video back
 * over the next screen) and only if it looks like the slot: 16:9, below the header. When
 * another screen opens on top (a new category, a list), the video goes to the small window.
 */
function YouTubeSlot() {
  const ref = useRef<ViewInstance>(null);
  const focused = useRef(false);
  const insets = useSafeAreaInsets();
  const measure = useCallback(
    () =>
      ref.current?.measureInWindow((x, y, width, height) => {
        if (!focused.current || width <= 0 || height <= 0) return;
        if (Math.abs(height - (width * 9) / 16) > 3 || y < insets.top + HEADER_MIN) return;
        const f = youtubeView.get().frame;
        if (f && f.x === x && f.y === y && f.width === width && f.height === height) return;
        youtubeView.set({ frame: { x, y, width, height }, closed: false });
      }),
    [insets.top],
  );
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      measure();
      const timer = setInterval(measure, MEASURE_MS);
      return () => {
        focused.current = false;
        clearInterval(timer);
        youtubeView.set({ frame: null });
      };
    }, [measure]),
  );
  return (
    <View style={{ paddingHorizontal: space.l, paddingTop: space.l }}>
      <View ref={ref} onLayout={measure} collapsable={false} style={{ aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: '#000' }} />
    </View>
  );
}

function upNextLabel(title: string, queued: boolean, waiting: number): string {
  if (!queued) return `הבא: ${title}`;
  return waiting > 1 ? `הבא: ${title}, בתור, ועוד ${waiting - 1} בתור` : `הבא: ${title}, בתור`;
}

/** A small rounded button under the bar; `on` in the accent colour while it changes playing. */
function Chip({ icon, label, on, hint, onPress }: { icon: IconName; label: string; on: boolean; hint: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, { backgroundColor: on ? c.primarySoft : pressed ? c.surfaceAlt : 'transparent', borderColor: on ? c.primary : c.line }]}
    >
      <Icon name={icon} size={18} color={on ? c.primary : c.inkSoft} />
      <T weight="medium" size={14} style={{ color: on ? c.primary : c.ink }}>{label}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  practice: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 40, paddingHorizontal: space.m, borderRadius: 20, borderWidth: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: space.xl, paddingBottom: 60, gap: space.s },
  art: { alignSelf: 'center', width: 240, height: 240, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: space.l, ...cardShadow },
  controls: { direction: 'ltr', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, marginTop: space.l },
  // 44 + hitSlop, gaps of 8: the five controls (320 pt) fit a 375 pt phone's row.
  ended: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.l, paddingHorizontal: space.l, minHeight: 52, borderRadius: radius.m },
  endedBtn: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44 },
  upNext: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, marginTop: space.l },
  badge: { paddingHorizontal: space.s, paddingVertical: 2, borderRadius: 10 },
  repeat: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  one: { position: 'absolute', top: 6, right: 6, minWidth: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  main: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
  side: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
