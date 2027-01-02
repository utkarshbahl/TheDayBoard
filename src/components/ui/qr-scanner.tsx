"use client";

/**
 * Central QR scanner (html5-qrcode, lazy-loaded on tap): scan a Jam
 * room QR with the camera to join. Camera starts only after the
 * explicit Scan tap (browser permission prompt), stops on close or
 * success, and manual code entry always stays available beside it.
 * The existing Admin "Jam QR invite" toggle gates this too.
 */
import { Camera, X } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Room code from a scanned invite URL or a bare 6-digit code. */
export function roomCodeFromScan(text: string, codeLength: number): string | null {
  const trimmed = text.trim();
  try {
    const url = new URL(trimmed);
    const fromQuery = url.searchParams.get("room")?.replace(/\D/g, "");
    if (fromQuery && fromQuery.length === codeLength) return fromQuery;
  } catch {
    // Not a URL — fall through to bare-code parsing.
  }
  const digits = trimmed.replace(/\D/g, "");
  return digits.length === codeLength ? digits : null;
}

export function QrScannerButton({
  codeLength,
  onCode,
  disabled,
}: {
  codeLength: number;
  onCode: (code: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState("");
  const hostId = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const onCodeRef = React.useRef(onCode);
  onCodeRef.current = onCode;

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let scanner: { stop: () => Promise<void>; clear: () => void } | undefined;
    setError("");
    void (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        const instance = new Html5Qrcode(`qr-scan-${hostId}`);
        scanner = instance;
        await instance.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decoded) => {
            const code = roomCodeFromScan(decoded, codeLength);
            if (!code) {
              setError("That QR is not a room invite. Point at the room QR, or type the code instead.");
              return;
            }
            setOpen(false);
            onCodeRef.current(code);
          },
          () => {
            // Per-frame decode misses are normal; stay silent.
          },
        );
      } catch {
        if (!cancelled) {
          setError("Camera could not start. Allow camera access, or type the 6 digit code instead.");
        }
      }
    })();
    return () => {
      cancelled = true;
      if (scanner) {
        void scanner
          .stop()
          .catch(() => {})
          .finally(() => scanner?.clear());
      }
    };
  }, [open, codeLength, hostId]);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Camera aria-hidden /> Scan room QR
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="glass max-w-[var(--dimension-modal-sm)]">
          <DialogHeader>
            <DialogTitle>Scan room QR</DialogTitle>
            <DialogDescription>
              Point your camera at the room QR on your friend&apos;s screen. Nothing is recorded or uploaded.
            </DialogDescription>
          </DialogHeader>
          <div
            id={`qr-scan-${hostId}`}
            className="mx-auto aspect-square w-full max-w-80 overflow-hidden rounded-[var(--radius-inner)] border border-border bg-cobalt-inner [&_video]:size-full [&_video]:object-cover"
          />
          {error ? (
            <p role="status" className="text-sm font-semibold text-cobalt-error">
              {error}
            </p>
          ) : (
            <p role="status" className="text-sm font-medium text-cobalt-muted">
              Looking for a QR code…
            </p>
          )}
          <Button type="button" variant="secondary" className="w-full" onClick={() => setOpen(false)}>
            <X aria-hidden /> Cancel — type the code instead
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
