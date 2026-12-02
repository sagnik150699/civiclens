import 'server-only';

import { getPhotoBucket, type StoredObject } from '@/lib/cf-env';
import { describeError, guardError } from '@/lib/errors';

/**
 * Report photos. They are kept in a private bucket and only ever leave it
 * through the staff dashboard's photo address.
 *
 * What kind of file an upload is gets decided here, from its first bytes. The
 * name and type the browser sent with it are never trusted or stored.
 */

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** A photo larger than this in either direction, or in total, is refused. */
const MAX_SIDE_PIXELS = 12_000;
const MAX_TOTAL_PIXELS = 50_000_000;

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

const EXTENSIONS: Record<PhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function isPhotoType(value: string): value is PhotoType {
  return Object.hasOwn(EXTENSIONS, value);
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(text: string): number[] {
  return Array.from(text, (character) => character.charCodeAt(0));
}

/** The image type the bytes really are, or null when they are not a photo this site accepts. */
export function sniffPhotoType(bytes: Uint8Array): PhotoType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

type Size = { width: number; height: number };

function pngSize(bytes: Uint8Array): Size | null {
  // The header chunk (IHDR) always comes first: width and height at bytes 16 to 23.
  if (bytes.length < 24 || !startsWith(bytes, ascii('IHDR'), 12)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegSize(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    // Fill bytes before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // Markers that stand alone, with no length after them.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const length = view.getUint16(offset + 2);
    if (length < 2) return null;
    // The frame headers (SOF0 to SOF15, except the three that are not frames).
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (offset + 9 > bytes.length) return null;
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    // The picture data starts here: a file with no frame header before it is broken.
    if (marker === 0xda) return null;
    offset += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): Size | null {
  if (bytes.length < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (startsWith(bytes, ascii('VP8X'), 12)) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return { width, height };
  }
  if (startsWith(bytes, ascii('VP8 '), 12)) {
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return null;
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (startsWith(bytes, ascii('VP8L'), 12)) {
    if (bytes[20] !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  return null;
}

/** The picture's size in pixels as its own header states it, or null when the header cannot be read. */
export function photoSize(bytes: Uint8Array, type: PhotoType): Size | null {
  try {
    if (type === 'image/png') return pngSize(bytes);
    if (type === 'image/jpeg') return jpegSize(bytes);
    return webpSize(bytes);
  } catch {
    return null;
  }
}

/**
 * The image type of an upload that may be stored, or null when it must be
 * refused: not a JPEG, PNG or WebP, too large a file, or a picture so large in
 * pixels that opening it could freeze a staff member's browser.
 */
export function acceptablePhotoType(bytes: Uint8Array): PhotoType | null {
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return null;
  const type = sniffPhotoType(bytes);
  if (!type) return null;
  const size = photoSize(bytes, type);
  if (!size || size.width < 1 || size.height < 1) return null;
  if (size.width > MAX_SIDE_PIXELS || size.height > MAX_SIDE_PIXELS) return null;
  if (size.width * size.height > MAX_TOTAL_PIXELS) return null;
  return type;
}

/** The storage key for a report's photo. Built only from values the server made itself. */
export function photoKeyFor(issueId: string, type: PhotoType): string {
  return `issues/${issueId}.${EXTENSIONS[type]}`;
}

export async function savePhoto(key: string, bytes: Uint8Array, type: PhotoType): Promise<void> {
  const bucket = getPhotoBucket();
  if (!bucket) throw guardError('unavailable');
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
}

export async function readPhoto(key: string): Promise<StoredObject | null> {
  const bucket = getPhotoBucket();
  if (!bucket) throw guardError('unavailable');
  return bucket.get(key);
}

/**
 * Deletes a stored photo and says whether it is gone. A failure is logged and
 * never throws; deleting a photo that is not there counts as gone.
 */
export async function removePhoto(key: string): Promise<boolean> {
  const bucket = getPhotoBucket();
  if (!bucket) return false;
  try {
    await bucket.delete(key);
    return true;
  } catch (error) {
    console.error('A photo could not be deleted:', describeError(error));
    return false;
  }
}
