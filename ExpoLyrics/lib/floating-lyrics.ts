import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppRegistry, AppState, Platform } from 'react-native';
import { create } from 'zustand';

/**
 * Floating lyrics (Android): a bubble over other apps that opens a small card
 * with KineSync's own lyrics renderer. Off by default. Turned off, nothing
 * runs: no service, no notification, no window.
 */
export type FloatingLyricsMode = 'hidden' | 'bubble' | 'card';
type FloatingLyricsNativeState = { mode: FloatingLyricsMode; appVisible: boolean; controls?: boolean; fontScale?: number };

declare class FloatingLyricsModule extends NativeModule<{ onState: (state: FloatingLyricsNativeState) => void }> {
  canDrawOverlays(): boolean;
  openOverlaySettings(): boolean;
  start(): boolean;
  stop(): void;
  getState(): FloatingLyricsNativeState;
}

const native = Platform.OS === 'android'
  ? requireOptionalNativeModule<FloatingLyricsModule>('KineSyncFloatingLyrics')
  : null;

export const floatingLyricsSupported = Boolean(native);
/** The React component the card's native surface runs. */
export const FLOATING_LYRICS_COMPONENT = 'KineSyncFloatingLyrics';
const ENABLED_KEY = 'kinesync_floating_lyrics_enabled';
const DEFAULT_CARD_FONT_SCALE = 0.62;

export const useFloatingLyrics = create<{
  enabled: boolean;
  /** "Display over other apps" is allowed. */
  permitted: boolean;
  mode: FloatingLyricsMode;
  appVisible: boolean;
  /** Playback controls along the bottom of the card (toggled on the card). */
  controls: boolean;
  /** The card's lyrics text size (A− and A+ on the card). */
  fontScale: number;
}>(() => ({
  enabled: false,
  permitted: Boolean(native?.canDrawOverlays()),
  mode: 'hidden',
  appVisible: true,
  controls: false,
  fontScale: DEFAULT_CARD_FONT_SCALE,
}));

/** The card is open over another app: KineSync's own screen is hidden behind it. */
export const selectFloatingCardCovering = (state: { mode: FloatingLyricsMode; appVisible: boolean }) =>
  state.mode === 'card' && !state.appVisible;

let enabledChanged = false;
// Turned on but still waiting for "Display over other apps": start once it is allowed.
let awaitingPermission = false;

function startService() {
  if (!native) return false;
  const permitted = native.canDrawOverlays();
  useFloatingLyrics.setState({ permitted });
  return permitted && native.start();
}

export function setFloatingLyricsEnabled(enabled: boolean) {
  if (!native) return;
  enabledChanged = true;
  useFloatingLyrics.setState({ enabled });
  void AsyncStorage.setItem(ENABLED_KEY, enabled ? '1' : '0').catch(() => {});
  if (!enabled) {
    awaitingPermission = false;
    native.stop();
    useFloatingLyrics.setState({ mode: 'hidden', appVisible: true });
    return;
  }
  if (!startService()) {
    awaitingPermission = true;
    native.openOverlaySettings();
  }
}

export function openFloatingLyricsPermission() {
  awaitingPermission = true;
  native?.openOverlaySettings();
}

if (native) {
  native.addListener('onState', (state) => useFloatingLyrics.setState({ mode: state.mode, appVisible: state.appVisible, controls: Boolean(state.controls),
    fontScale: typeof state.fontScale === 'number' && Number.isFinite(state.fontScale) ? state.fontScale : DEFAULT_CARD_FONT_SCALE }));
  void AsyncStorage.getItem(ENABLED_KEY).then((value) => {
    if (enabledChanged || value !== '1') return;
    useFloatingLyrics.setState({ enabled: true });
    startService();
  }).catch(() => {});
  // Back from the permission screen (or any other app): pick up a new grant.
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    const permitted = native.canDrawOverlays();
    useFloatingLyrics.setState({ permitted });
    if (permitted && awaitingPermission && useFloatingLyrics.getState().enabled) {
      awaitingPermission = false;
      native.start();
    }
  });
  // Loaded only when the card first opens.
  AppRegistry.registerComponent(FLOATING_LYRICS_COMPONENT, () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/components/floating-lyrics/floating-lyrics-root').FloatingLyricsRoot);
}
