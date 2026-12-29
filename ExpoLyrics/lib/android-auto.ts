import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppRegistry, AppState, Platform } from 'react-native';
import { create } from 'zustand';

import {
  androidAutoLyricsChanged,
  androidAutoPlaybackChanged,
  makeAndroidAutoArtwork,
  makeAndroidAutoLyrics,
  makeAndroidAutoPlayback,
} from '@/lib/android-auto-snapshot';
import { carScreenTracker, installBackupTimers } from '@/lib/android-auto-timers';
import { prepareRustTrack } from '@/lib/rust-lyrics-preparation';
import { holdLinesUntilNext } from '@/lib/line-hold/hold-lines';
import { holdLrcRedLinesEnabled, onHoldLrcRedLinesChange } from '@/lib/line-hold/setting';
import { joinShortSyllablesInLyrics } from '@/lib/join-syllables/join';
import { isJoinIgnored, onJoinIgnoredChange } from '@/lib/join-syllables/ignored';
import { joinRuleNow, onJoinSyllableMinMsChange, onJoinSyllablesMsChange } from '@/lib/join-syllables/setting';
import { onTranslationWholeLineChange, translationWholeLineEnabled } from '@/lib/translation-line/setting';
import { getBilingualMode, loadBilingualMode, onBilingualModeChange } from '@/lib/script-display/setting';
import { convertScript, onScriptAnswers, scriptDisplayNow } from '@/lib/script-display/use-script-display';
import { usePlaybackStore } from '@/store/playback-store';

type TransportEvent = {
  command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek' | 'translate';
  positionMs?: number | null;
};

declare class AndroidAutoModule extends NativeModule<{
  onCarConnectionChange: (event: { connected: boolean }) => void;
  onCarScreenChange: (event: { showing: boolean }) => void;
  onTransportCommand: (event: TransportEvent) => void;
  onBackgroundTimer: (event: { id: number }) => void;
  onScreenChange: (event: { off: boolean }) => void;
}> {
  updatePlayback(json: string): void;
  updateLyrics(json: string): void;
  updateArtwork(uri: string): void;
  isCarConnected(): boolean;
  /** Missing on builds from before the car screen reported it: treated as showing. */
  isCarScreenShowing?(): boolean;
  isScreenOff?(): boolean;
  startTimer(id: number, delayMs: number, repeat: boolean): void;
  consumeCarStart?(): boolean;
  moveAppToBack?(): void;
  stopTimer(id: number): void;
}

// Must match KEEP_ALIVE_TASK in KineSyncAndroidAutoModule.kt.
export const ANDROID_AUTO_KEEP_ALIVE_TASK = 'KineSyncAndroidAutoKeepAlive';

/**
 * `carShowing`: the car display shows KineSync's lyrics, not another app
 * (Waze, say) in front of them. The phone shows its own lyrics while it does not.
 * `phoneCard`: the phone's "Lyrics are on the car screen" card is mounted
 * (components/lyrics/car-lyrics-placeholder.tsx), for the Android Auto status
 * in Settings, Advanced.
 */
export const useAndroidAutoStore = create<{ carConnected: boolean; carShowing: boolean; phoneCard: boolean }>(() => ({ carConnected: false, carShowing: false, phoneCard: false }));


export function isAndroidAutoConnected() {
  return useAndroidAutoStore.getState().carConnected;
}

const native = Platform.OS === 'android'
  ? requireOptionalNativeModule<AndroidAutoModule>('KineSyncAndroidAuto')
  : null;

// While Android Auto is connected, native holds this headless task open so
// React Native keeps running KineSync's JS timers (track detection, lyric
// fetch scheduling) with the phone UI in the background. It ends with the car.
if (native) {
  AppRegistry.registerHeadlessTask(ANDROID_AUTO_KEEP_ALIVE_TASK, () => () =>
    new Promise<void>((resolve) => {
      // Ask native directly: the connection event may not have reached JS yet.
      if (!native.isCarConnected()) {
        resolve();
        return;
      }
      const unsubscribe = useAndroidAutoStore.subscribe((state) => {
        if (state.carConnected || native.isCarConnected()) return;
        unsubscribe();
        resolve();
      });
    }));
}

// With a car connected, JS timers keep firing while the phone's screen is off
// (see lib/android-auto-timers.ts).
if (native && typeof native.startTimer === 'function') {
  // Native backups only while the phone screen is off (React Native's own timers
  // work while it is on); when it turns off, the timers still waiting get theirs.
  let screenOff = native.isScreenOff?.() ?? true;
  // KineSync in the background with the screen on (another app in front, or the
  // phone's Android Auto screen) can stop React Native's timers too: the app
  // draws no frames. Its timers (auto-translate's wait, lyric fetches) get
  // native backups then as well.
  let background = AppState.currentState !== 'active';
  const timers = installBackupTimers(globalThis as unknown as Parameters<typeof installBackupTimers>[0], native,
    isAndroidAutoConnected, () => screenOff || background, now);
  AppState.addEventListener('change', (state) => {
    background = state !== 'active';
    if (background) timers.screenTurnedOff();
  });
  native.addListener('onBackgroundTimer', ({ id }) => timers.fire(id));
  native.addListener('onScreenChange', ({ off }) => {
    screenOff = Boolean(off);
    if (screenOff) timers.screenTurnedOff();
  });
}

export type AndroidAutoTransportHandler = {
  togglePlayPause: () => void;
  skipNext: () => void;
  skipPrevious: () => void;
  seekTo: (positionMs: number) => void;
};

let transportHandler: AndroidAutoTransportHandler | null = null;
let translateHandler: (() => void) | null = null;

/** The car's translate button: the player screen registers its own translate button's handler. */
export function setAndroidAutoTranslateHandler(handler: () => void) {
  translateHandler = handler;
  return () => {
    if (translateHandler === handler) translateHandler = null;
  };
}

/** The player screen registers the same handlers its own controls use. */
export function setAndroidAutoTransportHandler(handler: AndroidAutoTransportHandler) {
  transportHandler = handler;
  return () => {
    if (transportHandler === handler) transportHandler = null;
  };
}

function handleTransport(event: TransportEvent) {
  if (event.command === 'translate') {
    translateHandler?.();
    return;
  }
  const handler = transportHandler;
  if (!handler) return;
  const { isPlaying } = usePlaybackStore.getState();
  switch (event.command) {
    case 'play':
      if (!isPlaying) handler.togglePlayPause();
      break;
    case 'pause':
      if (isPlaying) handler.togglePlayPause();
      break;
    case 'toggle':
      handler.togglePlayPause();
      break;
    case 'next':
      handler.skipNext();
      break;
    case 'previous':
      handler.skipPrevious();
      break;
    case 'seek':
      if (typeof event.positionMs === 'number' && Number.isFinite(event.positionMs)) {
        handler.seekTo(event.positionMs);
      }
      break;
  }
}

/** The words a car shows, to tell whether converted text changed. */
const scriptKey = (lyrics: ReturnType<typeof usePlaybackStore.getState>['lyrics']) =>
  lyrics.map((line) => [...(line.syllables ?? []), ...(line.backgroundSyllables ?? [])].map((syllable) => syllable.text).join('')).join('\n');

let rustGeneration = 0;
/** The Rust renderer's track packet for the car (lib/rust-lyrics-preparation.ts), or '' when it cannot be made. */
function carRustPacket(state: ReturnType<typeof usePlaybackStore.getState>, trackId: string) {
  try {
    // Not the phone's sideways layout: that puts ordinary lines on the right, as one
    // side of a duet. The car turns on its own compact layout (CarRustLyrics.kt).
    return prepareRustTrack(trackId, ++rustGeneration, state.lyrics, state.lyricsStyle === 'amll' ? 'amll' : 'spicy',
      1, false, state.showTranslatedText, null, null, translationWholeLineEnabled());
  } catch {
    return '';
  }
}

function now() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Mirrors KineSync's playback store into the Android Auto car screen
 * (modules/kinesync-android-auto): the lyrics when they change, and the
 * playback position whenever its anchor moves; the car screen runs the clock
 * between snapshots. Car buttons come back as transport commands.
 */
export function startAndroidAutoSync() {
  const module = native;
  if (!module) return () => {};

  const publishPlayback = () => {
    const snapshot = makeAndroidAutoPlayback(usePlaybackStore.getState(), now());
    module.updatePlayback(JSON.stringify(snapshot));
  };
  /** The converted text last sent to the car. */
  let publishedScript = '';
  /** The lyrics the car last asked to have converted, so each song is asked about once. */
  let converting: unknown = null;
  const publishLyrics = () => {
    const stored = usePlaybackStore.getState();
    // "Bilingual songs" (lib/script-display), as the phone shows them: the answers
    // known so far now, and the rest asked of Gemini (the car redraws when they come).
    const mode = getBilingualMode();
    if (isAndroidAutoConnected() && mode !== 'original' && converting !== stored.lyrics) {
      converting = stored.lyrics;
      void convertScript(stored.lyrics, mode, stored.currentTrack);
    }
    const scripted = scriptDisplayNow(stored.lyrics, mode);
    publishedScript = scriptKey(scripted);
    // "Join syllables less than" (lib/join-syllables) and "Hold lrc.red lines" (lib/line-hold), as the phone shows them.
    const joined = joinShortSyllablesInLyrics(scripted, isJoinIgnored(stored.currentTrack) ? 0 : joinRuleNow());
    const shown = holdLrcRedLinesEnabled() ? holdLinesUntilNext(joined, stored.lyricsSource) : joined;
    const state = shown === stored.lyrics ? stored : { ...stored, lyrics: shown };
    const lyrics = makeAndroidAutoLyrics(state);
    // While a car is connected the car draws the lines with the Rust renderer,
    // from the same track packet the phone's lyrics view prepares.
    const rust = isAndroidAutoConnected() && lyrics.timing === 'synced' ? carRustPacket(state, lyrics.trackId) : '';
    module.updateLyrics(JSON.stringify(rust ? { ...lyrics, rust } : lyrics));
  };

  let artwork: string | null = null;
  const publishArtwork = () => {
    const next = makeAndroidAutoArtwork(usePlaybackStore.getState());
    if (next === artwork) return;
    artwork = next;
    module.updateArtwork(next);
  };

  // Started by the car screen (CarPhoneApp.kt): go to the background so the phone
  // stays as it was. JS keeps running for the car while it is connected.
  if (module.consumeCarStart?.()) setTimeout(() => module.moveAppToBack?.(), 500);

  const connectedNow = module.isCarConnected();
  useAndroidAutoStore.setState({ carConnected: connectedNow, carShowing: module.isCarScreenShowing ? module.isCarScreenShowing() : connectedNow });
  const carScreen = carScreenTracker((carShowing) => useAndroidAutoStore.setState({ carShowing }));
  const screenChange = module.addListener('onCarScreenChange', ({ showing }) => carScreen.update(Boolean(showing)));
  // Lyrics first so the first playback snapshot already has its lines.
  publishLyrics();
  publishPlayback();
  publishArtwork();

  const unsubscribeStore = usePlaybackStore.subscribe((next, previous) => {
    if (androidAutoLyricsChanged(next, previous) || next.lyricsStyle !== previous.lyricsStyle) publishLyrics();
    if (androidAutoPlaybackChanged(next, previous)) publishPlayback();
    if (next.currentTrack !== previous.currentTrack || next.connectionStatus !== previous.connectionStatus || next.playbackMode !== previous.playbackMode) publishArtwork();
  });
  const connection = module.addListener('onCarConnectionChange', ({ connected }) => {
    useAndroidAutoStore.setState({ carConnected: Boolean(connected) });
    // Builds from before the car screen reported itself: showing whenever connected.
    if (!module.isCarScreenShowing) carScreen.update(Boolean(connected));
    // Re-send the lyrics (with the Rust packet now) and re-anchor native timing on (re)connect.
    if (connected) { publishLyrics(); publishPlayback(); }
  });
  const transport = module.addListener('onTransportCommand', handleTransport);
  const stopHoldWatch = onHoldLrcRedLinesChange(() => publishLyrics());
  const stopJoinWatch = onJoinSyllablesMsChange(() => publishLyrics());
  const stopJoinSyllableWatch = onJoinSyllableMinMsChange(() => publishLyrics());
  const stopJoinIgnoredWatch = onJoinIgnoredChange(() => publishLyrics());
  const stopTranslationLineWatch = onTranslationWholeLineChange(() => publishLyrics());
  const stopModeWatch = onBilingualModeChange(() => { converting = null; publishLyrics(); });
  // New answers (from the phone's lyrics or the car's own request): redraw only when the car's text changes.
  const stopAnswersWatch = onScriptAnswers(() => {
    const stored = usePlaybackStore.getState();
    if (scriptKey(scriptDisplayNow(stored.lyrics, getBilingualMode())) !== publishedScript) publishLyrics();
  });
  void loadBilingualMode().then(() => publishLyrics());

  return () => {
    unsubscribeStore();
    connection.remove();
    screenChange.remove();
    carScreen.stop();
    transport.remove();
    stopHoldWatch();
    stopJoinWatch();
    stopJoinSyllableWatch();
    stopJoinIgnoredWatch();
    stopTranslationLineWatch();
    stopModeWatch();
    stopAnswersWatch();
  };
}
