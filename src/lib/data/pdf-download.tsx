"use client";

/**
 * React PDF download — @react-pdf/renderer is dynamic-imported only
 * when a Download PDF button is pressed (heavy, own chunk, zero
 * first-load cost). Clean Cobalt-styled PDF from real current data;
 * text/image share fallbacks are preserved elsewhere.
 */
import type { ShareCardLine } from "./share-card";

export async function downloadPdf(
  title: string,
  subtitle: string,
  lines: readonly ShareCardLine[],
  filename: string,
): Promise<void> {
  const { Document, Page, StyleSheet, Text, View, pdf } = await import("@react-pdf/renderer");
  const dark = document.documentElement.dataset.theme !== "light";
  const styles = StyleSheet.create({
    page: {
      padding: 40,
      backgroundColor: dark ? "#131316" : "#fbf8fc",
      color: dark ? "#f2f2f5" : "#17171c",
      fontFamily: "Helvetica",
    },
    title: { fontSize: 26, fontWeight: 800, marginBottom: 4 },
    subtitle: { fontSize: 12, color: dark ? "#a1a1aa" : "#55555f", marginBottom: 24 },
    label: {
      fontSize: 9,
      fontWeight: 800,
      letterSpacing: 1.6,
      textTransform: "uppercase",
      color: dark ? "#b4c5ff" : "#004ac6",
      marginBottom: 3,
    },
    body: { fontSize: 13, lineHeight: 1.5, marginBottom: 18 },
    footer: { fontSize: 10, color: dark ? "#a1a1aa" : "#55555f", marginTop: 12 },
  });
  const doc = (
    <Document title={title}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
        {lines.map((line) => (
          <View key={`${line.label}-${line.text}`}>
            <Text style={styles.label}>{line.label}</Text>
            <Text style={styles.body}>{line.text}</Text>
          </View>
        ))}
        <Text style={styles.footer}>TheDayBoard</Text>
      </Page>
    </Document>
  );
  const blob = await pdf(doc).toBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
