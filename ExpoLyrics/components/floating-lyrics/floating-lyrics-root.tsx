import { Image } from 'expo-image';
import { NavigationContext } from 'expo-router/react-navigation';
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { NativeAmllLyricsView } from '@/components/lyrics/native-amll-lyrics-view';
import { NativeSpicyLyricsView } from '@/components/lyrics/native-spicy-lyrics-view';
import { Design } from '@/constants/design';
import { normalizeBridgeArtworkUri } from '@/lib/artwork';
import { usePlaybackStore } from '@/store/playback-store';

// The card is its own React root, outside the app's navigator. The lyrics
// clocks use focus effects, so they get a screen that is always focused.
const alwaysFocused = { isFocused: () => true, addListener: () => () => {} } as unknown as React.ContextType<typeof NavigationContext>;

/**
 * What the floating lyrics card shows: the song's lyrics in the renderer
 * picked in KineSync, on a blurred, still copy of the artwork (a still
 * backdrop keeps the card cheap while it floats over other apps).
 */
export function FloatingLyricsRoot() {
  const style = usePlaybackStore((state) => state.lyricsStyle);
  const showTranslatedText = usePlaybackStore((state) => state.showTranslatedText);
  const title = usePlaybackStore((state) => state.currentTrack?.title ?? '');
  const artist = usePlaybackStore((state) => state.currentTrack?.artist ?? '');
  const artwork = usePlaybackStore((state) => normalizeBridgeArtworkUri(state.currentTrack?.artworkUrl));
  const Lyrics = style === 'amll' ? NativeAmllLyricsView : NativeSpicyLyricsView;
  const heading = useMemo(() => [title, artist].filter(Boolean).join(' · '), [artist, title]);
  return (
    <NavigationContext.Provider value={alwaysFocused}>
      <GestureHandlerRootView style={styles.root}>
        {artwork ? <Image source={artwork} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={36} transition={250} /> : null}
        <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        {heading ? <Text style={styles.heading} numberOfLines={1}>{heading}</Text> : null}
        <View style={styles.lyrics}>
          <Lyrics active tapToSeekEnabled={false} pinchEnabled={false} showTranslatedText={showTranslatedText} fontScale={0.62} />
        </View>
      </GestureHandlerRootView>
    </NavigationContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Design.background, overflow: 'hidden' },
  scrim: { backgroundColor: 'rgba(6,8,12,0.55)' },
  heading: { color: Design.muted, fontSize: 11, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 16, paddingBottom: 2 },
  lyrics: { flex: 1 },
});
