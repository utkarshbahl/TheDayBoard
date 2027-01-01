"use client";

// QR join code via the react-qr-code library (which wraps
// qrcode-generator, the same encoder legacy vendored), generated
// locally so the private room code never leaves the device.
// EC level M and central --qr-* colour tokens, as before.
import QRCode from "react-qr-code";

export function QrCode({ value, label }: { value: string; label: string }) {
  return (
    <QRCode
      value={value}
      level="M"
      title={label}
      role="img"
      aria-label={label}
      bgColor="var(--qr-bg)"
      fgColor="var(--qr-fg)"
      shapeRendering="crispEdges"
      className="h-auto w-full max-w-[var(--dimension-panel-lg)] rounded-[var(--radius)] bg-[var(--qr-bg)] p-4"
    />
  );
}
