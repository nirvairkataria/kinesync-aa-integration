import Ionicons from '@react-native-vector-icons/ionicons';
import { NavigationContainerRefContext, NavigationContext } from 'expo-router/react-navigation';
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { NativeTouchable } from '@/components/ui/native-touchable';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ArtworkBackground } from '@/components/lyrics/artwork-background';
import { NativeAmllLyricsView } from '@/components/lyrics/native-amll-lyrics-view';
import { NativeSpicyLyricsView } from '@/components/lyrics/native-spicy-lyrics-view';
import { Design } from '@/constants/design';
import { normalizeBridgeArtworkUri } from '@/lib/artwork';
import { useFloatingLyrics } from '@/lib/floating-lyrics';
import { playerControls } from '@/lib/player-controls';
import { usePlaybackStore } from '@/store/playback-store';

// The card is its own React root, outside the app's navigator. The lyrics
// clocks use expo-router's focus effects, so they get a screen that is
// always focused. expo-router also waits for a navigation container before
// running a focus effect at all (without one the clock never starts and the
// lyrics sit at the top), so the card gets a stand-in for that too.
const alwaysFocused = { isFocused: () => true, addListener: () => () => {} } as unknown as React.ContextType<typeof NavigationContext>;
const standInContainer = {} as unknown as React.ContextType<typeof NavigationContainerRefContext>;

/**
 * What the floating lyrics card shows: the song's lyrics in the renderer
 * picked in KineSync, on the same moving blur of the artwork as the player
 * (it rests while the song is paused). Tap a line to jump to it.
 */
export function FloatingLyricsRoot() {
  const style = usePlaybackStore((state) => state.lyricsStyle);
  const showTranslatedText = usePlaybackStore((state) => state.showTranslatedText);
  const title = usePlaybackStore((state) => state.currentTrack?.title ?? '');
  const artist = usePlaybackStore((state) => state.currentTrack?.artist ?? '');
  const artwork = usePlaybackStore((state) => normalizeBridgeArtworkUri(state.currentTrack?.artworkUrl));
  const playing = usePlaybackStore((state) => state.isPlaying);
  const fontScale = useFloatingLyrics((state) => state.fontScale);
  const Lyrics = style === 'amll' ? NativeAmllLyricsView : NativeSpicyLyricsView;
  const heading = useMemo(() => [title, artist].filter(Boolean).join(' · '), [artist, title]);
  return (
    <NavigationContainerRefContext.Provider value={standInContainer}><NavigationContext.Provider value={alwaysFocused}>
      <GestureHandlerRootView style={styles.root}>
        <ArtworkBackground uri={artwork} playing={playing} active />
        {heading ? <Text style={styles.heading} numberOfLines={1}>{heading}</Text> : null}
        <View style={styles.lyrics}>
          <Lyrics active tapToSeekEnabled onLinePress={playerControls.seekToLine} showTranslatedText={showTranslatedText} fontScale={fontScale} />
        </View>
        <FloatingControls />
      </GestureHandlerRootView>
    </NavigationContext.Provider></NavigationContainerRefContext.Provider>
  );
}

/** Previous, play/pause and next, shown when the toggle on the card's top bar is on. */
function FloatingControls() {
  const shown = useFloatingLyrics((state) => state.controls);
  const playing = usePlaybackStore((state) => state.isPlaying);
  if (!shown) return null;
  return (
    <View style={styles.controls}>
      <NativeTouchable accessibilityRole="button" accessibilityLabel="Previous" hitSlop={8} onPress={playerControls.previous} style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
        <Ionicons name="play-skip-back" size={20} color={Design.text} />
      </NativeTouchable>
      <NativeTouchable accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'} hitSlop={8} onPress={playerControls.togglePlayPause} style={({ pressed }) => [styles.control, styles.play, pressed && styles.pressed]}>
        <Ionicons name={playing ? 'pause' : 'play'} size={22} color={Design.accentInk} />
      </NativeTouchable>
      <NativeTouchable accessibilityRole="button" accessibilityLabel="Next" hitSlop={8} onPress={playerControls.next} style={({ pressed }) => [styles.control, pressed && styles.pressed]}>
        <Ionicons name="play-skip-forward" size={20} color={Design.text} />
      </NativeTouchable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Design.background, overflow: 'hidden' },
  heading: { color: Design.muted, fontSize: 11, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 16, paddingBottom: 2 },
  lyrics: { flex: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28, paddingTop: 4, paddingBottom: 10 },
  control: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  play: { width: 46, height: 46, borderRadius: 23, backgroundColor: Design.accent },
  pressed: { opacity: 0.6 },
});
