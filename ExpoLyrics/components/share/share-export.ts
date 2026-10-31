/**
 * Turning a share frame (the card, or the card over a photo) into files: a
 * PNG, or an MP4 made frame by frame.
 */
import { AlphaType, ColorType, ImageFormat, Skia } from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import { renderFrameImage, type ShareFrame } from '@/components/share/share-card';
import { frameCount, VIDEO_FPS, videoWindow, type ShareLine } from '@/lib/share/share-timeline';
import { addVideoFrame, cancelVideo, finishVideo, startVideo, videoFrameOrder } from '@/lib/share/video-encoder';

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

export function savePicture(frame: ShareFrame) {
  const image = renderFrameImage(frame, null);
  if (!image) throw new Error('Could not draw the picture.');
  const file = new File(Paths.cache, `kinesync-lyrics-${stamp()}.png`);
  file.create({ overwrite: true });
  file.write(image.encodeToBytes(ImageFormat.PNG, 100));
  return file.uri;
}

const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

/**
 * Draw every frame at its exact song time and hand it to the encoder.
 * `onProgress` gets 0..1; `cancelled` is checked between frames.
 */
export async function makeVideo(frame: ShareFrame, lines: ShareLine[], onProgress: (fraction: number) => void, cancelled: () => boolean) {
  const { start, durationMs } = videoWindow(lines);
  const frames = frameCount(durationMs);
  const file = new File(Paths.cache, `kinesync-lyrics-${stamp()}.mp4`);
  const surface = Skia.Surface.Make(frame.width, frame.height);
  if (!surface) throw new Error('Could not draw the video.');
  const canvas = surface.getCanvas();
  // Each encoder takes its own byte order (RGBA on Android, BGRA on iOS); Skia reads either.
  const colorType = videoFrameOrder === 'bgra' ? ColorType.BGRA_8888 : ColorType.RGBA_8888;
  const info = { width: frame.width, height: frame.height, colorType, alphaType: AlphaType.Unpremul };
  startVideo(pathOf(file.uri), frame.width, frame.height, VIDEO_FPS, 6_000_000);
  try {
    for (let index = 0; index < frames; index++) {
      if (cancelled()) { cancelVideo(); return null; }
      // Each frame starts black: a video has no transparency.
      canvas.clear(Skia.Color('black'));
      frame.draw(canvas, start + (index * 1000) / VIDEO_FPS);
      surface.flush();
      const pixels = canvas.readPixels(0, 0, info) ?? surface.makeImageSnapshot().readPixels(0, 0, info);
      if (!(pixels instanceof Uint8Array)) throw new Error('Could not read a video frame.');
      addVideoFrame(pixels);
      // Let the progress bar and the Cancel button update.
      if (index % 4 === 0) { onProgress(index / frames); await new Promise((resolve) => setTimeout(resolve, 0)); }
    }
    finishVideo();
    onProgress(1);
    return file.uri;
  } catch (error) {
    cancelVideo();
    throw error;
  }
}
