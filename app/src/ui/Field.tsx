import { StyleSheet, TextInput, TextInputProps } from 'react-native';
import { font, radius, space, TOUCH, useTheme } from './theme';

/**
 * A text field in the app's look: a bordered box on the surface colour, the theme's ink and
 * placeholder colours, `weight` its font. `style` adds to it (size, height, direction).
 */
export function Field({ weight = 'regular', style, ...props }: TextInputProps & { weight?: keyof typeof font }) {
  const c = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.inkSoft}
      {...props}
      style={[styles.field, { color: c.ink, borderColor: c.line, backgroundColor: c.surface, fontFamily: font[weight] }, style]}
    />
  );
}

const styles = StyleSheet.create({
  field: { minHeight: TOUCH, borderWidth: 1, borderRadius: radius.m, paddingHorizontal: space.m, fontSize: 17 },
});
