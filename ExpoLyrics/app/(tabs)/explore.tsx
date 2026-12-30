import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import { BlurView } from 'expo-blur';
import { PromotionalBackdrop } from '@/components/ui/promotional-backdrop';
import { cancelSpotifyLogin, useSpotifySessionStore } from '@/store/spotify-session-store';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { GestureHandlerRootView, ScrollView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';

import { bridgeClient } from '@/lib/bridge-client';
import { getBridgeSettings, saveBridgeSettings } from '@/lib/bridge-settings';
import {
  getMobileLyricsSettings,
  saveMobileLyricsSettings,
} from '@/lib/mobile-lyrics-settings';
import { getMobileMusixmatchTokenStatus } from '@/lib/mobile-musixmatch-token';
import { clearMobileLyricsCache } from '@/lib/mobile-lyrics-client';
import { usePlaybackStore } from '@/store/playback-store';
import type { ConnectionStatus } from '@/types/bridge';
import { requestShowOnboarding } from '@/providers/bridge-provider';
import { isValidBridgeKey, parseBridgeWebSocketUrl, readPairingCode } from '@/lib/network';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SpotifyLoginModal } from '@/components/spotify-login-modal';

import {
  isTrustedSpotifyWebViewMessageUrl,
  parseBrowserEvent,
} from '@/lib/spotify-browser';
import { requestOpenSpotifyBrowser, requestLogoutSpotifyBrowser, requestReloadSpotifyBrowser } from '@/components/lyrics/spotify-browser-fallback';
import { openNotificationAccessSettings, refreshNotificationAccess, spotifyAppSupported, usePhonePlaybackSource } from '@/lib/spotify-app';
import { floatingLyricsSupported, openFloatingLyricsPermission, setFloatingLyricsEnabled, useFloatingLyrics } from '@/lib/floating-lyrics';
import { MotionPressable as Pressable } from '@/components/ui/motion-pressable';
import { Design } from '@/constants/design';
import { TranslationLanguagePicker } from '@/components/lyrics/translation-language-picker';
import { joinIgnoreKey, setJoinIgnored, useJoinIgnoredSongs } from '@/lib/join-syllables/ignored';
import { clampSongTiming, setSongTiming, songTimingKey, useSongTimings } from '@/lib/song-timing';
import { useAndroidAutoStore } from '@/lib/android-auto';
import { clampJoinThreshold, setJoinSyllableMinMs, setJoinSyllablesMs, useJoinSyllableMinMs, useJoinSyllablesMs } from '@/lib/join-syllables/setting';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';

const settingsEntrance = FadeInDown.duration(320).reduceMotion(ReduceMotion.System);

type PlaybackMode = 'desktop' | 'mobile';

type FieldRowProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  secureTextEntry?: boolean;
};

type SettingSectionProps = {
  title: string;
  children: ReactNode;
  collapsible?: boolean;
};

function getConnectionTone(status: ConnectionStatus) {
  if (status === 'connected') {
    return {
      icon: 'checkmark-circle' as const,
      label: 'Connected',
      color: '#8FF0C4',
      tint: 'rgba(111,232,179,0.12)',
    };
  }

  if (status === 'connecting') {
    return {
      icon: 'sync-circle' as const,
      label: 'Connecting',
      color: '#FFD287',
      tint: 'rgba(255,210,135,0.12)',
    };
  }

  return {
    icon: 'alert-circle' as const,
    label: 'Disconnected',
    color: '#FF93A4',
    tint: 'rgba(255,147,164,0.12)',
  };
}

function sanitizeNumberInput(value: string, fallback = 0) {
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function SettingSection({ title, children, collapsible = false }: SettingSectionProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={styles.section}>
      <BlurView pointerEvents="none" intensity={24} tint="dark" style={StyleSheet.absoluteFill} />
      {collapsible ? (
        <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.sectionToggle}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color="#FFFFFF" />
        </Pressable>
      ) : <Text style={styles.sectionTitle}>{title}</Text>}
      {(!collapsible || expanded) && <Animated.View entering={collapsible ? settingsEntrance : undefined} style={styles.sectionBody}>{children}</Animated.View>}
    </View>
  );
}

function FieldRow({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  autoCapitalize = 'none',
  secureTextEntry = false,
}: FieldRowProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.fieldRow}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        style={[styles.input, focused && styles.inputFocused]}
        accessibilityLabel={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        keyboardType={keyboardType}
        placeholder={placeholder}
        placeholderTextColor="rgba(255,255,255,0.36)"
        selectionColor={Design.accent}
        secureTextEntry={secureTextEntry}
      />
    </View>
  );
}

/** This fork: the "Join syllables" settings (lib/join-syllables), applied with their button so typing does not redraw the lyrics. */
function JoinSyllablesSetting() {
  const savedWord = useJoinSyllablesMs();
  const savedSyllable = useJoinSyllableMinMs();
  const [wordText, setWordText] = useState('');
  const [syllableText, setSyllableText] = useState('');
  useEffect(() => { setWordText(savedWord ? String(savedWord) : ''); }, [savedWord]);
  useEffect(() => { setSyllableText(savedSyllable ? String(savedSyllable) : ''); }, [savedSyllable]);
  const word = clampJoinThreshold(wordText);
  const syllable = clampJoinThreshold(syllableText);
  const unchanged = word === savedWord && syllable === savedSyllable;
  const label = (wordMs: number, syllableMs: number, verb: string) =>
    wordMs && syllableMs ? `${verb} words under ${wordMs} ms and syllables under ${syllableMs} ms`
      : wordMs ? `${verb} words under ${wordMs} ms`
        : `${verb} syllables under ${syllableMs} ms`;
  return (
    <View>
      <FieldRow label="Join syllables less than (ms)" value={wordText} onChangeText={setWordText} placeholder="Off" keyboardType="numeric" />
      <Text style={styles.onboardingHint}>
        Auto-split words (common on lrc.red) can have syllables too short to light up cleanly. A word sung in less than this is shown whole, from its first start to its last end. Try 300. Empty or 0 is off.
      </Text>
      <FieldRow label="Also join if a syllable is under (ms)" value={syllableText} onChangeText={setSyllableText} placeholder="Off" keyboardType="numeric" />
      <Text style={styles.onboardingHint}>
        For longer words split unevenly. Syllables shorter than this join a neighbour in their word, and longer ones stay as they are: dis·gus·ting with "dis" and "gus" flashing by becomes disgus·ting, the long sung "ting" kept. Try 120. Empty or 0 is off.
      </Text>
      <Pressable
        style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
        accessibilityRole="button"
        accessibilityLabel="Apply syllable joining"
        disabled={unchanged}
        onPress={() => {
          setJoinSyllablesMs(word);
          setJoinSyllableMinMs(syllable);
          setWordText(word ? String(word) : '');
          setSyllableText(syllable ? String(syllable) : '');
        }}>
        <Ionicons name="git-merge-outline" size={17} color="#FFFFFF" />
        <Text style={styles.secondaryButtonText}>
          {unchanged
            ? (savedWord || savedSyllable ? label(savedWord, savedSyllable, 'Joining') : 'Syllables are not joined')
            : word || syllable ? label(word, syllable, 'Join') : 'Stop joining syllables'}
        </Text>
      </Pressable>
      <JoinIgnoredSongs />
    </View>
  );
}

/**
 * This fork: what the phone knows about Android Auto, to tell why the phone
 * does or does not show "Lyrics are on the car screen" (lib/android-auto.ts).
 */
function AndroidAutoStatus() {
  const { carConnected, carShowing, phoneCard } = useAndroidAutoStore();
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  return (
    <Text style={styles.onboardingHint} selectable>
      Android Auto status: car connected {yes(carConnected)}, car showing KineSync {yes(carShowing)}, phone card shown {yes(phoneCard)}.
    </Text>
  );
}

/** This fork: songs "Join syllables less than" leaves alone (lib/join-syllables/ignored.ts): the playing one, and the list. */
function JoinIgnoredSongs() {
  const track = usePlaybackStore(s => s.currentTrack);
  const ignored = useJoinIgnoredSongs();
  const key = joinIgnoreKey(track);
  const playingIgnored = Boolean(key) && ignored.some(song => song.key === key);
  return (
    <View style={styles.joinIgnored}>
      {key ? (
        <Pressable
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
          accessibilityRole="button"
          accessibilityLabel={playingIgnored ? 'Join syllables in this song again' : 'Ignore this song when joining syllables'}
          onPress={() => setJoinIgnored(track, !playingIgnored)}>
          <Ionicons name={playingIgnored ? 'git-merge-outline' : 'ban-outline'} size={17} color="#FFFFFF" />
          <Text style={styles.secondaryButtonText} numberOfLines={2}>
            {playingIgnored ? `Join syllables in “${track?.title}” again` : `Ignore for this song (“${track?.title}”)`}
          </Text>
        </Pressable>
      ) : null}
      {ignored.length ? (
        <>
          <Text style={styles.onboardingHint}>Songs whose syllables are left as they are:</Text>
          {ignored.map(song => (
            <View key={song.key} style={styles.joinIgnoredRow}>
              <Text style={styles.joinIgnoredName} numberOfLines={1}>{song.artist ? `${song.title} · ${song.artist}` : song.title}</Text>
              <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={`Join syllables in ${song.title} again`}
                onPress={() => setJoinIgnored(song, false)}>
                <Ionicons name="close-circle-outline" size={20} color={Design.muted} />
              </Pressable>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

/**
 * This fork: the playing song's own lyrics timing, used instead of Playback
 * Compensation while it plays (lib/song-timing.ts), and the songs that have one.
 */
function SongTimingSetting() {
  const track = usePlaybackStore(s => s.currentTrack);
  const globalMs = usePlaybackStore(s => s.playbackCompensationMs);
  const timings = useSongTimings();
  const key = songTimingKey(track);
  const own = key ? timings.find(song => song.key === key) : undefined;
  const [text, setText] = useState(own ? String(own.ms) : '');
  // Follow the playing song: its own timing, or empty when it has none.
  useEffect(() => { setText(own ? String(own.ms) : ''); }, [key, own?.ms]); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = text.trim() === '' || text.trim() === '-' ? null : Number(text);
  const valid = typed !== null && Number.isFinite(typed);
  const next = valid ? clampSongTiming(typed) : null;
  const ms = (value: number) => `${value > 0 ? '+' : ''}${value} ms`;
  return (
    <View style={styles.joinIgnored}>
      {key ? (
        <>
          <FieldRow label={`This song only (“${track?.title}”)`} value={text} onChangeText={setText}
            keyboardType="numeric" placeholder={`Uses Playback Compensation (${globalMs} ms)`} />
          <Text style={styles.onboardingHint}>
            For a song whose lyrics are timed early or late. Used instead of Playback Compensation whenever this song plays, on the phone and the car. Same numbers: positive moves the lyrics earlier.
          </Text>
          <Pressable
            style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
            accessibilityRole="button"
            accessibilityLabel="Apply this song's timing"
            disabled={!valid || next === own?.ms}
            onPress={() => { if (next !== null) { setSongTiming(track, next); setText(String(next)); } }}>
            <Ionicons name="musical-note-outline" size={17} color="#FFFFFF" />
            <Text style={styles.secondaryButtonText} numberOfLines={2}>
              {own && next === own.ms ? `“${track?.title}” uses ${ms(own.ms)}`
                : valid && next !== null ? `Use ${ms(next)} for this song` : 'Type a timing for this song'}
            </Text>
          </Pressable>
          {own ? (
            <Pressable
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
              accessibilityRole="button"
              accessibilityLabel="Use Playback Compensation for this song again"
              onPress={() => { setSongTiming(track, null); setText(''); }}>
              <Ionicons name="refresh-outline" size={17} color="#FFFFFF" />
              <Text style={styles.secondaryButtonText}>Use Playback Compensation for this song again</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <Text style={styles.onboardingHint}>Play a song to give it its own timing.</Text>
      )}
      {timings.length ? (
        <>
          <Text style={styles.onboardingHint}>Songs with their own timing:</Text>
          {timings.map(song => (
            <View key={song.key} style={styles.joinIgnoredRow}>
              <Text style={styles.joinIgnoredName} numberOfLines={1}>
                {song.artist ? `${song.title} · ${song.artist}` : song.title} ({ms(song.ms)})
              </Text>
              <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={`Use Playback Compensation for ${song.title} again`}
                onPress={() => setSongTiming(song, null)}>
                <Ionicons name="close-circle-outline" size={20} color={Design.muted} />
              </Pressable>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

const ONBOARDING_COMPLETED_KEY = 'kinesync_onboarding_completed';

async function resetOnboardingCompleted(): Promise<void> {
  try {
    await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'false');
  } catch {
    // Ignore storage errors
  }
}

const RustDiagnosticsSettings = __DEV__ ? function RustDiagnosticsSettings() {
  const showRustDebugOverlay = usePlaybackStore(s => s.showRustDebugOverlay);
  const setShowRustDebugOverlay = usePlaybackStore(s => s.setShowRustDebugOverlay);
  // Native JSX here lets Loom hoist templates outside the development guard.
  return <>
    <SettingSection title="Rust diagnostics">
      {createElement(View, { style: styles.sectionToggle },
        createElement(Text, { style: styles.fieldLabel }, 'Show Rust debug overlay'),
        createElement(Switch, {
          accessibilityLabel: 'Show Rust debug overlay',
          value: showRustDebugOverlay,
          onValueChange: setShowRustDebugOverlay,
          trackColor: _stableTrackColor1,
          thumbColor: '#FFFFFF',
        }),
      )}
      <Text style={styles.fieldLabel}>Show status, controls, stats and the FPS strip. Errors are also logged when hidden.</Text>
    </SettingSection>
    <View style={styles.divider} />
  </>;
} : null;

const timingStyles = __DEV__ ? StyleSheet.create({
  panel: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  title: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  line: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },
}) : null;

const useTimingDiagnostics = __DEV__ ? function useTimingDiagnostics() {
  const simulatedLatencyMs = usePlaybackStore((s) => s.simulatedLatencyMs ?? 0);
  const packetDropRate = usePlaybackStore((s) => s.packetDropRate ?? 0);
  const driftOffset = usePlaybackStore((s) => s.driftOffset);
  const setSimulatedLatencyMs = usePlaybackStore((s) => s.setSimulatedLatencyMs);
  const setPacketDropRate = usePlaybackStore((s) => s.setPacketDropRate);
  const [latencyInput, setLatencyInput] = useState(String(simulatedLatencyMs));
  const [dropRateInput, setDropRateInput] = useState(String(packetDropRate));
  const bridgeTiming = usePlaybackStore(s => s.bridgeTiming);

  return {
    apply() {
      const latency = Math.max(0, Math.round(sanitizeNumberInput(latencyInput, simulatedLatencyMs)));
      const dropRate = Math.max(0, Math.min(0.9, sanitizeNumberInput(dropRateInput, packetDropRate)));
      setSimulatedLatencyMs?.(latency);
      setPacketDropRate?.(dropRate);
      setLatencyInput(String(latency));
      setDropRateInput(String(dropRate));
    },
    // Keep this native tree inside the guarded function, not a hoisted Loom template.
    panel: createElement(View, { style: timingStyles?.panel },
      createElement(Text, { style: timingStyles?.title }, 'Bridge timing (live)'),
      createElement(Text, { style: timingStyles?.line },
        'Pipeline: ', Math.max(0, Number(bridgeTiming.measuredPipelineMs || 0)), ' ms'),
      createElement(Text, { style: timingStyles?.line },
        'Forward bias: ', Math.max(0, Number(bridgeTiming.estimatedForwardBiasMs || 0)), ' ms'),
      createElement(Text, { style: timingStyles?.line },
        'Native extrapolation: ', bridgeTiming.nativeExtrapolationEnabled ? 'yes' : 'no'),
      createElement(Text, { style: timingStyles?.line },
        'Raw GSMTC position: ', Math.max(0, Number(bridgeTiming.lastRawGsmtcPositionMs || 0)), ' ms'),
      createElement(Text, { style: timingStyles?.line },
        'Bridge projected: ', Math.max(0, Number(bridgeTiming.projectedPositionMs || 0)), ' ms'),
      createElement(Text, { style: timingStyles?.line },
        'Phone network latency: ', Math.max(0, Number(driftOffset || 0)), ' ms'),
    ),
    fields: <>
      <FieldRow
        label="Simulated Latency"
        value={latencyInput}
        onChangeText={setLatencyInput}
        keyboardType="numeric"
        placeholder="0"
      />
      <FieldRow
        label="Packet Drop Rate"
        value={dropRateInput}
        onChangeText={setDropRateInput}
        keyboardType="decimal-pad"
        placeholder="0"
      />
    </>,
  };
} : () => null;

const useSpotifyTokenOverride = __DEV__ ? function useSpotifyTokenOverride() {
  const [spotifyTokenInput, setSpotifyTokenInput] = useState('');
  return {
    spotifyTokenInput, setSpotifyTokenInput,
    field: <FieldRow
      label="Spotify Bearer Token"
      value={spotifyTokenInput}
      onChangeText={setSpotifyTokenInput}
      placeholder="Auto-filled from Spotify browser"
      secureTextEntry
    />,
  };
} : () => ({ spotifyTokenInput: undefined, setSpotifyTokenInput: undefined, field: null });

export default function BridgeSettingsScreen() {
  const router = useRouter();
  const showSpotifyStatusBar = usePlaybackStore(s => s.showSpotifyStatusBar);
  const setShowSpotifyStatusBar = usePlaybackStore(s => s.setShowSpotifyStatusBar);
  const showTranslatedText = usePlaybackStore(s => s.showTranslatedText);
  const setShowTranslatedText = usePlaybackStore(s => s.setShowTranslatedText);
  const translationLanguage = usePlaybackStore(s => s.translationLanguage);
  const setTranslationLanguage = usePlaybackStore(s => s.setTranslationLanguage);
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false);
  const { action } = useLocalSearchParams<{ action?: string }>();
  const serverUrl = usePlaybackStore((s) => s.serverUrl);
  const handshakeKey = usePlaybackStore((s) => s.handshakeKey);
  const setServerUrl = usePlaybackStore((s) => s.setServerUrl);
  const setHandshakeKey = usePlaybackStore((s) => s.setHandshakeKey);
  const setPlaybackModeStore = usePlaybackStore((s) => s.setPlaybackMode);
  const connectionStatus = usePlaybackStore((s) => s.connectionStatus);
  const playbackCompensationMs = usePlaybackStore((s) => s.playbackCompensationMs);
  const bridgeTiming = usePlaybackStore((s) => s.bridgeTiming);
  const timingDiagnostics = useTimingDiagnostics();
  const setPlaybackCompensationMs = usePlaybackStore((s) => s.setPlaybackCompensationMs);
  const [urlInput, setUrlInput] = useState(serverUrl);
  const [keyInput, setKeyInput] = useState(handshakeKey);
  const [compensationInput, setCompensationInput] = useState(String(playbackCompensationMs));
  const { spotifyTokenInput, setSpotifyTokenInput, field: spotifyTokenField } = useSpotifyTokenOverride();
  const [musixmatchTokenInput, setMusixmatchTokenInput] = useState('');
  const [musixmatchTokenStatus, setMusixmatchTokenStatus] = useState(
    'Musixmatch connects automatically',
  );
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [mobileLyricsError, setMobileLyricsError] = useState('');
  const [mobileLyricsSaved, setMobileLyricsSaved] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(
    serverUrl ? 'desktop' : 'mobile',
  );
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState('');
  const [bridgeSaveError, setBridgeSaveError] = useState('');
  const [loginOpen, setLoginOpen] = useState(false);
  const spotifyLogoutFailed = useSpotifySessionStore(s => s.cleanupFailed);
  const spotifySignedIn = useSpotifySessionStore((s) => s.signedIn);
  const phoneSource = usePhonePlaybackSource((s) => s.source);
  const setPhoneSource = usePhonePlaybackSource((s) => s.setSource);
  const notificationAccess = usePhonePlaybackSource((s) => s.notificationAccess);
  const followSpotifyApp = spotifyAppSupported && phoneSource === 'spotify-app';
  const floatingLyricsEnabled = useFloatingLyrics((state) => state.enabled);
  const floatingLyricsPermitted = useFloatingLyrics((state) => state.permitted);
  const setSpotifySignedIn = useSpotifySessionStore((s) => s.setSignedIn);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const scanHandledRef = useRef(false);
  const connectionTone = useMemo(
    () => playbackMode === 'mobile'
      ? {
          icon: 'phone-portrait' as const,
          label: 'Mobile-Only',
          color: '#8FF0C4',
          tint: 'rgba(111,232,179,0.12)',
        }
      : getConnectionTone(connectionStatus),
    [connectionStatus, playbackMode],
  );

  useEffect(() => {
    let mounted = true;
    void getBridgeSettings().then((settings) => {
      if (mounted) {
        setPlaybackMode(settings.playbackMode);
        setPlaybackModeStore(settings.playbackMode);
        setUrlInput(settings.serverUrl);
        setKeyInput(settings.handshakeKey);
      }
    });
    return () => {
      mounted = false;
    };
  }, [setPlaybackModeStore]);

  const selectPlaybackMode = useCallback(
    (mode: PlaybackMode) => {
      setPlaybackMode(mode);
      setPlaybackModeStore(mode);
      if (mode === 'mobile') {
        bridgeClient.disconnect();
        // Keep the bridge credentials so switching modes is reversible.
        void saveBridgeSettings({ playbackMode: 'mobile' });
        return;
      }
      void saveBridgeSettings({ playbackMode: 'desktop' });
      const bridgeUrl = parseBridgeWebSocketUrl(urlInput);
      const bridgeKey = keyInput.trim();
      if (bridgeUrl && isValidBridgeKey(bridgeKey)) {
        setServerUrl(bridgeUrl);
        setHandshakeKey(bridgeKey);
        bridgeClient.reconnectNow();
      }
    },
    [keyInput, setHandshakeKey, setPlaybackModeStore, setServerUrl, urlInput],
  );

  /**
   * The URL field also takes the Desktop Bridge's whole pairing code (shown
   * under its QR code as text): it fills in the address and the key at once.
   */
  const changeUrlInput = useCallback((text: string) => {
    const code = readPairingCode(text);
    if (!code) { setUrlInput(text); return; }
    if (!code.ok) { setUrlInput(text); setBridgeSaveError(code.reason); return; }
    setUrlInput(code.url);
    setKeyInput(code.key);
    setBridgeSaveError('');
  }, []);

  const saveAndReconnect = useCallback(async () => {
    const url = parseBridgeWebSocketUrl(urlInput);
    const key = keyInput.trim();
    if (!url || !isValidBridgeKey(key)) {
      setBridgeSaveError(
        !url
          ? 'Enter a valid private ws:// or public wss:// bridge URL.'
          : 'Use the current pairing key from DesktopBridge (at least 16 characters).',
      );
      return;
    }
    setBridgeSaveError('');
    try {
      const saved = await saveBridgeSettings({
        serverUrl: url,
        handshakeKey: key,
        playbackMode: 'desktop',
      });
      setUrlInput(saved.serverUrl);
      setKeyInput(saved.handshakeKey);
      setServerUrl(saved.serverUrl);
      setHandshakeKey(saved.handshakeKey);
      setPlaybackMode('desktop');
      setPlaybackModeStore('desktop');
      bridgeClient.reconnectNow();
    } catch {
      setBridgeSaveError('Couldn’t save bridge settings. Try again.');
    }
  }, [keyInput, setHandshakeKey, setPlaybackModeStore, setServerUrl, urlInput]);
  useEffect(() => {
    let mounted = true;
    void getMobileLyricsSettings().then((settings) => {
      if (!mounted) {
        return;
      }
      if (__DEV__) setSpotifyTokenInput?.(settings.spotifyWebToken);
      setMusixmatchTokenInput(settings.musixmatchUserToken);
      const status = getMobileMusixmatchTokenStatus();
      setMusixmatchTokenStatus(
        status.manualOverrideConfigured
          ? 'Using your Musixmatch token'
          : status.automaticConfigured
            ? 'Musixmatch connected'
            : 'Musixmatch connects automatically',
      );
      setGeminiKeyInput(settings.geminiApiKey);
    });
    return () => {
      mounted = false;
    };
  }, [setSpotifyTokenInput]);

  const saveMobileLyricsApiSettings = useCallback(() => {
    setMobileLyricsError('');
    setMobileLyricsSaved(false);
    void saveMobileLyricsSettings({
      ...(__DEV__ ? { spotifyWebToken: spotifyTokenInput, spotifyWebTokenExpiresAt: 0 } : {}),
      musixmatchUserToken: musixmatchTokenInput,
      geminiApiKey: geminiKeyInput,
    }).then((settings) => {
      // A new token gets a fresh start: forget earlier rejections and cooldowns.
      clearMobileLyricsCache();
      if (__DEV__) setSpotifyTokenInput?.(settings.spotifyWebToken);
      setMusixmatchTokenInput(settings.musixmatchUserToken);
      const status = getMobileMusixmatchTokenStatus();
      setMusixmatchTokenStatus(
        status.manualOverrideConfigured
          ? 'Using your Musixmatch token'
          : status.automaticConfigured
            ? 'Musixmatch connected'
            : 'Musixmatch connects automatically',
      );
      setGeminiKeyInput(settings.geminiApiKey);
      clearMobileLyricsCache();
      if (settings.persistence === 'memory') {
        setMobileLyricsError('Couldn’t save API settings. Try again.');
        return;
      }
      setMobileLyricsSaved(true);
      setTimeout(() => setMobileLyricsSaved(false), 1800);
    }).catch(() => setMobileLyricsError('Couldn’t save API settings. Try again.'));
  }, [geminiKeyInput, musixmatchTokenInput, spotifyTokenInput, setSpotifyTokenInput]);

  const handleBarcodeScanned = useCallback(
    ({ data }: { data: string }) => {
      if (scanHandledRef.current) return;
      try {
        const code = readPairingCode(data);
        // A KineSync code that cannot be used says why, at once.
        if (code && !code.ok) { setScanError(code.reason); return; }
        const bridgeUrl = code?.ok ? code.url : null;
        const bridgeKey = code?.ok ? code.key : '';
        if (bridgeUrl && isValidBridgeKey(bridgeKey)) {
          scanHandledRef.current = true;
          setScanError('');
          setBridgeSaveError('');
          void saveBridgeSettings({
            serverUrl: bridgeUrl,
            handshakeKey: bridgeKey,
            playbackMode: 'desktop',
          }).then((saved) => {
            setUrlInput(saved.serverUrl);
            setKeyInput(saved.handshakeKey);
            setServerUrl(saved.serverUrl);
            setHandshakeKey(saved.handshakeKey);
            setPlaybackMode('desktop');
            setPlaybackModeStore('desktop');
            setScannerOpen(false);
            bridgeClient.reconnectNow();
          }).catch(() => {
            scanHandledRef.current = false;
            setBridgeSaveError('Couldn’t save bridge settings. Try again.');
          });
          return;
        }
      } catch {
        // Keep scanning until a valid bridge payload is found.
      }
      setScanError('No valid KineSync QR code found');
    },
    [setHandshakeKey, setPlaybackModeStore, setServerUrl],
  );

  const openScanner = useCallback(async () => {
    scanHandledRef.current = false;
    setScanError('');
    if (cameraPermission?.granted === true) {
      setScannerOpen(true);
      return;
    }
    const { status } = await requestCameraPermission();
    if (status === 'granted') {
      setScannerOpen(true);
    } else {
      setScanError('Camera permission required to scan QR codes');
    }
  }, [cameraPermission?.granted, requestCameraPermission]);

  useEffect(() => {
    if (!action) return;
    router.setParams({ action: undefined });
    if (action === 'login' && !useSpotifySessionStore.getState().signedIn) setLoginOpen(true);
    if (action === 'desktop') void selectPlaybackMode('desktop');
    if (action === 'scan') void openScanner();
  }, [action, openScanner, router, selectPlaybackMode]);

  const closeSpotifyLogin = useCallback(() => {
    if (cancelSpotifyLogin()) setLoginOpen(false);
  }, []);
  useEffect(() => {
    if (spotifySignedIn) closeSpotifyLogin();
  }, [closeSpotifyLogin, spotifySignedIn]);

  const completeSpotifySignIn = useCallback(() => {
    if (useSpotifySessionStore.getState().loginCommitting) return;
    setSpotifySignedIn(true);
    setLoginOpen(false);
    requestReloadSpotifyBrowser();
  }, [setSpotifySignedIn]);

  const returnToLyrics = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/');
  }, [router]);

  const applyBridgeTimingRecommendation = useCallback(() => {
    const recommended = Math.max(
      0,
      Math.round(Number(bridgeTiming.recommendedPhoneCompensationMs || 0)),
    );
    setPlaybackCompensationMs(recommended);
    setCompensationInput(String(recommended));
  }, [bridgeTiming.recommendedPhoneCompensationMs, setPlaybackCompensationMs]);

  const applyPlaybackTiming = useCallback(() => {
    const compensation = Math.round(sanitizeNumberInput(compensationInput, playbackCompensationMs));
    setPlaybackCompensationMs(compensation);
    setCompensationInput(String(compensation));
    if (__DEV__) timingDiagnostics?.apply();
  }, [compensationInput, playbackCompensationMs, setPlaybackCompensationMs, timingDiagnostics]);

  const handleShowOnboarding = useCallback(async () => {
    await resetOnboardingCompleted();
    requestShowOnboarding();
  }, []);

  return (
    <View style={styles.screen}>
      <PromotionalBackdrop />

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          style={styles.keyboardAvoider}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <View style={styles.header}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to lyrics"
                hitSlop={10}
                style={({ pressed }) => [
                  styles.backButton,
                  pressed && styles.buttonPressed,
                ]}
                onPress={returnToLyrics}>
                <Ionicons name="chevron-back" size={23} color="#FFFFFF" />
              </Pressable>
              <View style={styles.headerCopy}>
                <Text style={styles.title}>Settings</Text>
              </View>
              <Image source={require('@/assets/images/R.png')} style={styles.headerLogo} accessibilityLabel="KineSync" />
            </View>
            <View style={styles.summary}>
              <View
                style={[
                  styles.statusChip,
                  { backgroundColor: connectionTone.tint },
                ]}>
                <Ionicons
                  name={connectionTone.icon}
                  size={17}
                  color={connectionTone.color}
                />
                <Text style={[styles.statusText, { color: connectionTone.color }]}>
                  {connectionTone.label}
                </Text>
              </View>
            </View>

            <Animated.View entering={settingsEntrance} style={styles.card}>
              <SettingSection title="Playback source">
                <View style={styles.modeChoices} accessibilityRole="radiogroup" accessibilityLabel="Playback source">
                  <Pressable
                    accessibilityRole="radio"
                    aria-checked={playbackMode === 'desktop'}
                    accessibilityState={{ checked: playbackMode === 'desktop' }}
                    style={({ pressed }) => [
                      styles.modeChoice,
                      playbackMode === 'desktop' && styles.modeChoiceActive,
                      pressed && styles.buttonPressed,
                    ]}
                    onPress={() => selectPlaybackMode('desktop')}>
                    <Ionicons name="desktop-outline" size={20} color="#FFFFFF" />
                    <View style={styles.modeChoiceCopy}>
                      <Text style={styles.modeChoiceTitle}>Desktop Bridge</Text>
                      <Text style={styles.modeChoiceHint}>Best sync; requires the bridge app.</Text>
                    </View>
                    <Ionicons name={playbackMode === 'desktop' ? 'checkmark-circle' : 'ellipse-outline'} size={21} color={playbackMode === 'desktop' ? Design.accent : Design.muted} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel="Mobile-Only"
                    aria-checked={playbackMode === 'mobile'}
                    accessibilityState={{ checked: playbackMode === 'mobile' }}
                    style={({ pressed }) => [
                      styles.modeChoice,
                      playbackMode === 'mobile' && styles.modeChoiceActive,
                      pressed && styles.buttonPressed,
                    ]}
                    onPress={() => selectPlaybackMode('mobile')}>
                    <Ionicons name="phone-portrait-outline" size={20} color="#FFFFFF" />
                    <View style={styles.modeChoiceCopy}>
                      <Text style={styles.modeChoiceTitle}>Mobile-Only</Text>
                      <Text style={styles.modeChoiceHint}>Play Spotify inside KineSync.</Text>
                    </View>
                    <Ionicons name={playbackMode === 'mobile' ? 'checkmark-circle' : 'ellipse-outline'} size={21} color={playbackMode === 'mobile' ? Design.accent : Design.muted} />
                  </Pressable>
                </View>
              </SettingSection>

              <View style={styles.divider} />

              {playbackMode === 'desktop' ? <SettingSection title="Desktop Bridge">
                <FieldRow
                  label="WebSocket URL"
                  value={urlInput}
                  onChangeText={changeUrlInput}
                  placeholder="ws://192.168.x.x:3001, or paste the pairing code"
                />
                <FieldRow
                  label="Handshake Key"
                  value={keyInput}
                  onChangeText={setKeyInput}
                  placeholder="Scan the pairing QR, or copy Key from the PC"
                />
                <Pressable
                  style={({ pressed }) => [
                    styles.primaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={saveAndReconnect}>
                  <Ionicons name="checkmark" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>Save and reconnect</Text>
                </Pressable>
                {bridgeSaveError ? (
                  <Text style={styles.validationError}>{bridgeSaveError}</Text>
                ) : null}
                <Pressable
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
                  onPress={openScanner}>
                  <Ionicons name="qr-code-outline" size={17} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>Scan QR code</Text>
                </Pressable>
              </SettingSection> : null}

              {playbackMode === 'desktop' ? <View style={styles.divider} /> : null}

              {playbackMode === 'mobile' ? <SettingSection title="Mobile-Only">
                {spotifyAppSupported ? (
                  <View style={styles.modeChoices} accessibilityRole="radiogroup" accessibilityLabel="Follow Spotify playback from">
                    {([
                      ['spotify-app', 'musical-notes-outline', 'Spotify app', 'Follows the Spotify app. Uses less memory.'],
                      ['browser', 'globe-outline', 'Built-in player', 'Play Spotify inside KineSync.'],
                    ] as const).map(([source, icon, title, hint]) => (
                      <Pressable
                        key={source}
                        accessibilityRole="radio"
                        aria-checked={phoneSource === source}
                        accessibilityState={{ checked: phoneSource === source }}
                        style={({ pressed }) => [
                          styles.modeChoice,
                          phoneSource === source && styles.modeChoiceActive,
                          pressed && styles.buttonPressed,
                        ]}
                        onPress={() => {
                          setPhoneSource(source);
                          refreshNotificationAccess();
                          usePlaybackStore.getState().clearLyrics();
                          usePlaybackStore.setState({ currentTrack: null, isPlaying: false });
                        }}>
                        <Ionicons name={icon} size={20} color="#FFFFFF" />
                        <View style={styles.modeChoiceCopy}>
                          <Text style={styles.modeChoiceTitle}>{title}</Text>
                          <Text style={styles.modeChoiceHint}>{hint}</Text>
                        </View>
                        <Ionicons name={phoneSource === source ? 'checkmark-circle' : 'ellipse-outline'} size={21} color={phoneSource === source ? Design.accent : Design.muted} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {followSpotifyApp && !notificationAccess ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.primaryButton, pressed && styles.buttonPressed]}
                      onPress={openNotificationAccessSettings}>
                      <Ionicons name="notifications-outline" size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>Allow notification access</Text>
                    </Pressable>
                    <Text style={styles.fieldLabel}>
                      Android only shares what Spotify is playing with apps that have notification access. KineSync uses it to read Spotify&apos;s playback controls, not your notifications.
                    </Text>
                  </>
                ) : null}
                {followSpotifyApp ? (
                  <Text style={styles.fieldLabel}>
                    Play music in the Spotify app. Signing in below is optional; it only helps find Spicy Lyrics when Spotify doesn&apos;t share the track ID.
                  </Text>
                ) : null}
                <View style={spotifySignedIn ? styles.spotifySessionRow : undefined}>
                {spotifySignedIn ? (
                  <View style={styles.spotifySignedInStatus} accessible accessibilityLabel="Spotify is logged in">
                    <Ionicons name="checkmark-circle" size={21} color={Design.accent} />
                    <Text style={styles.spotifySignedInText}>Spotify is logged in</Text>
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={spotifySignedIn ? 'Log out of Spotify' : 'Sign in with Spotify'}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    spotifySignedIn && styles.spotifyLogoutButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={() => {
                    if (spotifySignedIn) {
                      useSpotifySessionStore.getState().setLoggedOut(true);
                      requestLogoutSpotifyBrowser();
                      if (__DEV__) setSpotifyTokenInput?.('');
                      usePlaybackStore.setState({ currentTrack: null, lyrics: [], isPlaying: false });
                    } else {
                      setLoginOpen(true);
                    }
                  }}>
                  <Ionicons name={spotifySignedIn ? 'log-out-outline' : 'log-in-outline'} size={18} color={spotifySignedIn ? '#FF93A4' : '#FFFFFF'} />
                  <Text style={[styles.primaryButtonText, spotifySignedIn && styles.spotifyLogoutText]}>
                    {spotifySignedIn ? 'Log out' : 'Sign in with Spotify'}
                  </Text>
                </Pressable>
                </View>
                {spotifyLogoutFailed && (
                  <Text accessibilityLiveRegion="polite" style={styles.fieldLabel}>
                    Spotify credentials could not be cleared. Retry from Sign in with Spotify.
                  </Text>
                )}
                <View style={styles.sectionToggle}>
                  <Text style={styles.fieldLabel}>Spotify connection status bar</Text>
                  <Switch
                    accessibilityLabel="Spotify connection status bar"
                    value={showSpotifyStatusBar}
                    onValueChange={setShowSpotifyStatusBar}
                    trackColor={_stableTrackColor1}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </SettingSection> : null}

              {playbackMode === 'mobile' ? <View style={styles.divider} /> : null}

              <SettingSection title="Translations">
                <View style={styles.sectionToggle}>
                  <Text style={styles.fieldLabel}>Show translations</Text>
                  <Switch accessibilityLabel="Show translations" value={showTranslatedText} onValueChange={setShowTranslatedText} trackColor={_stableTrackColor1} thumbColor="#FFFFFF" />
                </View>
                <Pressable style={({ pressed, hovered }) => [styles.languageButton, (pressed || hovered) && styles.languageButtonHover]}
                  accessibilityRole="button" accessibilityLabel={`Translation language: ${translationLanguage}`}
                  accessibilityHint="Opens the language picker" accessibilityState={{ expanded: languagePickerOpen }}
                  onPress={() => setLanguagePickerOpen(true)}>
                  <BlurView pointerEvents="none" intensity={34} tint="light" style={StyleSheet.absoluteFill} />
                  <Ionicons name="language-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.languageButtonText}>Language: {translationLanguage}</Text>
                  <Ionicons name="chevron-down" size={16} color="rgba(255,255,255,0.72)" />
                </Pressable>
                <Text style={styles.fieldLabel}>Language applies the next time you translate lyrics. Use the translation button in playback to translate the current song.</Text>
              </SettingSection>
              <View style={styles.divider} />

              {floatingLyricsSupported ? <>
                <SettingSection title="Floating lyrics">
                  <View style={styles.sectionToggle}>
                    <Text style={styles.fieldLabel}>Show lyrics over other apps</Text>
                    <Switch accessibilityLabel="Floating lyrics over other apps" value={floatingLyricsEnabled} onValueChange={setFloatingLyricsEnabled} trackColor={_stableTrackColor1} thumbColor="#FFFFFF" />
                  </View>
                  <Text style={styles.fieldLabel}>
                    {floatingLyricsEnabled
                      ? 'When you leave KineSync, a bubble appears. Tap it for the lyrics, tuck them back with the line button, or drag the bubble onto the X to close it until you next open KineSync.'
                      : 'Off: nothing runs in the background. Turn it on for a bubble with live lyrics over other apps.'}
                  </Text>
                  {floatingLyricsEnabled && !floatingLyricsPermitted ? <Pressable style={styles.secondaryButton} onPress={openFloatingLyricsPermission}>
                    <Ionicons name="layers-outline" size={17} color="#FFFFFF" />
                    <Text style={styles.secondaryButtonText}>Allow display over other apps</Text>
                  </Pressable> : null}
                </SettingSection>
                <View style={styles.divider} />
              </> : null}

              {__DEV__ && RustDiagnosticsSettings ? <RustDiagnosticsSettings /> : null}

              {/* This fork: "Join syllables less than" works in every mode, the API settings below only on the phone. */}
              <SettingSection title="Advanced" collapsible>
                <JoinSyllablesSetting />
                {Platform.OS === 'android' ? <AndroidAutoStatus /> : null}
                {playbackMode === 'mobile' ? <>
                {spotifySignedIn && !followSpotifyApp && <Pressable style={styles.secondaryButton} onPress={requestOpenSpotifyBrowser}>
                  <Ionicons name="musical-notes-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>Spotify player</Text>
                </Pressable>}
                {spotifyTokenField}
                <FieldRow
                  label="Musixmatch User API Token (Manual Override)"
                  value={musixmatchTokenInput}
                  onChangeText={setMusixmatchTokenInput}
                  placeholder="Optional; anonymous access is automatic"
                  secureTextEntry
                />
                <Text style={styles.onboardingHint}>{musixmatchTokenStatus}</Text>
                {!!mobileLyricsError && <Text style={styles.onboardingHint}>{mobileLyricsError}</Text>}
                <FieldRow
                  label="Gemini API Key"
                  value={geminiKeyInput}
                  onChangeText={setGeminiKeyInput}
                  placeholder="Optional translation API key"
                  secureTextEntry
                />
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Save mobile API settings"
                  onPress={saveMobileLyricsApiSettings}>
                  <Ionicons name="key" size={17} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>
                    {mobileLyricsSaved ? 'Saved mobile API settings' : 'Save mobile API settings'}
                  </Text>
                </Pressable>
                </> : null}
              </SettingSection>

              {/* This fork: the timing nudge works for the phone's own Spotify sources too (the store applies it to every source). */}
              <SettingSection title={__DEV__ ? 'Timing diagnostics' : 'Playback timing'} collapsible>
                {timingDiagnostics?.panel}
                <Text style={styles.onboardingHint}>
                  Lyrics behind the music? Enter how many milliseconds to move them earlier (try 200), then Apply timing. A negative number moves them later.
                </Text>
                {playbackMode === 'desktop' ? <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={applyBridgeTimingRecommendation}
                  disabled={connectionStatus !== 'connected'}>
                  <Ionicons name="download-outline" size={17} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>
                    Use bridge compensation hint (
                    {Math.max(0, Number(bridgeTiming.recommendedPhoneCompensationMs || 0))} ms)
                  </Text>
                </Pressable> : null}
                <FieldRow
                  label="Playback Compensation"
                  value={compensationInput}
                  onChangeText={setCompensationInput}
                  keyboardType="numeric"
                  placeholder="0"
                />
                {timingDiagnostics?.fields}
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={applyPlaybackTiming}>
                  <Ionicons name="speedometer" size={17} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>Apply timing</Text>
                </Pressable>
                <SongTimingSetting />
              </SettingSection>
            </Animated.View>

            <View style={styles.card}>
              <SettingSection title="Onboarding">
                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={handleShowOnboarding}>
                  <Ionicons name="school-outline" size={17} color="#FFFFFF" />
                  <Text style={styles.secondaryButtonText}>Setup guide</Text>
                </Pressable>
              </SettingSection>
            </View>

            {playbackMode === 'desktop' && <View style={styles.footerCard}>
              <View style={styles.footerIconWrap}>
                <Ionicons name="wifi" size={18} color="rgba(255,255,255,0.74)" />
              </View>
              <Text style={styles.footerText}>
                {serverUrl || 'No bridge URL saved'}
              </Text>
            </View>}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <TranslationLanguagePicker
        open={languagePickerOpen}
        selected={translationLanguage}
        onSelect={setTranslationLanguage}
        onClose={() => setLanguagePickerOpen(false)}
      />

      <Modal
        animationType="slide"
        visible={scannerOpen}
        onRequestClose={() => setScannerOpen(false)}>
        <GestureHandlerRootView style={styles.scannerModal}>
          <CameraView style={styles.scannerCamera} barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleBarcodeScanned} />
          <View style={styles.scannerOverlay}>
            <View style={styles.scannerFrame} />
            <Text style={styles.scannerInstruction}>
              Point the camera at the QR code on your Desktop Bridge app
            </Text>
            {!!scanError && <Text style={styles.scannerError}>{scanError}</Text>}
            <Pressable
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
              onPress={() => setScannerOpen(false)}>
              <Ionicons name="close" size={18} color="#FFFFFF" />
              <Text style={styles.secondaryButtonText}>Cancel</Text>
            </Pressable>
          </View>
        </GestureHandlerRootView>
      </Modal>

      <SpotifyLoginModal
        visible={loginOpen}
        onClose={closeSpotifyLogin}
        onMessage={({ nativeEvent }) => {
          if (!isTrustedSpotifyWebViewMessageUrl(nativeEvent.url || '')) return;
          const event = parseBrowserEvent(nativeEvent.data);
          if (event?.type === 'spotifyToken' && event.token) {
            void saveMobileLyricsSettings({
              spotifyWebToken: event.token,
              spotifyWebTokenExpiresAt: Number(event.expiresAt || 0),
            });
          }
          if (event?.type === 'signedIn' && event.signedIn) {
            completeSpotifySignIn();
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Design.background,
    overflow: 'hidden',
  },
  safeArea: {
    flex: 1,
  },
  keyboardAvoider: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 34,
    gap: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingHorizontal: 4,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 32,
    letterSpacing: -1,
    fontWeight: '700',
    marginTop: 2,
  },
  statusChip: {
    minHeight: 34,
    borderRadius: 18,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    gap: 14,
  },
  section: {
    padding: 18,
    gap: 16,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Design.border,
    backgroundColor: 'rgba(255,255,255,0.04)',
    overflow: 'hidden',
  },
  sectionToggle: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  sectionBody: {
    gap: 12,
  },
  modeChoices: {
    gap: 10,
  },
  modeChoice: {
    minHeight: 64,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modeChoiceActive: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.4)',
  },
  modeChoiceCopy: {
    flex: 1,
    gap: 2,
  },
  modeChoiceTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  modeChoiceHint: {
    color: Design.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  fieldRow: {
    gap: 7,
  },
  fieldLabel: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    minHeight: 50,
    borderRadius: 12,
    paddingHorizontal: 13,
    backgroundColor: 'rgba(3,8,15,0.4)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '500',
  },
  primaryButton: {
    minHeight: 50,
    borderRadius: 16,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  languageButton: {
    minHeight: 48,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  languageButtonHover: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderColor: 'rgba(255,255,255,0.28)',
  },
  languageButtonText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  spotifySessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  spotifySignedInStatus: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  spotifySignedInText: {
    flexShrink: 1,
    color: Design.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  spotifyLogoutButton: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    gap: 6,
    backgroundColor: 'rgba(255,93,117,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,93,117,0.24)',
  },
  spotifyLogoutText: {
    color: '#FF93A4',
  },
  buttonPressed: {
    opacity: 0.76,
    transform: [{ scale: 0.98 }],
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButtonText: {
    flexShrink: 1,
    textAlign: 'center',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  divider: {
    display: 'none',
  },
  footerCard: {
    minHeight: 54,
    borderRadius: 18,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  footerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
  footerText: {
    flex: 1,
    minWidth: 0,
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13,
    fontWeight: '600',
  },
  onboardingHint: {
    color: Design.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  joinIgnored: { marginTop: 10, gap: 8 },
  joinIgnoredRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  joinIgnoredName: { flex: 1, color: '#FFFFFF', fontSize: 13 },
  validationError: {
    color: '#FF93A4',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 8,
  },
  inputFocused: { borderColor: Design.accent, backgroundColor: 'rgba(168,240,207,0.04)' },
  headerLogo: { width: 44, height: 44, borderRadius: 14 },
  summary: { gap: 12, alignItems: 'flex-start', paddingHorizontal: 4 },
  summaryText: { color: Design.muted, fontSize: 15, lineHeight: 22 },
  scannerModal: {
    flex: 1,
    backgroundColor: '#090A11',
  },
  scannerCamera: {
    ...StyleSheet.absoluteFill,
  },
  scannerOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    paddingHorizontal: 28,
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  scannerFrame: {
    width: 248,
    height: 248,
    borderRadius: 22,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  scannerInstruction: {
    color: '#FFFFFF',
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
  },
  scannerError: {
    color: '#FF93A4',
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
  },
});

// Static native props retain their identity across renders.
const _stableTrackColor1 = { false: '#47534F', true: Design.accent } as const;
