import type { Metadata } from "next";
import { API_ROUTES } from "@/lib/config/routes";
import { SITE } from "@/lib/config/site";

/**
 * Per-page metadata matching the legacy <head> of each .html page:
 * bare title (the root layout template adds " | TheDayBoard" once),
 * legacy description, canonical, and OG/Twitter cards pointing at the
 * page itself instead of inheriting the home card.
 */
export function pageMetadata({
  title,
  description,
  path,
  robots,
  locale = true,
}: {
  title: string;
  description: string;
  path: string;
  robots?: Metadata["robots"];
  locale?: boolean;
}): Metadata {
  const fullTitle = `${title} | ${SITE.name}`;
  const image = {
    url: `${API_ROUTES.appIcon}?size=512`,
    width: 512,
    height: 512,
    type: "image/png",
    alt: `${SITE.name} logo`,
  };
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(robots ? { robots } : {}),
    openGraph: {
      type: "website",
      ...(locale ? { locale: "en_IN" } : {}),
      siteName: SITE.name,
      title: fullTitle,
      description,
      url: path,
      images: [image],
    },
    twitter: {
      card: "summary",
      title: fullTitle,
      description,
      images: [image],
    },
  };
}
