import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import Animated, { useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useLyricsPacketTransition, withLyricsPacketTransition } from '../lyrics-packet-transition';
import { usePlaybackStore } from '@/store/playback-store';
import { clampLyricsZoom, setLyricsZoom, useLyricsZoom } from '@/lib/lyrics-zoom';
import { detectLyricsTimingMode } from '@/lib/lyrics-timing';
import { getAutoScrollTargetRange, getBackgroundActiveLines, getLyricTimingIndex, getPlaybackWindowState } from '@/lib/lyrics-layout';
import type { LyricLine, LyricsMetadata } from '@/types/bridge';
import { buildNativeRows, nativeFollowIndex, type NativeLyricRow, type NativeLyricsStyle } from './native-lyrics-model';
import { NativeLyricRowView, type NativeReveal } from './native-lyric-row';
import { useNativeLyricsClock, type NativeClockAnchor } from './use-native-lyrics-clock';
import { NativeLyricsFontContext, useNativeLyricsFonts } from './native-lyrics-fonts';
import { initialScrollCommand, ReferenceScrollContext, ReferenceScrollView } from './reference-scroll';
import { AmllLayoutCell } from './amll-layout-cell';
import { createScrollTapGuard } from './scroll-tap-guard';
import type { PreviewPlaybackAnchor } from '../use-playback-timeline-clock';
import { buildNativeCueTimeline } from './native-cue-timeline';

export type NativeLyricsViewProps = {
  demoLyrics?: LyricLine[]; demoLayout?: 'preview' | 'player'; demoIsPlaying?: boolean;
  demoPlayback?: PreviewPlaybackAnchor; demoDurationMs?: number;
  tapToSeekEnabled: boolean; showTranslatedText?: boolean; previewPositionMs?: number | null;
  autoFollowEnabled?: boolean; resumeAutoFollowSignal?: number; selectedLineKeys?: Set<string>;
  onLinePress?: (line: LyricLine) => void; onLineLongPress?: (line: LyricLine) => void;
  onActiveLineChange?: (index: number) => void; onAutoFollowChange?: (enabled: boolean) => void;
  onCreditsTimestampPress?: (position: number) => void; onUserInteraction?: () => void;
  fontScale?: number; landscapeMode?: boolean; active?: boolean;
  /** Show these lyrics against the real song clock (Sync Studio preview). */
  overrideLyrics?: LyricLine[];
  /** Follow this clock instead of KineSync's playback. */
  clockAnchor?: NativeClockAnchor | null;
  /** Pinch to change the text size (off in the floating lyrics card). */
  pinchEnabled?: boolean;
};

const keyExtractor = (row: NativeLyricRow) => row.key;
const getItemType = (row: NativeLyricRow) => row.backgrounds.length ? 'background' : 'lead';
const maintainVisibleContentPosition = { disabled: true };
// Scrolled-away lyrics follow the song again after this long without scrolling.
export const FOLLOW_RESUME_IDLE_MS = 3_000;
const FOLLOW_SETTLE_CHECK_MS = 160;
// Live pinch re-layout: at most this often, and only for a visible size change.
const LIVE_ZOOM_INTERVAL_MS = 120;
const LIVE_ZOOM_STEP = 0.03;
const emptyMetadata: LyricsMetadata = {};

/** Experimental native host. Both list backends deliberately use identical rows and clocks for A/B profiling. */
export const NativeLyricsView = withLyricsPacketTransition(memo(function NativeLyricsView({
  style, list = 'flash', reveal = 'clip', demoLyrics, demoLayout = 'preview', demoIsPlaying, demoPlayback, demoDurationMs,
  tapToSeekEnabled, showTranslatedText = true, previewPositionMs = null, autoFollowEnabled = true,
  resumeAutoFollowSignal = 0, selectedLineKeys, onLinePress, onLineLongPress, onActiveLineChange,
  onAutoFollowChange, onCreditsTimestampPress, onUserInteraction, fontScale: baseFontScale = 1, landscapeMode = false, active = true,
  overrideLyrics, clockAnchor, pinchEnabled = true,
}: NativeLyricsViewProps & { style: NativeLyricsStyle; list?: 'flat' | 'flash'; reveal?: NativeReveal }) {
  const fonts = useNativeLyricsFonts();
  // Pinching the lyrics scales the text; the demo/preview keeps its size.
  const zoom = useLyricsZoom();
  const pinchable = !demoLyrics && pinchEnabled;
  const fontScale = baseFontScale * (pinchable ? zoom : 1);
  const transition = useLyricsPacketTransition();
  const lyrics = usePlaybackStore(state => demoLyrics ?? overrideLyrics ?? transition?.packet.lyrics ?? state.lyrics);
  const source = usePlaybackStore(state => demoLyrics ? 'demo-syllable' : overrideLyrics ? 'sync-studio' : transition?.packet.lyricsSource ?? state.lyricsSource);
  const metadata = usePlaybackStore(state => demoLyrics || overrideLyrics ? emptyMetadata : transition?.packet.lyricsMetadata ?? state.lyricsMetadata);
  const status = usePlaybackStore(state => demoLyrics || overrideLyrics ? '' : transition?.packet.lyricsStatusMessage ?? state.lyricsStatusMessage);
  const trackDuration = usePlaybackStore(state => demoLyrics || clockAnchor ? 0 : state.currentTrack?.durationMs ?? 0);
  const storePlaying = usePlaybackStore(state => demoLyrics ? demoPlayback?.isPlaying ?? demoIsPlaying ?? true : state.isPlaying);
  const playing = clockAnchor ? clockAnchor.playing : storePlaying;
  const duration = useMemo(() => demoLyrics && demoDurationMs ? demoDurationMs : Math.max(trackDuration, Math.max(1, ...lyrics.map(line => Math.max(line.lineEndTime,
    ...(line.backgroundSyllables ?? []).map(part => part.endTime),
    ...(line.spicyBackgrounds ?? []).map(block => block.lineEndTime)))) + 1000), [demoDurationMs, demoLyrics, lyrics, trackDuration]);
  const staticLyrics = useMemo(() => detectLyricsTimingMode(lyrics, source) === 'static', [lyrics, source]);
  const { position, running, seekVersion } = useNativeLyricsClock({ active: active && !staticLyrics, duration, preview: previewPositionMs, demo: !!demoLyrics, playing: demoIsPlaying, demoPlayback, anchor: clockAnchor });
  const hasDuet = useMemo(() => lyrics.some(line => landscapeMode ? !line.oppositeAligned : !!line.oppositeAligned), [landscapeMode, lyrics]);
  const rows = useMemo(() => buildNativeRows(lyrics, style, staticLyrics), [lyrics, staticLyrics, style]);
  const backgrounds = useMemo(() => getBackgroundActiveLines(lyrics), [lyrics]);
  const timing = useMemo(() => getLyricTimingIndex(lyrics), [lyrics]);
  const flashRef = useRef<FlashListRef<NativeLyricRow>>(null);
  const flatRef = useRef<FlatList<NativeLyricRow>>(null);
  const scrollCommand = useSharedValue(initialScrollCommand);
  const scrollState = useRef(initialScrollCommand);
  const scrollResidual = useSharedValue(0);
  const renderedScrollResidual = useSharedValue(0);
  const actualScrollOffset = useSharedValue(0);
  const freeScroll = useSharedValue(false);
  const referenceScroll = useMemo(() => ({ command: scrollCommand, residual: scrollResidual, renderedResidual: renderedScrollResidual,
    actualOffset: actualScrollOffset, spicy: style === 'spicy', free: freeScroll }), [actualScrollOffset, freeScroll, renderedScrollResidual, scrollCommand, scrollResidual, style]);
  const following = useRef(autoFollowEnabled);
  const currentPosition = useRef(0);
  const pendingScroll = useRef<{ index: number; animated: boolean } | null>(null);
  const lastScrollTarget = useRef('');
  const activeIndex = useRef(-2);
  const generation = useRef(0);
  const mounted = useRef(true);
  const latestLyrics = useRef(lyrics);
  latestLyrics.current = lyrics;
  const followControl = useRef({ enabled: autoFollowEnabled, signal: resumeAutoFollowSignal });
  const [window, setWindow] = useState(() => getPlaybackWindowState(0, lyrics, backgrounds, timing));
  const [viewportHeight, setViewportHeight] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const preview = !!demoLyrics && demoLayout === 'preview';
  const topPadding = preview ? 12 : landscapeMode ? 168 : 150;
  const contentStyle = useMemo(() => ({ paddingTop: topPadding, paddingBottom: Math.max(280, viewportHeight) }), [topPadding, viewportHeight]);
  const { cues, windows: cueWindows } = useMemo(() => buildNativeCueTimeline(lyrics, backgrounds, timing), [backgrounds, lyrics, timing]);
  // Compute discrete presentation state on the UI thread. Cells and their glyph
  // trees retain their identity when a cue advances, even if JS is busy.
  const presentationCue = useDerivedValue(() => {
    let low = 0;
    let high = cues.length;
    while (low < high) { const mid = (low + high) >>> 1; if (cues[mid] <= position.value) low = mid + 1; else high = mid; }
    return Math.max(0, low - 1);
  });

  const presentationWindow = useDerivedValue(() => cueWindows[presentationCue.value]);

  const followAnchor = preview ? 12 : style === 'amll' ? viewportHeight * 0.08 + 8 : landscapeMode ? 32 : 0;
  const scrollTo = useCallback((index: number, animated: boolean) => {
    index = nativeFollowIndex(rows, index, currentPosition.current);
    if (!following.current || !active || staticLyrics || index < 0 || index >= rows.length) return;
    const measured = list === 'flash' ? flashRef.current?.getLayout(index) : undefined;
    const target = `${index}:${landscapeMode}:${fontScale}:${showTranslatedText}:${viewportHeight}:${measured?.y}:${flashRef.current?.getFirstItemOffset()}`;
    if (target === lastScrollTarget.current) return;
    const anchor = preview ? 12 : style === 'amll' ? viewportHeight * 0.08 + 8 : landscapeMode ? 32 : 0;
    if (list === 'flash') {
      const host = flashRef.current;
      const layout = host?.getLayout(index);
      if (!host || !layout || !viewportHeight) { pendingScroll.current = { index, animated }; return; }
      pendingScroll.current = null;
      const offset = Math.max(0, layout.y + host.getFirstItemOffset() - anchor);
      const previous = scrollState.current;
      const oldOffset = previous.serial ? previous.offset : host.getAbsoluteLastScrollOffset();
      const command = { serial: previous.serial + 1, offset, delta: offset - oldOffset, index,
        firstVisible: host.getFirstVisibleIndex(), interval: index > 0 ? rows[index].lead.start - rows[index - 1].lead.start : 800,
        instant: !animated || !previous.serial,
        interlude: currentPosition.current > rows[index].lead.end, snap: true,
        geometry: style === 'amll' && animated && previous.snap && previous.index === index };
      scrollState.current = command;
      scrollCommand.value = command;
    } else flatRef.current?.scrollToIndex({ index, animated, viewPosition: 0, viewOffset: -anchor });
    lastScrollTarget.current = target;
  }, [active, fontScale, landscapeMode, list, preview, rows, scrollCommand, showTranslatedText, staticLyrics, style, viewportHeight]);
  const updateWindow = useCallback((time: number, token: number, seek = false) => {
    if (!mounted.current || token !== generation.current || latestLyrics.current !== lyrics || !active || AppState.currentState !== 'active') return;
    currentPosition.current = time;
    const next = getPlaybackWindowState(time, lyrics, backgrounds, timing);
    if (reveal !== 'canvas') setWindow(previous => previous.activeLineStartIndex === next.activeLineStartIndex &&
      previous.activeLineEndIndex === next.activeLineEndIndex && previous.visualActiveLineStartIndex === next.visualActiveLineStartIndex &&
      previous.visualActiveLineEndIndex === next.visualActiveLineEndIndex && previous.focusLineIndex === next.focusLineIndex &&
      previous.isLongPause === next.isLongPause && previous.pauseStartMs === next.pauseStartMs &&
      previous.pauseVisualDurationMs === next.pauseVisualDurationMs && previous.pauseBeforeIndex === next.pauseBeforeIndex &&
      previous.pauseAfterIndex === next.pauseAfterIndex ? previous : next);
    if (activeIndex.current !== next.activeLineStartIndex) {
      activeIndex.current = next.activeLineStartIndex;
      onActiveLineChange?.(next.activeLineStartIndex);
    }
    const range = getAutoScrollTargetRange(next, time, lyrics);
    if (seek) lastScrollTarget.current = '';
    if (range) scrollTo(range.startIndex, !seek);
  }, [active, backgrounds, lyrics, onActiveLineChange, reveal, scrollTo, timing]);
  const cueIdentity = useMemo(() => ({ lyrics, token: ++generation.current }), [lyrics]);
  const token = cueIdentity.token;
  useAnimatedReaction(() => {
    if (!running.value || staticLyrics) return null;
    return { index: presentationCue.value, token, seek: seekVersion.value };
  }, (cue, previous) => {
    // Cross to JS only at a semantic cue, never on scroll or every playback frame.
    if (cue !== null && (cue.index !== previous?.index || cue.token !== previous?.token || cue.seek !== previous?.seek))
      scheduleOnRN(updateWindow, position.value, token, previous !== null && cue.seek !== previous.seek);
  });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (staticLyrics && activeIndex.current !== -1) {
      activeIndex.current = -1;
      onActiveLineChange?.(-1);
    }
  }, [onActiveLineChange, staticLyrics]);
  useEffect(() => {
    const previous = followControl.current;
    if (previous.enabled !== autoFollowEnabled || previous.signal !== resumeAutoFollowSignal) {
      following.current = autoFollowEnabled;
      freeScroll.value = !autoFollowEnabled;
    }
    followControl.current = { enabled: autoFollowEnabled, signal: resumeAutoFollowSignal };
    lastScrollTarget.current = '';
    const current = getPlaybackWindowState(currentPosition.current, lyrics, backgrounds, timing);
    const range = getAutoScrollTargetRange(current, currentPosition.current, lyrics);
    if (following.current && range) scrollTo(range.startIndex, true);
  }, [autoFollowEnabled, backgrounds, freeScroll, lyrics, resumeAutoFollowSignal, scrollTo, timing]);
  // Scrolled away: follow the song again after a few idle seconds, or at once
  // when the playing line is scrolled back near its usual place.
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelResume = useCallback(() => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = null;
  }, []);
  useEffect(() => cancelResume, [cancelResume]);
  const resumeFollowing = useCallback(() => {
    cancelResume();
    if (following.current || !mounted.current) return;
    following.current = true;
    freeScroll.value = false;
    lastScrollTarget.current = '';
    onAutoFollowChange?.(true);
    const current = getPlaybackWindowState(currentPosition.current, lyrics, backgrounds, timing);
    const range = getAutoScrollTargetRange(current, currentPosition.current, lyrics);
    if (range) scrollTo(range.startIndex, true);
  }, [backgrounds, cancelResume, freeScroll, lyrics, onAutoFollowChange, scrollTo, timing]);
  const nearPlayingLine = useCallback(() => {
    const host = flashRef.current;
    if (list !== 'flash' || !host || !viewportHeight) return false;
    const current = getPlaybackWindowState(currentPosition.current, lyrics, backgrounds, timing);
    const range = getAutoScrollTargetRange(current, currentPosition.current, lyrics);
    const index = range ? nativeFollowIndex(rows, range.startIndex, currentPosition.current) : -1;
    const layout = index >= 0 ? host.getLayout(index) : undefined;
    if (!layout) return false;
    const target = Math.max(0, layout.y + host.getFirstItemOffset() - followAnchor);
    return Math.abs(host.getAbsoluteLastScrollOffset() - target) <= Math.max(72, viewportHeight * 0.12);
  }, [backgrounds, followAnchor, list, lyrics, rows, timing, viewportHeight]);
  const scheduleResume = useCallback((delay = FOLLOW_RESUME_IDLE_MS) => {
    cancelResume();
    if (following.current || staticLyrics) return;
    resumeTimer.current = setTimeout(() => {
      resumeTimer.current = null;
      if (nearPlayingLine() || delay === FOLLOW_RESUME_IDLE_MS) resumeFollowing();
      else scheduleResume();
    }, delay);
  }, [cancelResume, nearPlayingLine, resumeFollowing, staticLyrics]);
  const takeOwnership = useCallback(() => {
    following.current = false;
    freeScroll.value = true;
    scheduleResume();
    pendingScroll.current = null;
    lastScrollTarget.current = '';
    const command = { ...scrollState.current, offset: flashRef.current?.getAbsoluteLastScrollOffset() ?? 0,
      serial: scrollState.current.serial + 1, instant: true, snap: false };
    scrollState.current = command;
    scrollCommand.value = command;
    onAutoFollowChange?.(false);
    onUserInteraction?.();
  }, [freeScroll, onAutoFollowChange, onUserInteraction, scheduleResume, scrollCommand]);
  const tapGuard = useRef(createScrollTapGuard()).current;
  const scrollHandlers = useMemo(() => ({
    onScrollBeginDrag: () => { tapGuard.dragBegin(); takeOwnership(); cancelResume(); },
    // A fling may follow the release; check where the list settles shortly after.
    onScrollEndDrag: () => { tapGuard.dragEnd(); scheduleResume(FOLLOW_SETTLE_CHECK_MS); },
    onMomentumScrollBegin: () => { tapGuard.momentumBegin(); cancelResume(); },
    onMomentumScrollEnd: () => { tapGuard.momentumEnd(); scheduleResume(0); },
  }), [cancelResume, scheduleResume, tapGuard, takeOwnership]);
  const press = useCallback((row: NativeLyricRow) => {
    // Only a deliberate tap seeks; lifting a finger after scrolling does not.
    if (!tapGuard.allowsTap()) return;
    cancelResume();
    following.current = true;
    freeScroll.value = false;
    onAutoFollowChange?.(true);
    onUserInteraction?.();
    onLinePress?.(row.line);
  }, [cancelResume, freeScroll, onAutoFollowChange, onLinePress, onUserInteraction, tapGuard]);
  const longPress = useCallback((row: NativeLyricRow) => { onUserInteraction?.(); onLineLongPress?.(row.line); }, [onLineLongPress, onUserInteraction]);
  // While pinching, the rows re-lay out at the new size a few times a second
  // and a scale transform fills the frames in between, so text resizes live.
  const pinchScale = useSharedValue(1);
  const committedZoom = useSharedValue(zoom);
  const pinchStartZoom = useSharedValue(zoom);
  const pinchTarget = useSharedValue(zoom);
  const pinching = useSharedValue(false);
  const lastLiveZoomAt = useSharedValue(0);
  useEffect(() => {
    committedZoom.value = zoom;
    pinchScale.value = pinching.value ? pinchTarget.value / zoom : 1;
  }, [committedZoom, fontScale, pinchScale, pinchTarget, pinching, zoom]);
  const liveZoom = useCallback((value: number) => { setLyricsZoom(value, { persist: false }); }, []);
  const commitPinch = useCallback((value: number) => {
    const next = clampLyricsZoom(value);
    // Already laid out at this size by a live update: just drop the preview scale.
    if (next === committedZoom.value) pinchScale.value = 1;
    setLyricsZoom(next);
    // Follow the current line again so it stays in view at the new size.
    cancelResume();
    following.current = true;
    freeScroll.value = false;
    lastScrollTarget.current = '';
    onAutoFollowChange?.(true);
    onUserInteraction?.();
  }, [cancelResume, committedZoom, freeScroll, onAutoFollowChange, onUserInteraction, pinchScale]);
  const pinch = useMemo(() => Gesture.Pinch().enabled(pinchable)
    .onBegin(() => { pinchStartZoom.value = committedZoom.value; pinchTarget.value = committedZoom.value; pinching.value = true; })
    .onUpdate(event => {
      const target = clampLyricsZoom(pinchStartZoom.value * event.scale);
      pinchTarget.value = target;
      pinchScale.value = target / committedZoom.value;
      const now = Date.now();
      if (Math.abs(target - committedZoom.value) >= LIVE_ZOOM_STEP && now - lastLiveZoomAt.value >= LIVE_ZOOM_INTERVAL_MS) {
        lastLiveZoomAt.value = now;
        scheduleOnRN(liveZoom, target);
      }
    })
    .onEnd(() => { scheduleOnRN(commitPinch, pinchTarget.value); })
    .onFinalize(() => { pinching.value = false; if (pinchTarget.value === committedZoom.value) pinchScale.value = 1; }),
  [commitPinch, committedZoom, lastLiveZoomAt, liveZoom, pinchScale, pinchStartZoom, pinchTarget, pinchable, pinching]);
  const pinchStyle = useAnimatedStyle(() => ({ transform: [{ scale: pinchScale.value }] }));
  // Canvas presentation stays on the UI clock; background flow is permanent.
  const experimentalWindow = reveal === 'canvas' ? undefined : window;
  const renderItem = useCallback(({ item }: { item: NativeLyricRow }) => <NativeLyricRowView hasDuet={hasDuet} row={item} position={position} seekVersion={seekVersion}
    style={style} fontScale={fontScale} landscape={landscapeMode} preview={preview} playing={playing} viewportWidth={viewportWidth} referenceScroll={referenceScroll}
    presentationWindow={presentationWindow}
    active={!!experimentalWindow && item.index >= experimentalWindow.visualActiveLineStartIndex && item.index <= experimentalWindow.visualActiveLineEndIndex}
    distance={experimentalWindow ? Math.abs(item.index - Math.max(0, experimentalWindow.focusLineIndex)) : 0}
    selected={selectedLineKeys?.has(`${item.line.lineStartTime}-${item.line.lineEndTime}`) ?? false}
    staticLyrics={staticLyrics} showTranslation={showTranslatedText} reveal={reveal} tapToSeek={tapToSeekEnabled}
    onPress={press} onLongPress={longPress} />,
  [fontScale, hasDuet, landscapeMode, longPress, playing, position, press, preview, referenceScroll, reveal, selectedLineKeys, showTranslatedText, staticLyrics, style, viewportWidth,
    tapToSeekEnabled, presentationWindow, experimentalWindow, seekVersion]);
  const footer = useMemo(() => !metadata.credits?.songwriters?.length && !metadata.attribution ? null : <Pressable
    style={[styles.footer, landscapeMode && styles.rightFooter]} onPress={() => {
      onUserInteraction?.();
      onCreditsTimestampPress?.(Math.max(0, ...lyrics.map(line => line.lineEndTime)));
    }}>
    {!!metadata.credits?.songwriters?.length && <Text style={styles.credits}><Text style={styles.strong}>Written By: </Text>{metadata.credits.songwriters.join(', ')}</Text>}
    {!!metadata.attribution?.provider && <Text style={styles.credits}><Text style={styles.strong}>Provided By: </Text>{metadata.attribution.provider}</Text>}
    {metadata.attribution?.community && <Text style={styles.credits}>These lyrics have been provided by the Spicy Lyrics community</Text>}
    {[metadata.attribution?.maker, metadata.attribution?.uploader].map((profile, index) => profile?.username && <Pressable
      key={index} style={styles.profile}
      accessibilityRole={profile.url && /^https:\/\//i.test(profile.url) ? 'link' : 'text'}
      accessibilityLabel={`${index === 1 ? 'Uploaded' : 'Made'} by @${profile.username}`}
      onPress={event => {
        event.stopPropagation();
        if (profile.url && /^https:\/\//i.test(profile.url)) void Linking.openURL(profile.url).catch(() => {});
      }}>
      <Text style={styles.credits}><Text style={styles.strong}>{index === 1 ? 'Uploaded By: ' : 'Made By: '}</Text><Text style={profile.url && /^https:\/\//i.test(profile.url) ? styles.profileLink : undefined}>@{profile.username}</Text></Text>
      {!!profile.avatar && <Image source={{ uri: profile.avatar }} style={styles.avatar} accessibilityLabel={`${profile.username}'s avatar`} />}
    </Pressable>)}
  </Pressable>, [landscapeMode, lyrics, metadata, onCreditsTimestampPress, onUserInteraction]);
  const retryFlatScroll = useCallback(({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    if (!following.current) return;
    pendingScroll.current = { index, animated: false };
    flatRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
    // Retry only after new rows have laid out; no delayed retries can steal a user drag.
  }, []);
  const onContentSizeChange = useCallback(() => {
    transition?.onReady();
    if (pendingScroll.current && following.current) {
      const { index, animated } = pendingScroll.current;
      pendingScroll.current = null;
      lastScrollTarget.current = '';
      // A row measured after the cue still needs the requested animation.
      // Forcing an instant retry causes a cold-layout snap on the first song.
      scrollTo(index, animated);
    } else if (following.current) {
      const current = getPlaybackWindowState(currentPosition.current, lyrics, backgrounds, timing);
      const range = getAutoScrollTargetRange(current, currentPosition.current, lyrics);
      if (range) scrollTo(range.startIndex, true);
    }
  }, [backgrounds, lyrics, scrollTo, timing, transition]);
  if (!lyrics.length) return <View style={styles.empty} onLayout={transition?.onReady}><Text style={styles.title}>{metadata.instrumental ? 'This song is an instrumental' : 'No synced lyrics yet'}</Text><Text style={styles.credits}>{status || `Source: ${source || 'unavailable'}`}</Text></View>;
  return <View style={styles.root} onLayout={event => { setViewportHeight(event.nativeEvent.layout.height); setViewportWidth(event.nativeEvent.layout.width); }} testID={`native-${style}-${list}-${reveal}`}>
    <GestureDetector gesture={pinch}><Animated.View style={[styles.root, pinchStyle]}>
    <NativeLyricsFontContext.Provider value={fonts}><ReferenceScrollContext.Provider value={referenceScroll}>{list === 'flash'
      ? <FlashList ref={flashRef} data={rows} renderItem={renderItem} keyExtractor={keyExtractor} getItemType={getItemType}
          CellRendererComponent={style === 'amll' && !staticLyrics ? AmllLayoutCell : undefined}
          extraData={renderItem}
          drawDistance={420} renderScrollComponent={ReferenceScrollView} maintainVisibleContentPosition={maintainVisibleContentPosition} contentContainerStyle={contentStyle}
          onLoad={onContentSizeChange}
          onCommitLayoutEffect={onContentSizeChange}
          ListFooterComponent={footer} showsVerticalScrollIndicator={false} {...scrollHandlers}
          onTouchStart={takeOwnership} onContentSizeChange={onContentSizeChange} />
      : <FlatList ref={flatRef} data={rows} renderItem={renderItem} keyExtractor={keyExtractor} contentContainerStyle={contentStyle}
          CellRendererComponent={style === 'amll' && !staticLyrics ? AmllLayoutCell : undefined}
          extraData={renderItem}
          ListFooterComponent={footer} showsVerticalScrollIndicator={false} {...scrollHandlers}
          onTouchStart={takeOwnership} onScrollToIndexFailed={retryFlatScroll} onContentSizeChange={onContentSizeChange}
          initialNumToRender={8} maxToRenderPerBatch={6} windowSize={5} removeClippedSubviews={false} />}</ReferenceScrollContext.Provider></NativeLyricsFontContext.Provider>
    </Animated.View></GestureDetector>
  </View>;
}));

const styles = StyleSheet.create({
  root: { flex: 1 }, empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28 },
  title: { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center' },
  footer: { marginTop: 18, paddingTop: 18, paddingHorizontal: 28, paddingBottom: 32, width: '88%' },
  rightFooter: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  credits: { color: 'rgba(255,255,255,0.56)', fontSize: 13, lineHeight: 18, fontWeight: '600' },
  strong: { fontWeight: '800' }, profile: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  profileLink: { textDecorationLine: 'underline' },
  avatar: { width: 18, height: 18 },
});
