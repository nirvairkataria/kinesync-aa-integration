import Ionicons from "@react-native-vector-icons/ionicons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { memo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Reanimated, { useAnimatedProps, useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { AnimatedBridgedArtwork } from "@/components/lyrics/animated-bridged-artwork";
import { LyricsTypeIconButton } from "@/components/lyrics/lyrics-type-icon-button";
import { MarqueeText } from "@/components/ui/marquee-text";
import { NativeTouchable } from "@/components/ui/native-touchable";
import type { LyricsTimingMode } from "@/lib/lyrics-timing";

type LandscapeWideBarProps = {
  title: string;
  artist: string;
  artworkUrl: string;
  animatedArtworkUrl?: string;
  artworkActive?: boolean;
  lyricsTimingMode?: LyricsTimingMode;
  lyricsSource?: string;
  onMenuPress: () => void;
  /** Back to the cover beside the lyrics. */
  onExitWide: () => void;
  /** Previous, play and next. */
  controls: ReactNode;
  /** Follow, translate and share (the landscape utility buttons). */
  utilities: ReactNode;
  /** 1 while the buttons at the top right show, 0 once they have faded out. */
  buttonsShown: SharedValue<number>;
};

/**
 * The wide landscape layout's top row: the cover and the song on the left,
 * previous, play and next in the middle, and the other buttons at the top
 * right, fading out while the screen is not touched. The lyrics get the whole
 * width below. Tapping the cover goes back to the usual landscape layout.
 */
export const LandscapeWideBar = memo(function LandscapeWideBar({
  title,
  artist,
  artworkUrl,
  animatedArtworkUrl,
  artworkActive = true,
  lyricsTimingMode = "unknown",
  lyricsSource = "",
  onMenuPress,
  onExitWide,
  controls,
  utilities,
  buttonsShown,
}: LandscapeWideBarProps) {
  const fadeStyle = useAnimatedStyle(() => ({ opacity: buttonsShown.value }));
  // Faded out, a tap brings the buttons back instead of pressing one.
  const fadeProps = useAnimatedProps(() => ({ pointerEvents: buttonsShown.value > 0.5 ? "box-none" as const : "none" as const }));
  return (
    <View style={styles.bar}>
      <View style={styles.side}>
        <NativeTouchable
          accessibilityRole="button"
          accessibilityLabel="Show the cover beside the lyrics"
          style={styles.artwork}
          onPress={onExitWide}>
          {artworkUrl ? (
            <AnimatedBridgedArtwork staticUri={artworkUrl} animatedUri={animatedArtworkUrl} active={artworkActive} style={styles.fill} />
          ) : (
            <Image source={require("@/assets/images/R.png")} style={styles.fill} contentFit="cover" />
          )}
        </NativeTouchable>

        <View style={styles.song}>
          <MarqueeText style={styles.title}>{title}</MarqueeText>
          <MarqueeText style={styles.artist}>{artist}</MarqueeText>
        </View>
      </View>

      <View style={styles.controls}>{controls}</View>

      <View style={styles.sideEnd}>
        <Reanimated.View style={[styles.utilities, fadeStyle]} animatedProps={fadeProps}>
          {utilities}
          {lyricsTimingMode !== "unknown" ? (
            <View style={styles.slot}>
              <LyricsTypeIconButton mode={lyricsTimingMode} lyricsSource={lyricsSource} size={20} color="#F9FAFC" />
            </View>
          ) : null}
          <View style={styles.slot}>
            <BlurView intensity={34} tint="light" style={styles.capsule}>
              <NativeTouchable
                accessibilityRole="button"
                accessibilityLabel="Open player menu"
                hitSlop={5}
                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                onPress={onMenuPress}>
                <Ionicons name="ellipsis-horizontal" size={17} color="#F9FAFC" />
              </NativeTouchable>
            </BlurView>
          </View>
          <View style={styles.slot}>
            <BlurView intensity={34} tint="light" style={styles.capsule}>
              <NativeTouchable
                accessibilityRole="button"
                accessibilityLabel="Cover beside the lyrics"
                hitSlop={5}
                style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
                onPress={onExitWide}>
                <Ionicons name="contract-outline" size={17} color="#F9FAFC" />
              </NativeTouchable>
            </BlurView>
          </View>
        </Reanimated.View>
      </View>
    </View>
  );
});

const ARTWORK_SIZE = 44;

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 0,
  },
  artwork: {
    width: ARTWORK_SIZE,
    height: ARTWORK_SIZE,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  fill: { width: "100%", height: "100%" },
  song: { flex: 1, minWidth: 80, gap: 1 },
  title: { color: "#FFFFFF", fontSize: 15, fontWeight: "700", letterSpacing: -0.24 },
  artist: { color: "rgba(255,255,255,0.72)", fontSize: 13, fontWeight: "500", letterSpacing: 0.06 },
  controls: { width: 220, flexShrink: 1 },
  side: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
  sideEnd: { flex: 1, alignItems: "flex-end", alignSelf: "flex-start", minWidth: 0 },
  utilities: { flexDirection: "row", alignItems: "center", width: 252, maxWidth: "100%" },
  slot: { width: 42, alignItems: "center", justifyContent: "center" },
  capsule: { borderRadius: 18, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.1)" },
  iconButton: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  iconButtonPressed: { backgroundColor: "rgba(255,255,255,0.18)", opacity: 0.94 },
});
