import { useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { clampLyricsZoom, setLyricsZoom, useLyricsZoom } from '@/lib/lyrics-zoom';

/**
 * Pinch the lyrics to change their text size (lib/lyrics-zoom.ts). While the
 * fingers move, the lyrics scale as a preview; on release the size is saved
 * and the renderer lays the lyrics out again at it (the preview drops then).
 * One finger still scrolls and taps the lyrics as before: only two fingers pinch.
 */
export function LyricsPinchZoom({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const zoom = useLyricsZoom();
  const committed = useSharedValue(zoom);
  const start = useSharedValue(zoom);
  const preview = useSharedValue(1);
  useEffect(() => {
    committed.value = zoom;
    preview.value = 1;
  }, [committed, preview, zoom]);
  const pinch = useMemo(() => Gesture.Pinch().enabled(enabled)
    .onBegin(() => { start.value = committed.value; })
    .onUpdate((event) => { preview.value = clampLyricsZoom(start.value * event.scale) / committed.value; })
    .onEnd((event) => {
      const next = clampLyricsZoom(start.value * event.scale);
      if (next === committed.value) preview.value = 1;
      else scheduleOnRN(setLyricsZoom, next);
    })
    .onFinalize((_event, success) => { if (!success) preview.value = 1; }), [committed, enabled, preview, start]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: preview.value }] }));
  return (
    <GestureDetector gesture={pinch}>
      <Animated.View style={[styles.fill, style]}>{children}</Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
