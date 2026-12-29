import Ionicons from '@react-native-vector-icons/ionicons';
import { memo, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAndroidAutoStore } from '@/lib/android-auto';

/**
 * Shown instead of the phone's lyrics while Android Auto shows them on the car
 * screen, so both are not drawing at once. "Show lyrics here" brings them
 * back on the phone until the car disconnects.
 *
 * Plain React Native views only (no blur, entrance animation or gesture
 * handler scroll view): it appears mid-song as its own layer
 * (app/(tabs)/index.tsx, carPlaceholderLayer) and must draw at once.
 */
export const CarLyricsPlaceholder = memo(function CarLyricsPlaceholder({ onShow }: { onShow: () => void }) {
  useEffect(() => {
    useAndroidAutoStore.setState({ phoneCard: true });
    return () => useAndroidAutoStore.setState({ phoneCard: false });
  }, []);
  return (
    <View pointerEvents="box-none" style={styles.container}>
      <View style={styles.card}>
        <Ionicons name="car-outline" size={28} color="#FFFFFF" />
        <Text style={styles.title}>Lyrics are on the car screen</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Show lyrics on the phone too" onPress={onShow}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
          <Ionicons name="phone-portrait-outline" size={18} color="#FFFFFF" />
          <Text style={styles.buttonText}>Show lyrics here</Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 16 },
  card: { width: '100%', maxWidth: 320, alignItems: 'center', padding: 22, gap: 18, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(20,20,24,0.72)' },
  title: { color: '#FFFFFF', fontSize: 21, fontWeight: '600', letterSpacing: -0.4, textAlign: 'center' },
  button: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)', borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12 },
  buttonPressed: { opacity: 0.7 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
