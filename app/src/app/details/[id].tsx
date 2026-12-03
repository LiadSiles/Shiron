import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { CategoryBadge, T } from '../../ui/components';
import { SongFacts, useSong } from '../../ui/songParts';
import { space } from '../../ui/theme';

/** A song's details — from the player's "פרטים" or its ⋮: summary, length, files, state. */
export default function SongDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const song = useSong(id);
  if (!song) return null;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <CategoryBadge id={song.categories[0]?.categoryId ?? 'unsorted'} size={48} />
        <T weight="bold" size={22} style={{ flex: 1 }}>{song.title}</T>
      </View>
      <SongFacts song={song} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.l, paddingBottom: 60, gap: space.l },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.s },
});
