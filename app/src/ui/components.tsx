import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { getCategory, primaryCategoryId, UNSORTED_ID } from '../core/categories';
import { isPreparing } from '../core/ingestRules';
import { highlight } from '../core/search';
import type { SongWithCategories } from '../core/types';
import { usePlayerSelect } from '../player/player';
import { showSongMenu, SongMenuContext } from './menus';
import { playOrOpen } from './play';
import { T } from './text';
import { Icon, IconName } from './Icon';
import { PlayPauseIcon } from './icons';
import { radius, space, TOUCH, useTheme } from './theme';
import { useAiConnected } from './useAiConnected';

export { T } from './text';
export { playAll, usePlaySource } from './play';

export function Button({ label, onPress, kind = 'primary', icon, style, disabled }: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'quiet';
  icon?: IconName;
  style?: ViewStyle;
  disabled?: boolean;
}) {
  const c = useTheme();
  const primary = kind === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      // Its own label: otherwise iOS reads the icon's font glyph before the words.
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: primary ? c.primary : c.surfaceAlt, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size={20} color={primary ? c.primaryInk : c.ink} /> : null}
      <T weight="medium" style={{ color: primary ? c.primaryInk : c.ink }}>{label}</T>
    </Pressable>
  );
}

/** The emoji tile that identifies a category before the name is read. */
export function CategoryBadge({ id, size = 44 }: { id: string; size?: number }) {
  const cat = getCategory(id);
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 3, backgroundColor: cat.color + '2E' }]}>
      <Text style={{ fontSize: size * 0.5 }}>{cat.icon}</Text>
    </View>
  );
}

/** The song's kind and state in words (its page): "יוטיוב · ממתין לשם וקטגוריה". */
export function statusLabel(song: SongWithCategories, ai: boolean | null): string | null {
  return [song.kind === 'youtube' ? 'יוטיוב' : null, songState(song, ai)].filter(Boolean).join(' · ') || null;
}

/**
 * The song's state in a few words, or null when there is nothing to say. "Waiting for a name"
 * only while an AI service is connected (`ai`): without one, nothing is on its way.
 */
function songState(song: SongWithCategories, ai: boolean | null): string | null {
  const waiting = song.status === 'pending' && ai !== false;
  if (song.kind === 'audio') {
    if (song.audioState === 'unsupported' && !song.playableUri) return song.error ?? 'הפורמט לא נתמך במכשיר הזה';
    if (isPreparing(song)) return 'מכינה לניגון…';
  }
  return waiting ? 'ממתין לשם וקטגוריה' : null;
}

/** YouTube's own red, so its mark reads as YouTube at a glance. */
const YOUTUBE_RED = '#FF0033';

/** What tells a song apart at a glance, after its title: YouTube's mark, the pin. */
export function SongMarks({ song }: { song: SongWithCategories }) {
  const c = useTheme();
  return (
    <>
      {song.kind === 'youtube' ? <Icon name="logo-youtube" size={16} color={YOUTUBE_RED} /> : null}
      {song.pinnedAt ? <Icon name="pin" size={14} color={c.primary} /> : null}
    </>
  );
}

/** A song's title (search words highlighted) with its marks. */
export function SongTitle({ song, style, ...props }: Omit<React.ComponentProps<typeof Highlighted>, 'text'> & { song: SongWithCategories }) {
  return (
    <View style={styles.titleLine}>
      <Highlighted {...props} text={song.title} style={[{ flexShrink: 1 }, style]} />
      <SongMarks song={song} />
    </View>
  );
}

/**
 * What a song row or tile does besides playing. `menu`: what its long press / ⋮ sheet offers
 * here (ui/menus). `select`: the screen is selecting several songs — a tap (or a long press)
 * checks or unchecks this one, nothing plays, and a check circle takes the badge's place.
 */
interface SongItemMode {
  menu?: Omit<SongMenuContext, 'queue'>;
  select?: { selected: boolean; onToggle: () => void } | null;
  /**
   * In place of opening the song's actions on a long press (they stay on ⋮), e.g. arranging a
   * list. It runs when the finger lifts — unless the screen keeps this row mounted while held
   * and says so with `end` (called when the press ends: lifted, or taken over by a drag): then
   * it runs while still held.
   */
  longPress?: { run: () => void; hint: string; end?: () => void };
}

/**
 * A row's second line: the category — or all of them (`'all'`) — and the state. "לא מסווג" is
 * left out: it says nothing.
 */
function rowDetails(song: SongWithCategories, showCategory: boolean | 'all', ai: boolean | null): string {
  const ids = showCategory === 'all' ? song.categories.map((c) => c.categoryId) : showCategory ? [primaryCategoryId(song)] : [];
  const names = ids.filter((id) => id !== UNSORTED_ID).map((id) => getCategory(id).name);
  return [names.join(', ') || null, songState(song, ai)].filter(Boolean).join(' · ');
}

/** Text with the words matching a search in bold and the accent colour. */
export function Highlighted({ text, query, ...props }: React.ComponentProps<typeof T> & { text: string; query?: string }) {
  const c = useTheme();
  if (!query) return <T {...props}>{text}</T>;
  return (
    <T {...props}>
      {highlight(text, query).map((seg, i) =>
        seg.hit ? (
          <T key={i} weight="bold" size={props.size} style={{ color: c.primary }}>{seg.text}</T>
        ) : (
          seg.text
        ),
      )}
    </T>
  );
}

export function SongRow({ song, queue, showCategory = true, query, menu, select, longPress }: {
  song: SongWithCategories;
  queue: SongWithCategories[];
  /** The category on the second line — or every one of them (`'all'`). */
  showCategory?: boolean | 'all';
  /** Search text: matching words in the title are highlighted. */
  query?: string;
} & SongItemMode) {
  const { c, mine, active, details } = useItem(song, showCategory);
  const catId = primaryCategoryId(song);
  return (
    <View>
      <Pressable
        {...itemPress(song, queue, { menu, select, longPress }, mine === 'playing')}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: select?.selected || (active && !select) ? c.primarySoft : pressed ? c.surfaceAlt : c.surface,
            borderColor: select?.selected ? c.primary : c.line,
          },
        ]}
      >
        <ItemLead song={song} select={select} mine={mine} circle={styles.lead} icon={18} idle={<CategoryBadge id={catId} />} />
        <View style={{ flex: 1, gap: 2 }}>
          <SongTitle song={song} query={query} weight={active ? 'bold' : 'medium'} size={18} numberOfLines={1} style={active ? { color: c.primary } : null} />
          {details ? <T soft size={13} numberOfLines={1}>{details}</T> : null}
        </View>
        {select ? null : <View style={styles.moreSpace} />}
      </Pressable>
      {select ? null : <MoreButton song={song} queue={queue} menu={menu} size={20} place={styles.morePlace} circle={styles.more} />}
    </View>
  );
}

/**
 * A song as a square tile (the "tiles" layout): its category's colour and emoji, the title.
 * Tap = play / pause, long press and ⋮ like SongRow.
 */
export function SongTile({ song, queue, size, menu, select, longPress }: {
  song: SongWithCategories;
  queue: SongWithCategories[];
  size: number;
} & SongItemMode) {
  const { c, mine, active, details } = useItem(song, true);
  const cat = getCategory(primaryCategoryId(song));
  return (
    <View>
      <Pressable
        {...itemPress(song, queue, { menu, select, longPress }, mine === 'playing')}
        style={({ pressed }) => [
          styles.tile,
          {
            width: size,
            height: size,
            backgroundColor: active && !select ? c.primarySoft : cat.color + '26',
            borderColor: select?.selected || (active && !select) ? c.primary : 'transparent',
            transform: [{ scale: pressed ? 0.97 : 1 }],
          },
        ]}
      >
        <View style={styles.tileTop}>
          <ItemLead song={song} select={select} mine={mine} circle={styles.tileLead} icon={16} idle={<Text style={{ fontSize: size * 0.22 }}>{cat.icon}</Text>} />
        </View>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <SongTitle song={song} weight="bold" size={16} numberOfLines={3} style={active ? { color: c.primary } : undefined} />
          {details ? <T soft size={12} numberOfLines={1}>{details}</T> : null}
        </View>
      </Pressable>
      {select ? null : <MoreButton song={song} queue={queue} menu={menu} size={18} place={styles.tileMorePlace} circle={styles.tileMore} />}
    </View>
  );
}

/**
 * What starts a row or tile: a check circle while selecting; on the song playing, a pause (or
 * play) button in place of its category; a spinner while it is being prepared; else `idle`.
 */
function ItemLead({ song, select, mine, circle, icon, idle }: {
  song: SongWithCategories;
  select: SongItemMode['select'];
  mine: ReturnType<typeof usePlayState>;
  circle: ViewStyle;
  icon: number;
  idle: React.ReactNode;
}) {
  const c = useTheme();
  if (select) return <CheckCircle checked={select.selected} />;
  if (mine !== 'other') {
    return (
      <View style={[circle, { backgroundColor: c.primary }]}>
        <PlayPauseIcon playing={mine === 'playing'} size={icon} color={c.primaryInk} />
      </View>
    );
  }
  if (isPreparing(song)) {
    return (
      <View style={[circle, { backgroundColor: c.surfaceAlt }]}>
        <ActivityIndicator color={c.inkSoft} />
      </View>
    );
  }
  return idle;
}

/** This song's place in the player: only "is it the song, and is it playing" — not every position tick. */
function usePlayState(song: SongWithCategories): 'other' | 'playing' | 'paused' {
  return usePlayerSelect((p) => (p.song?.id !== song.id ? 'other' : p.playing ? 'playing' : 'paused'));
}

/** What a row and a tile both show: the theme, its play state, its line of details. */
function useItem(song: SongWithCategories, showCategory: boolean | 'all') {
  const mine = usePlayState(song);
  return { c: useTheme(), mine, active: mine !== 'other', details: rowDetails(song, showCategory, useAiConnected()) };
}

/**
 * ⋮ on a row or tile: the song's actions. Laid over the item rather than inside it: iOS merges
 * the children of an accessible button into it, so VoiceOver (and the e2e flows) couldn't reach
 * ⋮ once it was the only way to the actions (0.21.3).
 */
function MoreButton({ song, queue, menu, size, place, circle }: {
  song: SongWithCategories;
  queue: SongWithCategories[];
  menu: SongItemMode['menu'];
  size: number;
  place: ViewStyle;
  circle: ViewStyle;
}) {
  const c = useTheme();
  return (
    <View style={place} pointerEvents="box-none">
      <Pressable
        onPress={() => showSongMenu(song, { queue, ...menu })}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={`אפשרויות: ${song.title}`}
        style={({ pressed }) => [circle, { backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
      >
        <Icon name="ellipsis-vertical" size={size} color={c.inkSoft} />
      </Pressable>
    </View>
  );
}

/**
 * A screen's long press without `end` waits for the finger to lift: a row taken away under a
 * held touch left React Native's touch handling stuck, and no tap or drag on the screen
 * registered after it (CI, both platforms, 0.18.0). Selecting keeps the row, so it starts while
 * the finger is still down (owner, 0.21.4), as does arranging a list of rows (0.21.11).
 */
let afterLongPress: (() => void) | null = null;

/** A row's or tile's taps: play / open its sheet, or — selecting — check it. */
function itemPress(song: SongWithCategories, queue: SongWithCategories[], { menu, select, longPress }: SongItemMode, playing: boolean) {
  if (select) {
    return {
      accessibilityRole: 'checkbox' as const,
      accessibilityState: { checked: select.selected },
      accessibilityLabel: song.title,
      onPress: select.onToggle,
      onLongPress: select.onToggle,
    };
  }
  // A long press: the screen's own (a list: arranging), else choosing several songs where the
  // screen can (owner, 0.21.3 — the song's actions stay on ⋮), else the song's actions.
  const onSelect = menu?.onSelect;
  const held = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  return {
    accessibilityRole: 'button' as const,
    accessibilityLabel: playing ? `השהיית ${song.title}` : `נגני ${song.title}`,
    accessibilityHint: longPress?.hint ?? (onSelect ? 'לחיצה ארוכה בוחרת כמה שירים' : 'לחיצה ארוכה פותחת את האפשרויות'),
    onPress: () => playOrOpen(song, queue),
    onLongPress: longPress
      ? () => {
          if (longPress.end) longPress.run();
          else afterLongPress = longPress.run;
          held(); // felt while still held
        }
      : onSelect
        ? () => {
            onSelect();
            held();
          }
        : () => showSongMenu(song, { queue, ...menu }),
    onPressOut: () => {
      longPress?.end?.();
      afterLongPress?.();
      afterLongPress = null;
    },
  };
}

/** Selected or not, in selection mode: a filled circle with a tick, or an empty ring. */
function CheckCircle({ checked }: { checked: boolean }) {
  const c = useTheme();
  return (
    <View
      style={[
        styles.check,
        checked ? { backgroundColor: c.primary, borderColor: c.primary } : { backgroundColor: c.surface, borderColor: c.inkSoft },
      ]}
    >
      {checked ? <Icon name="checkmark" size={20} color={c.primaryInk} /> : null}
    </View>
  );
}

/** An empty list: a large friendly icon in a soft circle, a title, and what to do. */
export function EmptyState({ icon, emoji, title, body, children }: {
  icon?: IconName;
  /** A category's own emoji instead of an icon. */
  emoji?: string;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  const c = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: c.primarySoft }]}>
        {emoji ? <Text style={{ fontSize: 44 }}>{emoji}</Text> : <Icon name={icon ?? 'musical-notes'} size={44} color={c.primary} />}
      </View>
      <T weight="bold" size={20} style={{ textAlign: 'center' }}>{title}</T>
      <T soft style={{ textAlign: 'center', lineHeight: 22 }}>{body}</T>
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <T weight="bold" size={20} style={{ marginTop: space.xl, marginBottom: space.s }}>
      {children}
    </T>
  );
}

const styles = StyleSheet.create({
  tile: { borderRadius: radius.m, padding: space.m, borderWidth: 2, overflow: 'hidden' },
  tileTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  tileLead: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tileMore: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tileMorePlace: { position: 'absolute', top: space.m - 8, end: space.m - 8 },
  button: {
    minHeight: TOUCH,
    borderRadius: radius.m,
    paddingHorizontal: space.l,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.s,
  },
  badge: { alignItems: 'center', justifyContent: 'center' },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  check: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center', margin: 10 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    padding: space.m,
    minHeight: 64,
    borderRadius: radius.m,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: space.s,
  },
  lead: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  more: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  // Over the row's end (its padding less space.s), centred above the row's bottom margin.
  morePlace: { position: 'absolute', top: 0, bottom: space.s, end: space.m - space.s, justifyContent: 'center' },
  moreSpace: { width: TOUCH - space.s },
  emptyIcon: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', gap: space.m, paddingVertical: space.xxl, paddingHorizontal: space.xl },
});
/** A song row's box and title line, shared with the rows she checks (`ChoiceRow`). */
export const rowStyles = { row: styles.row, titleLine: styles.titleLine };

