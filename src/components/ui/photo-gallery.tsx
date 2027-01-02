"use client";

/**
 * Central PhotoSwipe gallery: tap a photo to open it full-screen
 * with pinch zoom and swipe between every photo in the set. Enhances
 * the existing Lost & Found photo enlarge (was a plain dialog) — the
 * library and its CSS load only on first tap, never on page load.
 */
import * as React from "react";

export interface GalleryPhoto {
  src: string;
  alt: string;
  width?: number;
  height?: number;
}

export async function openPhotoGallery(photos: GalleryPhoto[], index: number): Promise<void> {
  if (!photos.length) return;
  const [{ default: PhotoSwipe }] = await Promise.all([import("photoswipe"), import("photoswipe/style.css")]);
  const pswp = new PhotoSwipe({
    dataSource: photos.map((photo) => ({
      src: photo.src,
      alt: photo.alt,
      width: photo.width ?? 1600,
      height: photo.height ?? 1200,
    })),
    index: Math.min(Math.max(index, 0), photos.length - 1),
    bgOpacity: 0.92,
    showHideAnimationType: "zoom",
    wheelToZoom: true,
    pinchToClose: true,
    closeOnVerticalDrag: true,
  });
  pswp.init();
}

/** Hook form for pages that render many photo buttons. */
export function usePhotoGallery(photos: GalleryPhoto[]) {
  const photosRef = React.useRef(photos);
  photosRef.current = photos;
  return React.useCallback((index: number) => {
    void openPhotoGallery(photosRef.current, index);
  }, []);
}
