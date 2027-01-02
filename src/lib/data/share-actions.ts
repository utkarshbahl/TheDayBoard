"use client";

/**
 * Share-image / PDF actions — dynamic-imported only when a Share
 * image or Download PDF button is pressed (2027-01-02 first-load
 * trim), so the handler bodies never weigh Mess/Bus first paint.
 * The image/PDF libraries themselves stay lazy inside share-card
 * and pdf-download, exactly as before.
 */
import type { ShareCardLine } from "./share-card";

export function linesFromText(label: string, text: string): ShareCardLine[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => ({ label, text: line }));
}

export async function shareImageAction(
  title: string,
  subtitle: string,
  lines: readonly ShareCardLine[],
  filename: string,
  onDone?: () => void,
): Promise<void> {
  const { shareCardImage } = await import("./share-card");
  await shareCardImage(title, subtitle, lines, filename);
  onDone?.();
}

export async function downloadPdfAction(
  title: string,
  subtitle: string,
  lines: readonly ShareCardLine[],
  filename: string,
): Promise<void> {
  const { downloadPdf } = await import("./pdf-download");
  await downloadPdf(title, subtitle, lines, filename);
}
