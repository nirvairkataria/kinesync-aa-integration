import Ionicons from '@react-native-vector-icons/ionicons';
import { useImage } from '@shopify/react-native-skia';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNativeLyricsFonts } from '@/components/lyrics/native/native-lyrics-fonts';
import { prepareCard, type ShareAlign, type ShareFlow } from '@/components/share/share-card';
import { fitPreview, SharePreview } from '@/components/share/share-preview';
import { useStickerGesture } from '@/components/share/use-sticker-gesture';
import { albumColor, cardLook, DEFAULT_LOOK, effectiveBackground, photoSceneSize, shareFrame, TEXT_COLORS, type ShareBackground, type ShareLook } from '@/components/share/share-scene';
import { makeVideo, savePicture } from '@/components/share/share-export';
import { File } from 'expo-file-system';
import { CAN_SAVE_TO_DEVICE, saveFile, shareFile } from '@/lib/save-to-device';
import { MotionPressable as Button } from '@/components/ui/motion-pressable';
import { Design } from '@/constants/design';
import { lyricTextWithRanges } from '@/lib/active-lyric-line';
import { MAX_VIDEO_MS, shareLines, videoWindow } from '@/lib/share/share-timeline';
import { canMakeVideo } from '@/lib/share/video-encoder';
import { pickSharePhoto } from '@/lib/share/pick-photo';
import { DEFAULT_PLACEMENT, type StickerPlacement } from '@/lib/share/sticker-placement';
import { usePlaybackStore } from '@/store/playback-store';

type Mode = 'picture' | 'video';
/** Up to story-shaped: 1080 wide pictures, 720 wide videos (smaller files, quick to make). The height follows the lyrics. */
const SIZES = { picture: { width: 1080, maxHeight: 1920 }, video: { width: 720, maxHeight: 1280 } } as const;
const PREVIEW = { width: 540, maxHeight: 960 };
type IconName = ComponentProps<typeof Ionicons>['name'];
const boxOf = (size: { width: number; maxHeight: number }) => ({ width: size.width, height: size.maxHeight });
const BACKGROUNDS: { value: ShareBackground; label: string; icon: IconName }[] = [
  { value: 'card', label: 'Card', icon: 'albums-outline' },
  { value: 'photo', label: 'Photo', icon: 'image-outline' },
  { value: 'clear', label: 'Clear', icon: 'grid-outline' },
];
/** Whether a #RRGGBB colour is light enough to need a dark mark on it. */
const isLightHex = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
};
const LOGO = require('@/assets/images/share-logo.png');
const DEFAULT_LINES = 4;

/**
 * Share lyrics as a picture or a silent video: pick the lines (tap the first
 * and the last), choose how it looks (on the card, over a photo of your own,
 * or on a clear background; with or without the song details; in videos, lines
 * that stay or scroll), then share or save it.
 */
export default function ShareLyricsScreen() {
  const params = useLocalSearchParams<{ line?: string; art?: string }>();
  const lyrics = usePlaybackStore((state) => state.lyrics);
  const track = usePlaybackStore((state) => state.currentTrack);
  const translated = usePlaybackStore((state) => state.showTranslatedText);
  const fonts = useNativeLyricsFonts();
  const art = useImage(params.art || track?.artworkUrl || null);
  const logo = useImage(LOGO);
  const { height: screenHeight } = useWindowDimensions();
  const [mode, setMode] = useState<Mode>('picture');
  /** Video: words move like the player's Spicy lyrics (lift, glow) instead of a plain highlight. */
  const [animated, setAnimated] = useState(true);
  const [range, setRange] = useState(() => {
    const from = Math.max(0, Math.min(lyrics.length - 1, Number(params.line) || 0));
    return { from, to: Math.min(lyrics.length - 1, from + DEFAULT_LINES - 1) };
  });
  const [look, setLook] = useState<ShareLook>(DEFAULT_LOOK);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const photo = useImage(photoUri);
  const [placement, setPlacement] = useState<StickerPlacement>(DEFAULT_PLACEMENT);
  const [busy, setBusy] = useState<{ label: string; progress: number | null } | null>(null);
  // Two steps: pick the lines, then design the picture or video.
  const [step, setStep] = useState<'lines' | 'design'>('lines');
  const cancelled = useRef(false);

  // Translations start as the player shows them and can be turned on or off for the share alone.
  const [withTranslation, setWithTranslation] = useState(translated);
  const hasTranslation = useMemo(() => lyrics.slice(range.from, range.to + 1).some((line) => Boolean(line.translatedText?.trim())), [lyrics, range]);
  const lines = useMemo(() => shareLines(lyrics, range.from, range.to, { translation: withTranslation }), [lyrics, range, withTranslation]);
  const clip = videoWindow(lines);
  const tooLong = clip.durationMs > MAX_VIDEO_MS;
  const meta = { title: track?.title ?? '', artist: track?.artist ?? '' };

  const background = effectiveBackground(look, mode, photo);
  const fromAlbum = useMemo(() => albumColor(art), [art]);
  const swatches = useMemo(() => [...(fromAlbum ? [{ name: 'From the album', value: fromAlbum, album: true }] : []),
    ...TEXT_COLORS.map((color) => ({ ...color, album: false }))], [fromAlbum]);
  const cardOptions = cardLook(look, background);
  // The preview is a half-size card; exports are made at full size when asked.
  const preview = useMemo(() => fonts && lines.length
    ? prepareCard({ ...PREVIEW, art, logo, ...meta, lines, fonts, mode, animated, ...cardOptions }) : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [fonts, lines, art, logo, mode, animated, meta.title, meta.artist, cardOptions.clear, cardOptions.details, cardOptions.flow, cardOptions.nextOnly, cardOptions.align, cardOptions.textColor]);
  const previewFrame = useMemo(() => preview ? shareFrame(preview, background, photo, placement, boxOf(PREVIEW)) : null,
    [preview, background, photo, placement]);

  // Video preview: loop the clip in real time.
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (mode !== 'video' || !lines.length || busy || step !== 'design') return;
    const began = Date.now();
    const timer = setInterval(() => setClock((Date.now() - began) % Math.max(1, clip.durationMs)), 33);
    return () => clearInterval(timer);
  }, [mode, lines.length, clip.durationMs, busy, step]);

  // The options panel swipes down to show the picture full size, and back up.
  const [panelOpen, setPanelOpen] = useState(true);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const previewSize = fitPreview(previewFrame, { width: stage.width - 32, height: stage.height - 16 });
  const previewTime = mode === 'video' ? clip.start + clock : null;

  // On a photo: drag the lyrics to move them, pinch to resize them.
  const scene = useMemo(() => photo ? photoSceneSize(photo, boxOf(PREVIEW)) : null, [photo]);
  const placing = useStickerGesture({ enabled: background === 'photo' && busy == null, scene, card: preview,
    viewWidth: previewSize.width, placement, onChange: setPlacement });
  const panelSwipe = useMemo(() => Gesture.Pan().runOnJS(true).activeOffsetY([-12, 12])
    .onEnd((event) => { if (event.translationY > 40) setPanelOpen(false); else if (event.translationY < -40) setPanelOpen(true); }), []);

  const choosePhoto = async () => {
    try {
      const uri = await pickSharePhoto();
      if (!uri) return;
      setPhotoUri(uri);
      setPlacement(DEFAULT_PLACEMENT);
      setLook((current) => ({ ...current, background: 'photo' }));
    } catch (error) {
      Alert.alert('Photo not opened', error instanceof Error ? error.message : String(error));
    }
  };
  const chooseBackground = (value: ShareBackground) => {
    if (value === 'photo' && !photoUri) { void choosePhoto(); return; }
    setLook((current) => ({ ...current, background: value }));
  };

  /** The full-size frame to export, built only when asked. */
  const fullFrame = () => {
    if (!fonts) return null;
    const card = prepareCard({ ...SIZES[mode], art, logo, ...meta, lines, fonts, mode, animated, ...cardOptions });
    return card ? shareFrame(card, background, photo, placement, boxOf(SIZES[mode])) : null;
  };

  // Make the picture or video, then share it or (Android) save it to a folder.
  const deliver = async (action: 'share' | 'save') => {
    if (!lines.length || busy) return;
    cancelled.current = false;
    try {
      let uri: string | null;
      if (mode === 'picture') {
        setBusy({ label: 'Making the picture…', progress: null });
        await new Promise((resolve) => setTimeout(resolve, 30));
        const frame = fullFrame();
        if (!frame) throw new Error('The fonts are still loading. Try again in a moment.');
        uri = savePicture(frame);
      } else {
        setBusy({ label: 'Making the video…', progress: 0 });
        await new Promise((resolve) => setTimeout(resolve, 30));
        const frame = fullFrame();
        if (!frame) throw new Error('The fonts are still loading. Try again in a moment.');
        uri = await makeVideo(frame, lines, (progress) => setBusy({ label: 'Making the video…', progress }), () => cancelled.current);
      }
      setBusy(null);
      if (!uri) return;
      const mimeType = mode === 'picture' ? 'image/png' : 'video/mp4';
      const delivery = { title: mode === 'picture' ? 'Lyrics picture' : 'Lyrics video', shareMimeType: mimeType, saveMimeType: mimeType,
        dialogTitle: mode === 'picture' ? 'Share lyrics' : 'Share lyrics video' };
      await (action === 'save' ? saveFile(new File(uri), delivery) : shareFile(new File(uri), delivery));
    } catch (error) {
      setBusy(null);
      Alert.alert(mode === 'picture' ? 'Picture not made' : 'Video not made', error instanceof Error ? error.message : String(error));
    }
  };

  const choose = (index: number) => setRange((current) => index < current.from ? { ...current, from: index }
    : index > current.to ? { ...current, to: index } : { from: index, to: index });

  const videoUnavailable = mode === 'video' && !canMakeVideo();
  const blocked = !lines.length || (mode === 'video' && (tooLong || videoUnavailable));
  const hint = !lines.length ? 'Pick at least one line with words.'
    : mode === 'picture' ? `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}. Tap the first and last line you want.`
      : videoUnavailable ? 'Video sharing needs the latest app build on this phone.'
        : tooLong ? `That is ${(clip.durationMs / 1000).toFixed(0)} s. Videos can be up to ${MAX_VIDEO_MS / 1000} s: pick fewer lines.`
          : `${(clip.durationMs / 1000).toFixed(1)} s video, no sound. Tap the first and last line you want.`;
  const lookHint = background === 'photo' ? 'Drag the lyrics to move them, pinch to resize.'
    : look.background === 'clear' && mode === 'video' ? 'Videos cannot be transparent: the card is used.'
      : background === 'clear' ? 'A transparent PNG, to place on anything.' : null;

  const segment = <T extends string>(value: T, current: T, label: string, onPress: () => void, icon?: IconName) =>
    <Pressable key={value} onPress={onPress} disabled={busy != null}
      style={[styles.segmentItem, current === value && styles.segmentActive]} accessibilityRole="button" accessibilityState={{ selected: current === value }}>
      {icon ? <Ionicons name={icon} size={15} color={current === value ? Design.accentInk : Design.text} /> : null}
      <Text style={[styles.segmentText, current === value && styles.segmentTextActive]}>{label}</Text>
    </Pressable>;

  const backPress = () => (step === 'design' ? setStep('lines') : router.back());

  return <View style={styles.screen}><SafeAreaView style={styles.flex} edges={['top', 'bottom', 'left', 'right']}>
    <View style={styles.header}>
      <Button style={styles.iconButton} onPress={backPress} accessibilityLabel={step === 'design' ? 'Back to the lines' : 'Back'}>
        <Ionicons name="chevron-back" size={22} color={Design.text} />
      </Button>
      <Text style={[styles.title, styles.flex]} numberOfLines={1}>{step === 'lines' ? 'Pick lines' : 'Share lyrics'}</Text>
      <View style={styles.segment}>
        {(['picture', 'video'] as const).map((value) => segment(value, mode, value === 'picture' ? 'Picture' : 'Video', () => setMode(value),
          value === 'picture' ? 'image-outline' : 'videocam-outline'))}
      </View>
    </View>

    {!lyrics.length ? <View style={styles.empty}><Text style={styles.hint}>Play a song with lyrics first.</Text></View>
      : step === 'lines' ? <>
        <Text style={styles.hint}>{hint}</Text>
        <ScrollView style={styles.flex} contentContainerStyle={styles.list}>
          {lyrics.map((line, index) => {
            const text = lyricTextWithRanges(line.syllables || []).text;
            if (!text) return null;
            const selected = index >= range.from && index <= range.to;
            return <Pressable key={index} onPress={() => choose(index)}
              style={[styles.lineItem, selected && styles.lineItemSelected]} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}>
              <Text style={[styles.lineText, selected && styles.lineTextSelected]}>{text}</Text>
            </Pressable>;
          })}
        </ScrollView>
        <View style={styles.actions}>
          <Button style={[styles.primary, styles.flex, blocked && styles.disabled]} disabled={blocked} onPress={() => { setPanelOpen(true); setStep('design'); }}>
            <Text style={styles.primaryText}>Next</Text>
            <Ionicons name="arrow-forward" size={18} color={Design.accentInk} />
          </Button>
        </View>
      </> : <>
        <View style={styles.stage} onLayout={(event) => setStage({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
          <SharePreview frame={previewFrame} time={previewTime} width={previewSize.width} height={previewSize.height}
            clear={background !== 'card'} gesture={background === 'photo' ? placing : undefined} />
        </View>
        {panelOpen ? <Animated.View style={styles.panel} entering={SlideInDown.duration(220)} exiting={SlideOutDown.duration(180)}>
          <GestureDetector gesture={panelSwipe}>
            <Pressable style={styles.handleArea} onPress={() => setPanelOpen(false)} accessibilityLabel="Hide the options">
              <View style={styles.handle} />
            </Pressable>
          </GestureDetector>
          <ScrollView style={{ maxHeight: screenHeight * 0.36 }} contentContainerStyle={styles.panelContent}>
            <Text style={styles.hint}>{lookHint ?? (mode === 'video' ? hint : 'Swipe this panel down to see the picture full size.')}</Text>
            <View style={styles.option}>
              <Text style={[styles.optionText, styles.flex]}>Background</Text>
              <View style={styles.segment}>
                {BACKGROUNDS.map(({ value, label, icon }) => segment(value, look.background, label, () => chooseBackground(value), icon))}
              </View>
            </View>
            {look.background === 'photo' && photoUri ? <View style={styles.option}>
              <Text style={[styles.optionText, styles.flex]}>Your photo</Text>
              <Button style={styles.smallButton} onPress={() => void choosePhoto()} disabled={busy != null} accessibilityLabel="Choose another photo">
                <Ionicons name="images-outline" size={15} color={Design.text} /><Text style={styles.buttonText}>Change</Text>
              </Button>
            </View> : null}
            <View style={styles.option}>
              <Text style={[styles.optionText, styles.flex]}>Align</Text>
              <View style={styles.segment}>
                {(['left', 'center', 'right'] as ShareAlign[]).map((value) => segment(value, look.align, value === 'left' ? 'Left' : value === 'center' ? 'Center' : 'Right',
                  () => setLook((current) => ({ ...current, align: value }))))}
              </View>
            </View>
            {background !== 'card' ? <View style={styles.option}>
              <Text style={styles.optionText}>Text</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.flex} contentContainerStyle={styles.swatches}>
                {swatches.map(({ name, value, album }) => {
                  const selected = look.textColor.toUpperCase() === value.toUpperCase();
                  return <Pressable key={name} onPress={() => setLook((current) => ({ ...current, textColor: value }))} disabled={busy != null}
                    style={[styles.swatch, { backgroundColor: value }, selected && styles.swatchSelected]}
                    accessibilityRole="button" accessibilityLabel={`${name} text`} accessibilityState={{ selected }}>
                    {album ? <Ionicons name="musical-notes" size={13} color={isLightHex(value) ? '#111111' : '#FFFFFF'} /> : null}
                  </Pressable>;
                })}
              </ScrollView>
            </View> : null}
            {hasTranslation ? <View style={styles.option}>
              <Text style={[styles.optionText, styles.flex]}>Translation</Text>
              <Switch value={withTranslation} onValueChange={setWithTranslation} disabled={busy != null} accessibilityLabel="Show the translation" />
            </View> : null}
            <View style={styles.option}>
              <Text style={[styles.optionText, styles.flex]}>Cover art and title</Text>
              <Switch value={look.details} onValueChange={(details) => setLook((current) => ({ ...current, details }))} disabled={busy != null} accessibilityLabel="Cover art and title" />
            </View>
            {mode === 'video' ? <>
              <View style={styles.option}>
                <Text style={[styles.optionText, styles.flex]}>Lines</Text>
                <View style={styles.segment}>
                  {(['stay', 'scroll'] as ShareFlow[]).map((value) => segment(value, look.flow, value === 'stay' ? 'Stay' : 'Scroll',
                    () => setLook((current) => ({ ...current, flow: value }))))}
                </View>
              </View>
              {look.flow === 'stay' ? <View style={styles.option}>
                <Text style={[styles.optionText, styles.flex]}>Show</Text>
                <View style={styles.segment}>
                  {([false, true] as const).map((value) => segment(String(value), String(look.nextOnly), value ? 'Next lines' : 'All lines',
                    () => setLook((current) => ({ ...current, nextOnly: value }))))}
                </View>
              </View> : null}
              <View style={styles.option}>
                <Text style={[styles.optionText, styles.flex]}>Animated words (like the player)</Text>
                <Switch value={animated} onValueChange={setAnimated} disabled={busy != null} accessibilityLabel="Animated words" />
              </View>
            </> : null}
          </ScrollView>
          <View style={styles.actions}>
            {CAN_SAVE_TO_DEVICE ? <Button style={[styles.secondary, styles.saveButton, (blocked || busy) && styles.disabled]} disabled={blocked || busy != null}
              onPress={() => void deliver('save')} accessibilityLabel={mode === 'picture' ? 'Save picture to files' : 'Make and save video to files'}>
              <Ionicons name="download-outline" size={18} color={Design.text} />
              <Text style={styles.buttonText}>Save</Text>
            </Button> : null}
            <Button style={[styles.primary, styles.flex, (blocked || busy) && styles.disabled]} disabled={blocked || busy != null} onPress={() => void deliver('share')}>
              <Ionicons name="share-outline" size={18} color={Design.accentInk} />
              <Text style={styles.primaryText}>{mode === 'picture' ? 'Share picture' : 'Make and share video'}</Text>
            </Button>
          </View>
        </Animated.View> : <GestureDetector gesture={panelSwipe}>
          <Pressable style={styles.panelClosed} onPress={() => setPanelOpen(true)} accessibilityLabel="Show the options">
            <View style={styles.handle} />
            <Text style={styles.hint}>Swipe up for the options</Text>
          </Pressable>
        </GestureDetector>}
      </>}

    {busy ? <View style={styles.busy}>
      <View style={styles.busyCard}>
        <Text style={styles.busyText}>{busy.label}</Text>
        {busy.progress != null ? <>
          <View style={styles.bar}><View style={[styles.barFill, { width: `${Math.round(busy.progress * 100)}%` }]} /></View>
          <Text style={styles.hint}>{Math.round(busy.progress * 100)}%</Text>
          <Button style={styles.secondary} onPress={() => { cancelled.current = true; }}><Text style={styles.buttonText}>Cancel</Text></Button>
        </> : <ActivityIndicator color={Design.text} />}
      </View>
    </View> : null}
  </SafeAreaView></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Design.background },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
  title: { color: Design.text, fontSize: 18, fontWeight: '700' },
  iconButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  segment: { flexDirection: 'row', borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.06)', padding: 3 },
  segmentItem: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 11 },
  segmentActive: { backgroundColor: Design.accent },
  segmentText: { color: Design.text, fontSize: 13, fontWeight: '600' },
  segmentTextActive: { color: Design.accentInk },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  panel: { borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: Design.surface, paddingBottom: 4 },
  panelContent: { paddingBottom: 6 },
  panelClosed: { alignItems: 'center', gap: 6, paddingTop: 10, paddingBottom: 14 },
  handleArea: { alignItems: 'center', paddingVertical: 10 },
  handle: { width: 44, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.28)' },
  swatches: { gap: 10, paddingVertical: 4, paddingLeft: 6, paddingRight: 4, alignItems: 'center' },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', alignItems: 'center', justifyContent: 'center' },
  swatchSelected: { borderWidth: 3, borderColor: Design.accent },
  preview: { borderRadius: 18, overflow: 'hidden', backgroundColor: Design.surface, alignItems: 'center', justifyContent: 'center' },
  // A lighter backdrop shows where a clear picture is transparent.
  previewClear: { backgroundColor: 'rgba(255,255,255,0.14)' },
  smallButton: { minHeight: 34, paddingHorizontal: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: Design.border },
  hint: { color: Design.muted, fontSize: 13, textAlign: 'center', paddingHorizontal: 16 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 8 },
  optionText: { color: Design.text, fontSize: 14, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  saveButton: { minHeight: 48, flexDirection: 'row', gap: 7, paddingHorizontal: 16, borderRadius: 16 },
  primary: { minHeight: 48, paddingHorizontal: 14, borderRadius: 16, backgroundColor: Design.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  primaryText: { color: Design.accentInk, fontSize: 14, fontWeight: '700' },
  secondary: { minHeight: 44, paddingHorizontal: 18, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: Design.border, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: Design.text, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.4 },
  list: { paddingHorizontal: 16, paddingBottom: 24, gap: 4 },
  lineItem: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12 },
  lineItemSelected: { backgroundColor: 'rgba(168,240,207,0.16)' },
  lineText: { color: Design.muted, fontSize: 15, fontWeight: '600' },
  lineTextSelected: { color: Design.text },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  busyCard: { width: 260, padding: 20, gap: 12, borderRadius: 22, backgroundColor: Design.surface, alignItems: 'center' },
  busyText: { color: Design.text, fontSize: 15, fontWeight: '700' },
  bar: { alignSelf: 'stretch', height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: Design.accent },
});
