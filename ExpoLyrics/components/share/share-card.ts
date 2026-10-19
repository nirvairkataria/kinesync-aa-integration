/**
 * The share card, drawn with Skia's imperative API so the same code paints the
 * on-screen preview, the PNG and every video frame. Layout and the static
 * parts (blurred artwork, header, footer) are made once in `prepareCard`;
 * `drawCard` only paints the lyrics for a given song time.
 */
import {
  ClipOp, Skia, TextAlign, TileMode,
  type SkCanvas, type SkImage, type SkParagraph, type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { lineGlow, scrollAt, wordProgress, type ShareLine } from '@/lib/share/share-timeline';

export type ShareCardInput = {
  width: number;
  height: number;
  art: SkImage | null;
  title: string;
  artist: string;
  lines: ShareLine[];
  fonts: SkTypefaceFontProvider;
  /** 'picture': every line lit, sized to fit. 'video': lines scroll and light up word by word. */
  mode: 'picture' | 'video';
};

type PreparedLine = { line: ShareLine; main: SkParagraph; extras: { paragraph: SkParagraph; y: number }[]; top: number; height: number };
export type PreparedCard = {
  width: number;
  height: number;
  mode: 'picture' | 'video';
  background: SkImage;
  area: { top: number; bottom: number; left: number };
  items: PreparedLine[];
};

const FAMILY = ['SF Pro Display'];
const DIM = 0.3;

function paragraph(fonts: SkTypefaceFontProvider, text: string, width: number, size: number, weight: number,
  color = 'white', { maxLines, align = TextAlign.Left }: { maxLines?: number; align?: TextAlign } = {}) {
  const built = Skia.ParagraphBuilder.Make({
    textAlign: align, ...(maxLines ? { maxLines, ellipsis: '…' } : {}),
    textStyle: { fontFamilies: FAMILY, fontSize: size, fontStyle: { weight }, color: Skia.Color(color), heightMultiplier: 1.16, halfLeading: true },
  }, fonts).addText(text).build();
  built.layout(width);
  return built;
}

/** Artwork scaled to cover the box, centered. */
function coverRect(image: SkImage, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / image.width(), h / image.height());
  const sw = w / scale;
  const sh = h / scale;
  return { src: Skia.XYWHRect((image.width() - sw) / 2, (image.height() - sh) / 2, sw, sh), dst: Skia.XYWHRect(x, y, w, h) };
}

/** Blurred artwork (or a dark gradient), the header and the footer: everything that never moves. */
function drawBackdrop(canvas: SkCanvas, input: ShareCardInput, s: number) {
  const { width, height, art, fonts } = input;
  const paint = Skia.Paint();
  if (art) {
    const blurred = Skia.Paint();
    blurred.setImageFilter(Skia.ImageFilter.MakeBlur(70 * s, 70 * s, TileMode.Clamp, null));
    const { src, dst } = coverRect(art, -width * 0.15, -height * 0.15, width * 1.3, height * 1.3);
    canvas.drawImageRect(art, src, dst, blurred);
    paint.setColor(Skia.Color('rgba(0,0,0,0.42)'));
    canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint);
  }
  const shade = Skia.Paint();
  shade.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 0, y: height },
    art ? [Skia.Color('rgba(0,0,0,0.25)'), Skia.Color('rgba(0,0,0,0.05)'), Skia.Color('rgba(0,0,0,0.6)')]
      : [Skia.Color('#1F2A36'), Skia.Color('#121820'), Skia.Color('#07090C')], [0, 0.4, 1], TileMode.Clamp));
  canvas.drawRect(Skia.XYWHRect(0, 0, width, height), shade);

  // Header: cover, title and artist.
  const pad = 72 * s;
  const cover = 150 * s;
  const top = 110 * s;
  if (art) {
    canvas.save();
    canvas.clipRRect(Skia.RRectXY(Skia.XYWHRect(pad, top, cover, cover), 18 * s, 18 * s), ClipOp.Intersect, true);
    const { src, dst } = coverRect(art, pad, top, cover, cover);
    canvas.drawImageRect(art, src, dst, Skia.Paint());
    canvas.restore();
  }
  const textLeft = art ? pad + cover + 34 * s : pad;
  const textWidth = width - textLeft - pad;
  const title = paragraph(fonts, input.title || 'Unknown song', textWidth, 46 * s, 700, 'white', { maxLines: 2 });
  const artist = paragraph(fonts, input.artist || '', textWidth, 36 * s, 400, 'rgba(255,255,255,0.72)', { maxLines: 1 });
  const block = title.getHeight() + 6 * s + artist.getHeight();
  const blockTop = top + Math.max(0, (cover - block) / 2);
  title.paint(canvas, textLeft, blockTop);
  artist.paint(canvas, textLeft, blockTop + title.getHeight() + 6 * s);

  const footer = paragraph(fonts, 'KineSync', width, 30 * s, 700, 'rgba(255,255,255,0.5)', { align: TextAlign.Center });
  footer.paint(canvas, 0, height - 110 * s);
  return { lyricsTop: top + cover + 90 * s, lyricsBottom: height - 170 * s, pad };
}

function layoutLines(input: ShareCardInput, size: number, width: number, s: number) {
  let y = 0;
  return input.lines.map((line) => {
    const main = paragraph(input.fonts, line.text, width, size, 800);
    const extras: PreparedLine['extras'] = [];
    let height = main.getHeight();
    for (const [text, scale, weight] of [[line.adLib, 0.62, 600], [line.translation, 0.56, 500]] as const) {
      if (!text) continue;
      const extra = paragraph(input.fonts, text, width, size * scale, weight);
      extras.push({ paragraph: extra, y: height + 6 * s });
      height += 6 * s + extra.getHeight();
    }
    const item = { line, main, extras, top: y, height };
    y += height + size * 0.5;
    return item;
  });
}

export function prepareCard(input: ShareCardInput): PreparedCard | null {
  const { width, height } = input;
  const s = width / 1080;
  const surface = Skia.Surface.Make(width, height);
  if (!surface) return null;
  const { lyricsTop, lyricsBottom, pad } = drawBackdrop(surface.getCanvas(), input, s);
  surface.flush();
  const background = surface.makeImageSnapshot();
  const textWidth = width - pad * 2;
  const room = lyricsBottom - lyricsTop;
  let items = layoutLines(input, 72 * s, textWidth, s);
  if (input.mode === 'picture') {
    // Shrink until every picked line fits, then center them.
    for (let size = 68 * s; size >= 40 * s; size -= 4 * s) {
      const last = items.at(-1);
      if (!last || last.top + last.height <= room) break;
      items = layoutLines(input, size, textWidth, s);
    }
    const last = items.at(-1);
    const offset = last ? Math.max(0, (room - (last.top + last.height)) / 2) : 0;
    items = items.map((item) => ({ ...item, top: item.top + offset }));
  }
  return { width, height, mode: input.mode, background, area: { top: lyricsTop, bottom: lyricsBottom, left: pad }, items };
}

/** The sung part of a line as clip rectangles: whole words, and the sung share of the word in progress. */
function sungPath(item: PreparedLine, time: number, x: number, y: number) {
  const path = Skia.Path.Make();
  for (const word of item.line.words) {
    const progress = wordProgress(word, time);
    if (progress <= 0) continue;
    const rects = item.main.getRectsForRange(word.from, word.to);
    const total = rects.reduce((sum, rect) => sum + rect.width, 0);
    let left = total * progress;
    for (const rect of rects) {
      if (left <= 0) break;
      const w = Math.min(rect.width, left);
      path.addRect(Skia.XYWHRect(x + rect.x - 2, y + rect.y - 4, w + 4, rect.height + 8));
      left -= w;
    }
  }
  return path;
}

function withAlpha(canvas: SkCanvas, alpha: number, draw: () => void) {
  if (alpha <= 0.001) return;
  const paint = Skia.Paint();
  paint.setAlphaf(Math.min(1, alpha));
  canvas.saveLayer(paint);
  draw();
  canvas.restore();
}

/**
 * Paint the card at song time `time` (video), or with every line lit
 * (`time` null, the picture).
 */
export function drawCard(canvas: SkCanvas, card: PreparedCard, time: number | null) {
  canvas.drawImage(card.background, 0, 0);
  const { top, bottom, left } = card.area;
  const s = card.width / 1080;
  if (time == null || card.mode === 'picture') {
    for (const item of card.items) {
      item.main.paint(canvas, left, top + item.top);
      for (const extra of item.extras) withAlpha(canvas, 0.7, () => extra.paragraph.paint(canvas, left, top + item.top + extra.y));
    }
    return;
  }
  // Video: the active line sits a fifth of the way down and the list glides between lines.
  const lines = card.items.map((item) => item.line);
  const scroll = scrollAt(lines, time);
  const base = Math.floor(scroll);
  const next = Math.min(card.items.length - 1, base + 1);
  const offset = (card.items[base]?.top ?? 0) + ((card.items[next]?.top ?? 0) - (card.items[base]?.top ?? 0)) * (scroll - base);
  const anchor = top + (bottom - top) * 0.2;
  const fade = 140 * s;
  canvas.save();
  canvas.clipRect(Skia.XYWHRect(0, top - 40 * s, card.width, bottom - top + 80 * s), ClipOp.Intersect, true);
  for (const item of card.items) {
    const y = anchor + item.top - offset;
    if (y > bottom + 40 * s || y + item.height < top - 40 * s) continue;
    // Lines fade out toward the edges of the lyrics area.
    const edge = Math.max(0, Math.min(1, (y + item.height - (top - 40 * s)) / fade, (bottom + 40 * s - y) / fade));
    const glow = lineGlow(item.line, time);
    withAlpha(canvas, DIM * edge, () => item.main.paint(canvas, left, y));
    if (glow > 0) {
      canvas.save();
      if (item.line.wordSynced) canvas.clipPath(sungPath(item, time, left, y), ClipOp.Intersect, true);
      withAlpha(canvas, glow * edge, () => item.main.paint(canvas, left, y));
      canvas.restore();
    }
    for (const extra of item.extras) {
      withAlpha(canvas, (DIM + (0.7 - DIM) * glow) * edge, () => extra.paragraph.paint(canvas, left, y + extra.y));
    }
  }
  canvas.restore();
}

/** A finished frame as an image (PNG export). */
export function renderCardImage(card: PreparedCard, time: number | null) {
  const surface = Skia.Surface.Make(card.width, card.height);
  if (!surface) return null;
  drawCard(surface.getCanvas(), card, time);
  surface.flush();
  return surface.makeImageSnapshot();
}
