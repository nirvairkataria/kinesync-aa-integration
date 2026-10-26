import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking, Platform, StyleSheet, View } from "react-native";
import WebView, { type WebViewMessageEvent } from "react-native-webview";

import { SPICY_WEBVIEW_HTML } from "@/components/lyrics/spicy-webview-document";
import { detectLyricsTimingMode } from "@/lib/lyrics-timing";
import { useLyricsPacketTransition, withLyricsPacketTransition } from "./lyrics-packet-transition";
import { usePlaybackStore } from "@/store/playback-store";
import type {
  LyricLine as LyricLineType,
} from "@/types/bridge";

import type { PreviewPlaybackAnchor } from "./use-playback-timeline-clock";
import { toSpicyWebLine as toWebLine } from "./web-lyrics-lines";

const TransparentWebView = WebView as unknown as React.ComponentType<Record<string, unknown>>;

type SpicyLyricsViewProps = {
  demoLyrics?: LyricLineType[];
  demoLayout?: 'preview' | 'player';
  demoIsPlaying?: boolean;
  demoPlayback?: PreviewPlaybackAnchor;
  demoDurationMs?: number;
  tapToSeekEnabled: boolean;
  showTranslatedText?: boolean;
  previewPositionMs?: number | null;
  autoFollowEnabled?: boolean;
  resumeAutoFollowSignal?: number;
  selectedLineKeys?: Set<string>;
  onLinePress?: (line: LyricLineType) => void;
  onLineLongPress?: (line: LyricLineType) => void;
  onActiveLineChange?: (lineIndex: number) => void;
  onAutoFollowChange?: (enabled: boolean) => void;
  onCreditsTimestampPress?: (positionMs: number) => void;
  onUserInteraction?: () => void;
  fontScale?: number;
  landscapeMode?: boolean;
  active?: boolean;
};

const DEMO_METADATA: import("@/types/bridge").LyricsMetadata = {};
const WEB_LYRICS_HTML = SPICY_WEBVIEW_HTML;
const DEMO_LYRICS_HTML = WEB_LYRICS_HTML.replace('</style>', `
#SpicyLyricsPage { --ks-top-padding: 12px !important; --ks-font-size: 26px !important; --ks-line-height: 36px !important; }
#SpicyLyricsPage .LyricsContent { mask-image: none !important; -webkit-mask-image: none !important; }
.kinesync-amll-player { font-size: 25px !important; }
</style>`);

function serializeForInjection(payload: unknown) {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export const SpicyLyricsView = withLyricsPacketTransition(memo(function SpicyLyricsView({
  tapToSeekEnabled,
  showTranslatedText = true,
  demoLyrics,
  demoLayout = 'preview',
  demoIsPlaying,
  demoPlayback,
  demoDurationMs = 25000,
  previewPositionMs = null,
  autoFollowEnabled = true,
  resumeAutoFollowSignal = 0,
  selectedLineKeys,
  onLinePress,
  onLineLongPress,
  onActiveLineChange,
  onAutoFollowChange,
  onCreditsTimestampPress,
  onUserInteraction,
  fontScale = 1,
  landscapeMode = false,
  active = true,
}: SpicyLyricsViewProps) {
  const webViewRef = useRef<{
    injectJavaScript: (script: string) => void;
  } | null>(null);
  const appStateRef = useRef(AppState.currentState);
  const [webViewGeneration, setWebViewGeneration] = useState(0);
  const sourceKey = `${demoLyrics ? `demo-${demoLayout}` : 'live'}:${webViewGeneration}`;
  const currentSourceKey = useRef(sourceKey);
  currentSourceKey.current = sourceKey;
  const [readySourceKey, setReadySourceKey] = useState<string | null>(null);
  const ready = readySourceKey === sourceKey;
  const transition = useLyricsPacketTransition();
  const liveLyrics = usePlaybackStore((state) => demoLyrics ?? transition?.packet.lyrics ?? state.lyrics);
  const lyrics = demoLyrics ?? liveLyrics;
  const liveMetadata = usePlaybackStore((state) => demoLyrics ? DEMO_METADATA : transition?.packet.lyricsMetadata ?? state.lyricsMetadata);
  const lyricsMetadata = demoLyrics ? DEMO_METADATA : liveMetadata;
  const liveSource = usePlaybackStore((state) => demoLyrics ? "demo-syllable" : transition?.packet.lyricsSource ?? state.lyricsSource);
  const lyricsSource = demoLyrics ? "demo-syllable" : liveSource;
  const lyricsStatusMessage = usePlaybackStore((state) => demoLyrics ? "" : transition?.packet.lyricsStatusMessage ?? state.lyricsStatusMessage);
  const currentTrack = usePlaybackStore((state) => demoLyrics ? null : transition ? transition.packet.currentTrack : state.currentTrack);
  const songwriters = useMemo(
    () => lyricsMetadata.credits?.songwriters || [],
    [lyricsMetadata.credits?.songwriters],
  );
  const lastLyricEndTime = lyrics.length
    ? Number(lyrics[lyrics.length - 1]?.lineEndTime || 0)
    : 0;
  const lyricsTimingMode = useMemo(
    () => detectLyricsTimingMode(lyrics, lyricsSource),
    [lyrics, lyricsSource],
  );
  const preserveExactSpicySyllables = String(lyricsSource || "")
    .toLowerCase()
    .includes("spicy-lyrics-syllable");
  const anchorPositionMs = usePlaybackStore((state) => demoLyrics ? 0 : state.anchorPositionMs);
  const anchorMonotonicMs = usePlaybackStore((state) => demoLyrics ? 0 : state.anchorMonotonicMs);
  const isPlaying = usePlaybackStore((state) => demoLyrics ? false : state.isPlaying);

  const selectedKeyMap = useMemo(() => {
    const result: Record<string, boolean> = {};
    selectedLineKeys?.forEach((key) => {
      result[key] = true;
    });
    return result;
  }, [selectedLineKeys]);

  const inject = useCallback((payload: unknown) => {
    if (!ready) {
      return;
    }
    webViewRef.current?.injectJavaScript(
      `window.KineSyncLyrics && window.KineSyncLyrics.receive(${serializeForInjection(payload)}); true;`,
    );
  }, [ready]);

  const injectReady = useCallback(() => {
    if (ready) webViewRef.current?.injectJavaScript(
      'requestAnimationFrame(() => requestAnimationFrame(() => window.ReactNativeWebView?.postMessage(JSON.stringify({type:"lyricsPacketReady"})))); true;');
  }, [ready]);

  // iOS suspends the WebView process while the app is backgrounded. Its
  // animation loop can resume with a stale/blank layer, even though React
  // still considers the component mounted. Remount the native WebView on every
  // real background -> active transition. A generation-bound ready state keeps
  // late events from the suspended instance from affecting its replacement.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== "active") inject({ type: "visibility", active: false });
      if (nextState === "active" && previousState !== "active") {
        setWebViewGeneration((generation) => generation + 1);
      }
    });
    return () => subscription.remove();
  }, [inject]);

  useEffect(() => {
    if (!ready) {
      return;
    }
    inject({
      type: "setLyrics",
      lines: lyrics.map((line) =>
        toWebLine(line, preserveExactSpicySyllables),
      ),
      timingMode: lyricsTimingMode,
      emptyTitle: lyricsMetadata.instrumental
        ? "This song is an instrumental"
        : "No synced lyrics yet",
      emptySub: lyricsStatusMessage || `Source: ${lyricsSource || "unavailable"}`,
      songwriters,
      attribution: lyricsMetadata.attribution,
      lastLyricEndTime,
      spicyLyricsStartTime: lyrics.find((line) =>
        Number.isFinite(line.spicyLyricsStartTime),
      )?.spicyLyricsStartTime,
    });
    injectReady();
  }, [
    inject,
    injectReady,
    lastLyricEndTime,
    lyrics,
    lyricsMetadata.instrumental,
    lyricsMetadata.attribution,
    lyricsSource,
    lyricsStatusMessage,
    lyricsTimingMode,
    preserveExactSpicySyllables,
    ready,
    songwriters,
  ]);

  useEffect(() => {
    inject({
      type: "options",
      showTranslatedText,
      tapToSeekEnabled,
      landscapeMode,
      fontScale,
      selectedKeys: selectedKeyMap,
      autoFollowEnabled,
      resumeAutoFollowSignal,
    });
  }, [
    autoFollowEnabled,
    fontScale,
    inject,
    landscapeMode,
    resumeAutoFollowSignal,
    selectedKeyMap,
    showTranslatedText,
    tapToSeekEnabled,
  ]);

  useEffect(() => {
    const state = usePlaybackStore.getState();
    // Bridge events (ready/focus/preview changes) can arrive between server
    // anchors. Project that anchor before restarting the WebView's own clock.
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const anchor = demoPlayback ?? state;
    const currentPosition = anchor.anchorPositionMs +
      (anchor.isPlaying ? Math.max(0, now - anchor.anchorMonotonicMs) : 0);
    inject({
      type: "sync",
      active: active && appStateRef.current === "active",
      positionMs: previewPositionMs ?? currentPosition,
      previewPositionMs: demoLyrics ? null : previewPositionMs,
      isPlaying: demoLyrics ? active && (demoPlayback?.isPlaying ?? demoIsPlaying ?? true) && (!demoPlayback || previewPositionMs === null) : active && previewPositionMs === null ? isPlaying : false,
      durationMs: demoLyrics ? demoDurationMs : currentTrack?.durationMs ?? 0,
      // Demo clock ticks are ordinary anchors, not repeated seeks.
      force: !demoLyrics && previewPositionMs !== null,
    });
  }, [active, anchorMonotonicMs, anchorPositionMs, currentTrack?.id, currentTrack?.durationMs,
    inject, isPlaying, lyrics, demoLyrics, demoIsPlaying, demoPlayback, demoDurationMs, previewPositionMs, resumeAutoFollowSignal]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    if (currentSourceKey.current !== sourceKey) return;
    let payload: {
      type?: string;
      index?: number;
      enabled?: boolean;
      positionMs?: number;
      url?: string;
    } | null = null;
    try {
      payload = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object") {
      return;
    }
    if (payload.type === "lyricsPacketReady") {
      transition?.onReady();
      return;
    }
    if (payload.type === "attributionLink") {
      const attribution = usePlaybackStore.getState().lyricsMetadata.attribution;
      const allowed = [attribution?.maker?.url, attribution?.uploader?.url];
      if (payload.url && /^https:\/\//i.test(payload.url) && allowed.includes(payload.url)) {
        void Linking.openURL(payload.url).catch(() => {});
      }
      return;
    }
    if (payload.type === "ready") {
      setReadySourceKey(sourceKey);
      return;
    }
    if (payload.type === "activeLineChange") {
      onActiveLineChange?.(Number(payload.index ?? -1));
      return;
    }
    if (payload.type === "autoFollowChange") {
      onAutoFollowChange?.(Boolean(payload.enabled));
      return;
    }
    if (payload.type === "userInteraction") {
      onUserInteraction?.();
      return;
    }
    if (payload.type === "creditsPress") {
      const positionMs = Number(payload.positionMs ?? 0);
      if (Number.isFinite(positionMs) && positionMs >= 0) {
        onUserInteraction?.();
        onCreditsTimestampPress?.(positionMs);
      }
      return;
    }
    const index = Number(payload.index ?? -1);
    const line = Number.isInteger(index) ? lyrics[index] : undefined;
    if (!line) {
      return;
    }
    onUserInteraction?.();
    if (payload.type === "linePress") {
      onLinePress?.(line);
      return;
    }
    if (payload.type === "lineLongPress") {
      onLineLongPress?.(line);
    }
  }, [
    lyrics,
    onActiveLineChange,
    onAutoFollowChange,
    onCreditsTimestampPress,
    onLineLongPress,
    onLinePress,
    onUserInteraction,
    sourceKey,
    transition,
  ]);

  const handleLoadEnd = useCallback(() => {
    if (currentSourceKey.current === sourceKey) setReadySourceKey(sourceKey);
  }, [sourceKey]);

  return (
    <View style={styles.container}>
      <TransparentWebView
        key={`spicy-lyrics-${sourceKey}`}
        ref={webViewRef}
        source={demoLyrics && demoLayout === 'preview' ? DEMO_WEBVIEW_SOURCE : LIVE_WEBVIEW_SOURCE}
        originWhitelist={_stableOriginWhitelist1}
        javaScriptEnabled
        domStorageEnabled={false}
        cacheEnabled={false}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustContentInsets={false}
        textInteractionEnabled={false}
        androidLayerType={Platform.OS === "android" ? "hardware" : undefined}
        onMessage={handleMessage}
        onLoadEnd={handleLoadEnd}
        style={styles.webView}
        containerStyle={styles.webViewContainer}
      />
    </View>
  );
}));

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "transparent",
  },
  webView: {
    flex: 1,
    backgroundColor: "transparent",
  },
  webViewContainer: {
    flex: 1,
    backgroundColor: "transparent",
  },
});

// Static native props retain their identity across renders.
const _stableOriginWhitelist1 = ["*"] as const;
const LIVE_WEBVIEW_SOURCE = { html: WEB_LYRICS_HTML };
const DEMO_WEBVIEW_SOURCE = { html: DEMO_LYRICS_HTML };
