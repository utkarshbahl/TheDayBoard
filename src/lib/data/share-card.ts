"use client";

/**
 * Share-as-image card (html-to-image) — loaded ONLY when a Share
 * image button is pressed, never always-on. Builds a clean Cobalt
 * card off-screen from real current data, renders it to PNG, and
 * shares the file (download fallback). Text share stays untouched.
 */

export interface ShareCardLine {
  label: string;
  text: string;
}

export async function shareCardImage(
  title: string,
  subtitle: string,
  lines: readonly ShareCardLine[],
  filename: string,
): Promise<"shared" | "downloaded"> {
  const { toBlob } = await import("html-to-image");
  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue("--cobalt-bg").trim() || "#131316";
  const text = styles.getPropertyValue("--cobalt-text").trim() || "#f2f2f5";
  const muted = styles.getPropertyValue("--cobalt-muted").trim() || "#a1a1aa";
  const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";

  const node = document.createElement("div");
  node.style.cssText = `position:fixed;left:-10000px;top:0;width:720px;padding:40px;background:${bg};color:${text};font-family:system-ui,sans-serif;border-radius:24px;`;
  const heading = document.createElement("div");
  heading.textContent = title;
  heading.style.cssText = "font-size:40px;font-weight:800;letter-spacing:-0.02em;";
  const sub = document.createElement("div");
  sub.textContent = subtitle;
  sub.style.cssText = `font-size:20px;font-weight:600;color:${muted};margin:6px 0 28px;`;
  node.append(heading, sub);
  for (const line of lines) {
    const block = document.createElement("div");
    block.style.cssText = "margin-bottom:22px;";
    const label = document.createElement("div");
    label.textContent = line.label;
    label.style.cssText = `font-size:15px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:${cta};`;
    const body = document.createElement("div");
    body.textContent = line.text;
    body.style.cssText = "font-size:22px;font-weight:600;line-height:1.45;margin-top:4px;";
    block.append(label, body);
    node.append(block);
  }
  const footer = document.createElement("div");
  footer.textContent = "TheDayBoard";
  footer.style.cssText = `font-size:16px;font-weight:800;color:${muted};margin-top:8px;`;
  node.append(footer);
  document.body.append(node);
  try {
    const blob = await toBlob(node, { pixelRatio: 2, cacheBust: true });
    if (!blob) throw new Error("Could not make the image.");
    const file = new File([blob], filename, { type: "image/png" });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files: File[]; title: string }) => Promise<void>;
    };
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title });
      return "shared";
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    return "downloaded";
  } finally {
    node.remove();
  }
}
