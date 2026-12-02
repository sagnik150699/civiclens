/**
 * Makes a phone photo smaller in the browser before it is sent: the longer
 * side is limited and the picture is saved again as a JPEG.
 *
 * This keeps uploads quick, and saving the picture again drops the data a
 * camera hides in the file (where and when it was taken, the device). It is a
 * courtesy to the sender, not a safeguard: the server checks every upload
 * itself.
 */

const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.85;

export async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || typeof createImageBitmap !== 'function') return file;

  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close();
      return file;
    }
    // JPEG has no transparency: see-through areas become white, not black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
    );
    if (!blob || blob.size === 0) return file;
    return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
  } catch {
    // Not a picture the browser can open: the server will say so.
    return file;
  }
}
