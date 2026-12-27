import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatOneDReader,
  RGBLuminanceSource,
} from '@zxing/library';

/** Reads barcodes where the browser has no BarcodeDetector (Safari, Firefox). */

interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HINTS = new Map<DecodeHintType, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.CODE_128]],
  [DecodeHintType.TRY_HARDER, true],
]);
const reader = new MultiFormatOneDReader(HINTS);

let canvas: HTMLCanvasElement | null = null;

/** Luminance of a region, scaled so its width is `outWidth` pixels. */
function readLuminance(source: CanvasImageSource, region: Region, outWidth: number) {
  canvas ??= document.createElement('canvas');
  const width = Math.round(outWidth);
  const height = Math.max(1, Math.round((region.height * outWidth) / region.width));
  // Assigning the size reallocates the canvas, even with the same value.
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  }
  return { gray, width, height };
}

function decode(source: CanvasImageSource, region: Region, outWidth: number): string | null {
  if (region.width < 1 || region.height < 1) return null;
  const image = readLuminance(source, region, outWidth);
  if (!image) return null;
  const luminance = new RGBLuminanceSource(image.gray, image.width, image.height);
  for (const Binarizer of [GlobalHistogramBinarizer, HybridBinarizer]) {
    try {
      return reader.decode(new BinaryBitmap(new Binarizer(luminance)), HINTS).getText();
    } catch {
      // not found with this one
    }
  }
  return null;
}

/** Part of the frame that `object-fit: cover` leaves on screen. */
function visibleRegion(video: HTMLVideoElement): Region {
  const { videoWidth: vw, videoHeight: vh, clientWidth: cw, clientHeight: ch } = video;
  const scale = Math.max(cw / vw, ch / vh) || 1;
  const width = Math.min(vw, cw / scale);
  const height = Math.min(vh, ch / scale);
  return { x: (vw - width) / 2, y: (vh - height) / 2, width, height };
}

function centered(region: Region, widthRatio: number, heightRatio: number): Region {
  const width = region.width * widthRatio;
  const height = region.height * heightRatio;
  return {
    x: region.x + (region.width - width) / 2,
    y: region.y + (region.height - height) / 2,
    width,
    height,
  };
}

/**
 * One attempt per frame, alternating what it looks at: the whole width at the camera's own
 * resolution, and the center enlarged, where a distant code has bars barely a pixel wide.
 */
export function decodeVideoFrame(video: HTMLVideoElement, attempt: number): string | null {
  const visible = visibleRegion(video);
  if (attempt % 2 === 0) {
    const band = centered(visible, 1, 0.5);
    return decode(video, band, Math.min(band.width, 1920));
  }
  const center = centered(visible, 0.45, 0.35);
  return decode(video, center, Math.min(center.width * 2, 1920));
}

export async function decodeImageFile(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const full = { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
    const crops = [full, centered(full, 0.6, 0.6), centered(full, 0.35, 0.35)];
    for (const region of crops) {
      const text = decode(img, region, Math.min(region.width, 2000));
      if (text) return text;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
