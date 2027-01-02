"use client";

/**
 * Photo upload pipeline, in order: crop (existing cropper) ->
 * compress (browser-image-compression, lazy) -> BlurHash encode
 * (lazy) -> upload (existing bucket flow). Both libraries load only
 * when a photo is actually being submitted; any failure falls back
 * to the original file / no hash, so uploads never break.
 */

export const PHOTO_PIPELINE = {
  maxSizeMB: 0.6,
  maxWidthOrHeight: 1600,
  initialQuality: 0.82,
  blurhashComponents: [4, 3] as const,
} as const;

export async function compressPhoto(file: File): Promise<File> {
  try {
    const { default: imageCompression } = await import("browser-image-compression");
    const compressed = await imageCompression(file, {
      maxSizeMB: PHOTO_PIPELINE.maxSizeMB,
      maxWidthOrHeight: PHOTO_PIPELINE.maxWidthOrHeight,
      initialQuality: PHOTO_PIPELINE.initialQuality,
      useWebWorker: true,
      fileType: file.type,
    });
    // Keep the original name/type contract for the existing upload.
    return compressed.size < file.size ? new File([compressed], file.name, { type: file.type }) : file;
  } catch {
    return file;
  }
}

export async function blurhashForPhoto(file: File): Promise<string | null> {
  try {
    const [{ encode }, bitmap] = await Promise.all([import("blurhash"), createImageBitmap(file)]);
    const width = 32;
    const height = Math.max(1, Math.round((bitmap.height / bitmap.width) * width));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    return encode(
      pixels.data,
      width,
      height,
      PHOTO_PIPELINE.blurhashComponents[0],
      PHOTO_PIPELINE.blurhashComponents[1],
    );
  } catch {
    return null;
  }
}
