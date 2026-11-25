import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppRegistry, Platform } from 'react-native';
import { create } from 'zustand';

import {
  androidAutoLyricsChanged,
  androidAutoPlaybackChanged,
  makeAndroidAutoArtwork,
  makeAndroidAutoLyrics,
  makeAndroidAutoPlayback,
} from '@/lib/android-auto-snapshot';
import { installBackupTimers } from '@/lib/android-auto-timers';
import { usePlaybackStore } from '@/store/playback-store';

type TransportEvent = {
  command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek';
  positionMs?: number | null;
};

declare class AndroidAutoModule extends NativeModule<{
  onCarConnectionChange: (event: { connected: boolean }) => void;
  onTransportCommand: (event: TransportEvent) => void;
  onBackgroundTimer: (event: { id: number }) => void;
  onScreenChange: (event: { off: boolean }) => void;
}> {
  updatePlayback(json: string): void;
  updateLyrics(json: string): void;
  updateArtwork(uri: string): void;
  isCarConnected(): boolean;
  isScreenOff?(): boolean;
  startTimer(id: number, delayMs: number, repeat: boolean): void;
  consumeCarStart?(): boolean;
  moveAppToBack?(): void;
  stopTimer(id: number): void;
}

// Must match KEEP_ALIVE_TASK in KineSyncAndroidAutoModule.kt.
export const ANDROID_AUTO_KEEP_ALIVE_TASK = 'KineSyncAndroidAutoKeepAlive';

export const useAndroidAutoStore = create<{ carConnected: boolean }>(() => ({ carConnected: false }));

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
  const timers = installBackupTimers(globalThis as unknown as Parameters<typeof installBackupTimers>[0], native,
    isAndroidAutoConnected, () => screenOff, now);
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

/** The player screen registers the same handlers its own controls use. */
export function setAndroidAutoTransportHandler(handler: AndroidAutoTransportHandler) {
  transportHandler = handler;
  return () => {
    if (transportHandler === handler) transportHandler = null;
  };
}

function handleTransport(event: TransportEvent) {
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
  const publishLyrics = () => {
    module.updateLyrics(JSON.stringify(makeAndroidAutoLyrics(usePlaybackStore.getState())));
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

  // Lyrics first so the first playback snapshot already has its lines.
  publishLyrics();
  publishPlayback();
  publishArtwork();
  useAndroidAutoStore.setState({ carConnected: module.isCarConnected() });

  const unsubscribeStore = usePlaybackStore.subscribe((next, previous) => {
    if (androidAutoLyricsChanged(next, previous)) publishLyrics();
    if (androidAutoPlaybackChanged(next, previous)) publishPlayback();
    if (next.currentTrack !== previous.currentTrack || next.connectionStatus !== previous.connectionStatus || next.playbackMode !== previous.playbackMode) publishArtwork();
  });
  const connection = module.addListener('onCarConnectionChange', ({ connected }) => {
    useAndroidAutoStore.setState({ carConnected: Boolean(connected) });
    // Re-anchor native timing from the latest store state on (re)connect.
    if (connected) publishPlayback();
  });
  const transport = module.addListener('onTransportCommand', handleTransport);

  return () => {
    unsubscribeStore();
    connection.remove();
    transport.remove();
  };
}
