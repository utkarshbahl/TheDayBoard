"use client";

/**
 * Profile photo cropper: thin wrapper over the central
 * ImageCropDialog (react-easy-crop) — square frame, round guide,
 * exported at PROFILE_LIMITS.exportAvatarPx as WebP/JPEG, exactly
 * the existing upload contract. Enhances the old hand-rolled canvas
 * drag; no second crop system.
 */
import dynamic from "next/dynamic";

import { PROFILE_LIMITS } from "@/lib/data/profile";

const ImageCropDialog = dynamic(() => import("@/components/ui/image-crop").then((m) => m.ImageCropDialog), {
  ssr: false,
});

export interface CroppedAvatar {
  blob: Blob;
  dataUrl: string;
}

interface AvatarEditorProps {
  file: File | null;
  onClose: () => void;
  onApply: (avatar: CroppedAvatar) => void;
  onError: (message: string) => void;
}

export function AvatarEditor({ file, onClose, onApply, onError }: AvatarEditorProps) {
  if (!file) return null;
  return (
    <ImageCropDialog
      file={file}
      title="Adjust your profile photo"
      description="Drag the image to reposition, pinch or use zoom to frame it."
      aspect={1}
      exportWidth={PROFILE_LIMITS.exportAvatarPx}
      round
      onClose={onClose}
      onError={onError}
      onApply={(image) => onApply({ blob: image.blob, dataUrl: image.dataUrl })}
    />
  );
}
