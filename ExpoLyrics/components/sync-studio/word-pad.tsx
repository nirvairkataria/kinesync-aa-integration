import { memo, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Design } from '@/constants/design';
import { nextUntimedWord, type StudioLine } from '@/lib/sync-studio/engine';
import { pickSwipeWord } from '@/lib/sync-studio/swipe';

type Props = {
  line: StudioLine;
  method: 'tap' | 'swipe';
  onTap: () => void;
  /** Swipe: a pass starts (first touch). */
  onSwipeBegin: () => void;
  /** Swipe: the finger entered `wordIndex`; `fromIndex` is the last word entered (-1 at first). */
  onSwipeEnter: (wordIndex: number, fromIndex: number) => void;
  /** Swipe: finger lifted after entering `lastIndex` (-1 if it never entered a word). */
  onSwipeEnd: (lastIndex: number) => void;
};

/** The current line, big. Tap it as each word starts, or slide a finger along the words as they are sung. */
export const WordPad = memo(function WordPad({ line, method, onTap, onSwipeBegin, onSwipeEnter, onSwipeEnd }: Props) {
  const rects = useRef<(LayoutRectangle | undefined)[]>([]);
  // Word frames are measured inside the word row; touches arrive relative to the pad around it.
  const offset = useRef({ x: 0, y: 0 });
  const wordCount = line.words.length;
  const pass = useRef({ last: -1, y: null as number | null });
  const next = nextUntimedWord(line);
  const done = line.words.length > 0 && next < 0 && line.words.at(-1)?.end != null;
  const fontSize = line.background ? 21 : 27;

  const swipe = useMemo(() => {
    const pick = (x: number, y: number) => pickSwipeWord(rects.current.slice(0, wordCount),
      x - offset.current.x, y - offset.current.y, pass.current.last, pass.current.y);
    return Gesture.Pan().runOnJS(true).minDistance(0).shouldCancelWhenOutside(false)
    .onBegin((event) => {
      pass.current = { last: -1, y: null };
      onSwipeBegin();
      const hit = pick(event.x, event.y);
      if (hit >= 0) { onSwipeEnter(hit, -1); pass.current.last = hit; }
      pass.current.y = event.y - offset.current.y;
    })
    .onUpdate((event) => {
      const hit = pick(event.x, event.y);
      if (hit >= 0) { onSwipeEnter(hit, pass.current.last); pass.current.last = hit; }
      pass.current.y = event.y - offset.current.y;
    })
    .onFinalize(() => { onSwipeEnd(pass.current.last); pass.current = { last: -1, y: null }; });
  }, [onSwipeBegin, onSwipeEnd, onSwipeEnter, wordCount]);

  const words = (
    <View style={styles.words} onLayout={(event) => { offset.current = { x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y }; }}>
      {line.words.map((word, index) => {
        const timed = word.start != null;
        const upcoming = method === 'tap' && index === next;
        return <View key={index} onLayout={(event) => { rects.current[index] = event.nativeEvent.layout; }}
          style={[styles.word, timed && styles.wordTimed, upcoming && styles.wordNext]}>
          <Text allowFontScaling={false} style={[styles.wordText, { fontSize }, line.background && styles.adLibText, timed && styles.wordTextTimed]}>
            {word.text.trim()}
          </Text>
        </View>;
      })}
    </View>
  );

  const hint = method === 'swipe'
    ? done ? 'Line done. Swipe again to redo it.' : 'Slide your finger along the words as they are sung.'
    : done ? 'Line done. Tap to move on.'
      : next < 0 ? 'Tap when the line ends' : `Tap when “${line.words[next].text.trim()}” starts`;

  return <View style={styles.pad}>
    {line.background ? <Text style={styles.badge}>AD-LIB</Text> : null}
    {method === 'swipe'
      ? <GestureDetector gesture={swipe}><View collapsable={false} style={styles.surface}>{words}</View></GestureDetector>
      : <Pressable accessibilityRole="button" accessibilityLabel={hint} onPressIn={onTap} style={({ pressed }) => [styles.surface, pressed && styles.surfacePressed]}>
          {words}
        </Pressable>}
    <Text style={styles.hint}>{hint}</Text>
  </View>;
});

const styles = StyleSheet.create({
  pad: { gap: 10 },
  badge: { alignSelf: 'flex-start', color: Design.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2,
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: 'rgba(168,240,207,0.12)' },
  surface: { minHeight: 150, borderRadius: 24, padding: 16, justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1, borderColor: Design.border },
  surfacePressed: { backgroundColor: 'rgba(168,240,207,0.14)', borderColor: Design.accent },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  word: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: 'transparent' },
  wordTimed: { backgroundColor: 'rgba(168,240,207,0.16)' },
  wordNext: { borderColor: Design.accent },
  wordText: { color: 'rgba(245,247,252,0.5)', fontWeight: '800' },
  adLibText: { fontWeight: '600', fontStyle: 'italic' },
  wordTextTimed: { color: Design.text },
  hint: { color: Design.muted, fontSize: 13, textAlign: 'center' },
});
