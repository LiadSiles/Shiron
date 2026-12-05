import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, PanResponder, PanResponderGestureState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import {
  Backdrop, BACKDROP_COLORS, clamp01, farEnough, hasBackdrop, NO_BACKDROP, PEN_COLORS, PEN_WIDTHS, Point, resized, resizedTo, Sticker, stickerCorners, STICKERS, Stroke, strokePath,
  turnedBy, turnedTo, turnHandle,
} from '../core/backdrop';
import { BackdropLayers, stickerBox, stickerFont, stickerTurn } from '../ui/AppBackground';
import { backdrop, keepOnlyPhoto, pickPhoto, saveBackdrop } from '../ui/backdrop';
import { T } from '../ui/components';
import { Icon, IconName } from '../ui/Icon';
import { radius, space, useTheme } from '../ui/theme';
import { useStore } from '../ui/useStore';

type Tool = 'stickers' | 'draw' | 'color';

/** How strongly the theme's colour veils the background (core/backdrop → veil). */
const VEILS = [
  { label: 'חלש', value: 0.2 },
  { label: 'בינוני', value: 0.45 },
  { label: 'חזק', value: 0.7 },
];

/**
 * Her own background (owner, 0.21.0; Settings → רקע): a colour from a palette, a photo from the gallery, emoji stickers
 * she places and sizes, lines drawn by finger. Every change is kept at once; "ביטול" undoes the
 * last. The canvas is the whole window, as the main screens show it (veil included); the tools
 * float over it and can be hidden to see it all (owner: a smaller canvas hid the proportions).
 */
export default function BackgroundScreen() {
  const c = useTheme();
  const design = useStore(backdrop);
  const [tool, setTool] = useState<Tool>('stickers');
  const [pen, setPen] = useState({ color: PEN_COLORS[0], width: PEN_WIDTHS[1] });
  const [selected, setSelected] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drawing, setDrawing] = useState<Stroke | null>(null);
  const [toolsShown, setToolsShown] = useState(true);
  const history = useRef<Backdrop[]>([]);
  const insets = useSafeAreaInsets();
  useEffect(() => keepOnlyPhoto, []);

  /** A change she can undo. */
  const change = (patch: Partial<Backdrop>) => {
    history.current = [...history.current.slice(-29), backdrop.get()];
    saveBackdrop(patch);
  };
  const undo = () => {
    const before = history.current.pop();
    if (before) saveBackdrop(before);
  };
  const sticker = selected ? design.stickers.find((s) => s.id === selected) : undefined;
  const updateSticker = (s: Sticker) => change({ stickers: design.stickers.map((x) => (x.id === s.id ? s : x)) });

  // Drawing: the finger's path on the canvas — the whole window, so its place on the page —
  // in fractions of it. Latest values through a ref: the responder is made once.
  const live = useRef({ size, pen, drawing: null as Stroke | null });
  live.current.size = size;
  live.current.pen = pen;
  const draw = useMemo(() => {
    // The finger lifted, or the system took the touch (a swipe from the edge): the line is kept.
    const finish = () => {
      const stroke = live.current.drawing;
      live.current.drawing = null;
      setDrawing(null);
      if (stroke) {
        history.current = [...history.current.slice(-29), backdrop.get()];
        saveBackdrop({ strokes: [...backdrop.get().strokes, stroke] });
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const { w, h } = live.current.size;
        const stroke: Stroke = { ...live.current.pen, points: [[e.nativeEvent.pageX / w, e.nativeEvent.pageY / h]] };
        live.current.drawing = stroke;
        setDrawing(stroke);
      },
      onPanResponderMove: (e) => {
        const stroke = live.current.drawing;
        const { w, h } = live.current.size;
        const x = clamp01(e.nativeEvent.pageX / w);
        const y = clamp01(e.nativeEvent.pageY / h);
        if (!stroke || !farEnough(stroke.points, x, y)) return;
        live.current.drawing = { ...stroke, points: [...stroke.points, [x, y]] };
        setDrawing(live.current.drawing);
      },
      onPanResponderTerminate: finish,
      onPanResponderRelease: finish,
    });
  }, []);

  const addSticker = (emoji: string) => {
    // Ids are numbers counting up: unique among her stickers.
    const id = String(design.stickers.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1);
    const s: Sticker = { id, emoji, x: 0.5, y: 0.4, size: 0.18 };
    change({ stickers: [...design.stickers, s] });
    setSelected(s.id);
  };
  const clearAll = () =>
    Alert.alert('לנקות את הרקע?', 'התמונה, המדבקות והציור יוסרו.', [
      { text: 'לא', style: 'cancel' },
      {
        text: 'כן, לנקות',
        style: 'destructive',
        onPress: () => {
          change({ ...NO_BACKDROP, veil: design.veil });
          setSelected(null);
        },
      },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View
        style={StyleSheet.absoluteFill}
        onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        {...(tool === 'draw' ? draw.panHandlers : {})}
      >
        {size.w ? (
          <BackdropLayers
            design={design}
            w={size.w}
            h={size.h}
            sticker={(s) => (
              <MovableSticker
                key={s.id}
                sticker={s}
                area={size}
                active={tool === 'stickers'}
                selected={s.id === selected}
                onSelect={() => setSelected(s.id)}
                onMove={updateSticker}
              />
            )}
          />
        ) : null}
        {drawing && size.w ? (
          <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill} pointerEvents="none">
            <Path d={strokePath(drawing.points, size.w, size.h)} stroke={drawing.color} strokeWidth={drawing.width * size.w} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </Svg>
        ) : null}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: hasBackdrop(design) ? design.veil : 0 }]} />
        {!hasBackdrop(design) ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.hint]}>
            <T soft style={{ textAlign: 'center' }}>הוסיפי תמונה, מדבקות או ציור.{'\n'}כך ייראה הרקע של המסך הראשי.</T>
          </View>
        ) : null}
      </View>

      <View pointerEvents="box-none" style={[styles.top, { top: insets.top + space.s }]}>
        <Pill icon="checkmark" label="סיום" on onPress={() => router.back()} />
        <Pill icon={toolsShown ? 'chevron-down' : 'chevron-up'} label={toolsShown ? 'הסתרת הכלים' : 'כלים'} onPress={() => setToolsShown(!toolsShown)} />
      </View>

      {toolsShown ? (
        <View style={[styles.panel, { bottom: insets.bottom + space.s, backgroundColor: c.surface, borderColor: c.line }]}>
          <View style={styles.row}>
            <Pill icon="happy-outline" label="מדבקות" on={tool === 'stickers'} onPress={() => setTool('stickers')} />
            <Pill icon="brush-outline" label="ציור" on={tool === 'draw'} onPress={() => setTool('draw')} />
            <Pill icon="color-fill-outline" label="צבע" on={tool === 'color'} onPress={() => setTool('color')} />
            <View style={{ flex: 1 }} />
            <Pill icon="arrow-undo-outline" label="ביטול" onPress={undo} />
          </View>

          {tool === 'stickers' && sticker ? (
            <View style={styles.row}>
              <T size={30}>{sticker.emoji}</T>
              <Pill icon="add-circle-outline" label="גדול יותר" onPress={() => updateSticker(resized(sticker, 1.25))} />
              <Pill icon="remove-circle-outline" label="קטן יותר" onPress={() => updateSticker(resized(sticker, 0.8))} />
              <Pill icon="refresh" label="סיבוב" onPress={() => updateSticker(turnedBy(sticker, 45))} />
              <Pill
                icon="trash-outline"
                label="מחיקה"
                danger
                onPress={() => {
                  change({ stickers: design.stickers.filter((s) => s.id !== sticker.id) });
                  setSelected(null);
                }}
              />
            </View>
          ) : null}

          {tool === 'color' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.palette}>
              <Pressable
                onPress={() => change({ color: null })}
                accessibilityRole="radio"
                accessibilityState={{ checked: !design.color }}
                accessibilityLabel="בלי צבע"
                style={[styles.swatch, { backgroundColor: c.bg, borderColor: design.color ? c.line : c.ink, borderWidth: design.color ? 1 : 3 }]}
              >
                <Icon name="close" size={22} color={c.inkSoft} />
              </Pressable>
              {BACKDROP_COLORS.map((color) => (
                <Pressable
                  key={color}
                  onPress={() => change({ color })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: design.color === color }}
                  accessibilityLabel={`צבע רקע ${color}`}
                  style={[styles.swatch, { backgroundColor: color, borderColor: design.color === color ? c.ink : 'transparent', borderWidth: 3 }]}
                />
              ))}
            </ScrollView>
          ) : tool === 'stickers' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.palette}>
              {STICKERS.map((e) => (
                <Pressable key={e} onPress={() => addSticker(e)} accessibilityRole="button" accessibilityLabel={`הוספת מדבקה ${e}`} style={[styles.swatch, { backgroundColor: c.surface, borderColor: c.line }]}>
                  <T size={28}>{e}</T>
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <>
              <View style={styles.row}>
                {PEN_COLORS.map((color) => (
                  <Pressable
                    key={color}
                    onPress={() => setPen({ ...pen, color })}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: pen.color === color }}
                    accessibilityLabel="צבע"
                    style={[styles.dot, { backgroundColor: color, borderColor: pen.color === color ? c.ink : 'transparent' }]}
                  />
                ))}
              </View>
              <View style={styles.row}>
                {PEN_WIDTHS.map((width, i) => (
                  <Pressable
                    key={width}
                    onPress={() => setPen({ ...pen, width })}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: pen.width === width }}
                    accessibilityLabel={['קו דק', 'קו בינוני', 'קו עבה'][i]}
                    style={[styles.widthBtn, { borderColor: pen.width === width ? c.primary : c.line }]}
                  >
                    <View style={{ width: 6 + i * 6, height: 6 + i * 6, borderRadius: 12, backgroundColor: c.ink }} />
                  </Pressable>
                ))}
              </View>
            </>
          )}

          <View style={styles.row}>
            <Pill icon="image-outline" label={design.photo ? 'תמונה אחרת' : 'תמונה'} onPress={() => void pickPhoto().then((photo) => photo && change({ photo }), (e) => Alert.alert('לא הצלחנו לפתוח את התמונות', String(e)))} />
            {design.photo ? <Pill icon="close-circle-outline" label="בלי תמונה" onPress={() => change({ photo: null })} /> : null}
            <View style={{ flex: 1 }} />
            {hasBackdrop(design) ? <Pill icon="trash-outline" label="ניקוי" danger onPress={clearAll} /> : null}
          </View>

          <View style={styles.row}>
            <T soft size={14}>עמעום:</T>
            {VEILS.map((v) => (
              <Pill key={v.label} label={v.label} on={Math.abs(design.veil - v.value) < 0.01} onPress={() => change({ veil: v.value })} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A sticker on the canvas: a tap selects it, a drag moves it; the selected one has a handle on
 * each corner that resizes it and one above it that turns it (only with the stickers tool).
 */
function MovableSticker({ sticker, area, active, selected, onSelect, onMove }: {
  sticker: Sticker;
  area: { w: number; h: number };
  active: boolean;
  selected: boolean;
  onSelect: () => void;
  onMove: (s: Sticker) => void;
}) {
  const c = useTheme();
  // While a handle is dragged: the sticker resized or turned, saved when the finger lifts.
  const [changing, setChanging] = useState<Sticker | null>(null);
  const shown = changing ?? sticker;
  const box = stickerBox(shown, area.w, area.h);
  const offset = useRef(new Animated.ValueXY()).current;
  const latest = useRef({ sticker, area, onSelect, onMove });
  latest.current = { sticker, area, onSelect, onMove };
  const pan = useMemo(() => {
    // Dropped where the finger lifted, or where it was when the system took the touch.
    const drop = (_: unknown, g: PanResponderGestureState) => {
      const { sticker: s, area: a, onMove: move } = latest.current;
      offset.setValue({ x: 0, y: 0 });
      if (Math.abs(g.dx) + Math.abs(g.dy) > 2) move({ ...s, x: clamp01(s.x + g.dx / a.w), y: clamp01(s.y + g.dy / a.h) });
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => latest.current.onSelect(),
      onPanResponderMove: Animated.event([null, { dx: offset.x, dy: offset.y }], { useNativeDriver: false }),
      onPanResponderRelease: drop,
      onPanResponderTerminate: drop,
    });
  }, [offset]);
  const handle = (key: string, at: Point, to: (p: Point) => Sticker, turn = false) => (
    <Handle
      key={key}
      at={at}
      turn={turn}
      onDrag={(p) => setChanging(to(p))}
      onDrop={(p) => {
        setChanging(null);
        if (p) onMove(to(p));
      }}
    />
  );
  return (
    <>
      <Animated.View
        {...(active ? pan.panHandlers : {})}
        pointerEvents={active ? 'auto' : 'none'}
        accessible
        accessibilityLabel={`מדבקה ${sticker.emoji}`}
        style={[box, { transform: offset.getTranslateTransform() }]}
      >
        {/* Turned inside the moving box, not in its animated transform: mixed in there, a drag
            right after turning sometimes showed it upright again (owner, 0.21.9). */}
        <View
          style={[
            StyleSheet.absoluteFill,
            stickerTurn(shown),
            selected && active ? { borderWidth: 2, borderColor: c.primary, borderRadius: 12, borderStyle: 'dashed' } : null,
          ]}
        >
          <Text style={stickerFont(shown, area.w)}>{sticker.emoji}</Text>
        </View>
      </Animated.View>
      {/* Siblings, not children: Android doesn't pass a touch to a child outside its parent's box. */}
      {selected && active ? (
        <>
          {stickerCorners(shown, area.w, area.h).map((at, i) => handle(`corner${i}`, at, (p) => resizedTo(sticker, p, area.w, area.h)))}
          {handle('turn', turnHandle(shown, area.w, area.h, TURN_GAP), (p) => turnedTo(sticker, p, area.w, area.h), true)}
        </>
      ) : null}
    </>
  );
}

const HANDLE = 22;
const TURN = 32;
/** The turn handle's distance above the sticker's top edge. */
const TURN_GAP = 28;

/**
 * A round handle on the selected sticker: on a corner it resizes it, above it (with ↻) it turns
 * it. It reports where the finger is on the canvas — the whole window, so page coordinates —
 * and, when it lifts, where it last was (null when it never moved).
 */
function Handle({ at, turn, onDrag, onDrop }: { at: Point; turn: boolean; onDrag: (p: Point) => void; onDrop: (p: Point | null) => void }) {
  const c = useTheme();
  const latest = useRef({ onDrag, onDrop });
  latest.current = { onDrag, onDrop };
  const pan = useMemo(() => {
    let last: Point | null = null;
    const drop = () => {
      latest.current.onDrop(last);
      last = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (e) => {
        last = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        latest.current.onDrag(last);
      },
      onPanResponderRelease: drop,
      onPanResponderTerminate: drop,
    });
  }, []);
  const size = turn ? TURN : HANDLE;
  return (
    <View
      {...pan.panHandlers}
      hitSlop={12}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.handle, { left: at.x - size / 2, top: at.y - size / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: c.primary }]}
    >
      {turn ? <Icon name="refresh" size={18} color="#fff" /> : null}
    </View>
  );
}

function Pill({ icon, label, on = false, danger = false, onPress }: { icon?: IconName; label: string; on?: boolean; danger?: boolean; onPress: () => void }) {
  const c = useTheme();
  const ink = on ? c.primaryInk : danger ? c.bad : c.ink;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.pill, { backgroundColor: on ? c.primary : pressed ? c.surfaceAlt : c.surface, borderColor: on ? c.primary : c.line }]}
    >
      {icon ? <Icon name={icon} size={18} color={ink} /> : null}
      <T weight="medium" size={15} style={{ color: ink }}>{label}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hint: { alignItems: 'center', justifyContent: 'center', padding: space.xl },
  handle: { position: 'absolute', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
  top: { position: 'absolute', start: space.m, end: space.m, flexDirection: 'row', justifyContent: 'space-between' },
  panel: { position: 'absolute', start: space.s, end: space.s, padding: space.m, gap: space.s, borderRadius: radius.l, borderWidth: 1, opacity: 0.96 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.s, flexWrap: 'wrap' },
  palette: { gap: space.s, paddingVertical: 2 },
  swatch: { width: 48, height: 48, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 34, height: 34, borderRadius: 17, borderWidth: 3 },
  widthBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.m, borderRadius: 22, borderWidth: 1 },
});
