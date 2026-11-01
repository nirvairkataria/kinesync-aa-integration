/**
 * The lyrics laid over a photo: the photo fills the picture, and the card
 * (made with a clear background) sits at a placement the user chooses. It is a
 * ShareFrame like the card itself, so the preview and both exports draw it
 * the same way.
 */
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { cardFrame, drawCard, type PreparedCard, type ShareAlign, type ShareFlow, type ShareFrame } from '@/components/share/share-card';
import { sceneSize, stickerRect, type Size, type StickerPlacement } from '@/lib/share/sticker-placement';

/** The picture's size for a photo, fitted inside `box` (the card's own size limits). */
export const photoSceneSize = (photo: SkImage, box: Size) => sceneSize({ width: photo.width(), height: photo.height() }, box);

export function photoFrame(card: PreparedCard, photo: SkImage, placement: StickerPlacement, size: Size): ShareFrame {
  const scene = { width: size.width, height: size.height };
  const rect = stickerRect(placement, scene, card);
  // The photo covers the picture, centred, cropped to its shape.
  const scale = Math.max(scene.width / photo.width(), scene.height / photo.height());
  const source = Skia.XYWHRect((photo.width() - scene.width / scale) / 2, (photo.height() - scene.height / scale) / 2,
    scene.width / scale, scene.height / scale);
  const target = Skia.XYWHRect(0, 0, scene.width, scene.height);
  const paint = Skia.Paint();
  return {
    ...scene,
    draw: (canvas, time) => {
      canvas.drawImageRect(photo, source, target, paint);
      canvas.save();
      canvas.translate(rect.x, rect.y);
      canvas.scale(rect.width / card.width, rect.height / card.height);
      drawCard(canvas, card, time);
      canvas.restore();
    },
  };
}

/** How a share looks, apart from which lines and picture or video. Any UI can set these. */
export type ShareBackground = 'card' | 'photo' | 'clear';
export type ShareLook = {
  /** 'card': the blurred-artwork card. 'photo': the lyrics alone over a photo. 'clear': the lyrics alone on transparency (pictures only). */
  background: ShareBackground;
  /** Cover art, title and artist at the top. */
  details: boolean;
  /** Video lines that stay, or that scroll away once sung. */
  flow: ShareFlow;
  /** With lines that stay: show only the current line and the next one or two, so the lyrics cover less of a photo. */
  nextOnly: boolean;
  /** Lyrics, header and logo to the left, centre or right. */
  align: ShareAlign;
};
export const DEFAULT_LOOK: ShareLook = { background: 'card', details: true, flow: 'stay', nextOnly: false, align: 'left' };

/** A video has no transparency, so a clear background falls back to the card there; a photo needs a photo. */
export function effectiveBackground(look: ShareLook, mode: 'picture' | 'video', photo: SkImage | null): ShareBackground {
  if (look.background === 'clear') return mode === 'video' ? 'card' : 'clear';
  if (look.background === 'photo') return photo ? 'photo' : 'card';
  return 'card';
}

/** The card options for a look: everything but the card background draws the lyrics alone. */
export const cardLook = (look: ShareLook, background: ShareBackground) =>
  ({ clear: background !== 'card', details: look.details, flow: look.flow, nextOnly: look.flow === 'stay' && look.nextOnly, align: look.align });

/** The frame to preview or export: the card itself, or the card over the photo. */
export function shareFrame(card: PreparedCard, background: ShareBackground, photo: SkImage | null, placement: StickerPlacement, box: Size): ShareFrame {
  return background === 'photo' && photo ? photoFrame(card, photo, placement, photoSceneSize(photo, box)) : cardFrame(card);
}
