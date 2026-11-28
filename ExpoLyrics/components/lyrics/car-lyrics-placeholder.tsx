import Ionicons from '@react-native-vector-icons/ionicons';
import { BlurView } from 'expo-blur';
import { memo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';

import { MotionPressable } from '@/components/ui/motion-pressable';

const entrance = FadeInDown.duration(380).reduceMotion(ReduceMotion.System);

/**
 * Shown instead of the phone's lyrics while Android Auto shows them on the car
 * screen, so both are not drawing at once. "Show lyrics here" brings them
 * back on the phone until the car disconnects.
 */
export const CarLyricsPlaceholder = memo(function CarLyricsPlaceholder({ onShow }: { onShow: () => void }) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
      <Animated.View entering={entrance} style={styles.card}>
        <BlurView pointerEvents="none" intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
        <Ionicons name="car-outline" size={28} color="#FFFFFF" />
        <Text style={styles.title}>Lyrics are on the car screen</Text>
        <MotionPressable accessibilityLabel="Show lyrics on the phone too" onPress={onShow} style={styles.button}>
          <Ionicons name="phone-portrait-outline" size={18} color="#FFFFFF" />
          <Text style={styles.buttonText}>Show lyrics here</Text>
        </MotionPressable>
      </Animated.View>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  container: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 16 },
  card: { width: '100%', maxWidth: 320, alignItems: 'center', padding: 22, gap: 18, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(255,255,255,0.04)', overflow: 'hidden' },
  title: { color: '#FFFFFF', fontSize: 21, fontWeight: '600', letterSpacing: -0.4, textAlign: 'center' },
  button: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)', borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
