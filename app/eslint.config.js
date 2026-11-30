// https://docs.expo.dev/guides/using-eslint/ — run by `npm run check` (root) and CI.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'modules/*/build/*'],
  },
  {
    // The React Compiler is not enabled here. These rules prepare code for it, and flag React
    // Native's own documented Animated pattern (`useRef(new Animated.Value(0)).current`) and
    // refs read on purpose during render; the hooks rules that catch real bugs stay on.
    rules: {
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/immutability': 'off',
    },
  },
]);
