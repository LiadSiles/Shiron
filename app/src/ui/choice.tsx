import { Pressable, StyleSheet, View } from 'react-native';
import { Button, T } from './components';
import { IconName } from './Icon';
import { radius, space, useTheme } from './theme';

/**
 * A row she checks or unchecks: something to recognise it by (`lead`), a title and a line under
 * it, and the mark at the end (`mark` — a tick circle, or the order it was picked in).
 */
export function ChoiceRow({ checked, onPress, lead, title, subtitle, mark }: {
  checked: boolean;
  onPress: () => void;
  lead: React.ReactNode;
  title: string;
  subtitle?: string;
  mark: React.ReactNode;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={title}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: checked ? c.primarySoft : pressed ? c.surfaceAlt : c.surface, borderColor: checked ? c.primary : c.line },
      ]}
    >
      {lead}
      <View style={{ flex: 1 }}>
        <T weight="medium" size={17} numberOfLines={1}>{title}</T>
        {subtitle ? <T soft size={13} numberOfLines={1}>{subtitle}</T> : null}
      </View>
      {mark}
    </Pressable>
  );
}

/** The foot of a choosing screen: where things stand, and the one button that finishes. */
export function ConfirmBar({ note, label, icon = 'checkmark', onPress, disabled }: {
  note: string;
  label: string;
  icon?: IconName;
  onPress: () => void;
  disabled?: boolean;
}) {
  const c = useTheme();
  return (
    <View style={[styles.bar, { borderColor: c.line, backgroundColor: c.surface }]}>
      <T soft style={{ flex: 1 }}>{note}</T>
      <Button label={label} icon={icon} onPress={onPress} disabled={disabled} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    padding: space.m,
    minHeight: 64,
    borderRadius: radius.m,
    borderWidth: 1,
    marginBottom: space.s,
  },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.l, borderTopWidth: StyleSheet.hairlineWidth },
});
