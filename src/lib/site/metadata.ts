import type { Metadata } from "next";
import { defaultLocale, locales, type Locale } from "@/i18n/config";
import { href } from "@/content/site";

/** The site's own domain: canonical links, hreflang, the sitemap and structured data all point here. */
export const CANONICAL_ORIGIN = "https://www.ktechnology.sk";

/**
 * Pages are prerendered, so this is fixed at build time. NEXT_PUBLIC_SITE_URL wins unless it is the Render address
 * (ktechnology.onrender.com), which must never be the canonical one: Google would index the onrender.com copy and
 * treat ktechnology.sk as the duplicate. On Render without the variable, the own domain is used. Locally (next dev
 * without the variable) canonical and hreflang links are left out rather than pointing at localhost.
 */
function resolveSiteUrl(): string | undefined {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  if (env && !/\.onrender\.com$/i.test(new URL(env).hostname)) return env;
  if (env || process.env.RENDER) return CANONICAL_ORIGIN;
  return undefined;
}
export const siteUrl = resolveSiteUrl();

/** Share picture of every page that has none of its own (1200×630 crop is done by the platforms). */
const DEFAULT_IMAGE = "/img/hero.jpg";

/** Open Graph wants language_TERRITORY. */
const ogLocale: Record<Locale, string> = {
  en: "en_GB",
  de: "de_DE",
  fr: "fr_FR",
  sv: "sv_SE",
  sk: "sk_SK",
  pl: "pl_PL",
};

/**
 * Title, description, canonical link and hreflang alternates of the page at `path` ("" is the homepage). A page
 * that exists only in some languages (a project) passes them as `langs`; `image` is its share picture.
 */
export function pageMetadata(
  locale: Locale,
  path: string,
  title: string,
  description: string,
  { langs = locales, image }: { langs?: readonly Locale[]; image?: string } = {},
): Metadata {
  const fallback = langs.includes(defaultLocale) ? defaultLocale : (langs[0] ?? defaultLocale);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: "KTechnology",
      locale: ogLocale[locale],
      images: [image ?? DEFAULT_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description, images: [image ?? DEFAULT_IMAGE] },
    ...(siteUrl && {
      metadataBase: new URL(siteUrl),
      alternates: {
        canonical: href(locale, path),
        languages: {
          ...Object.fromEntries(langs.map((l) => [l, href(l, path)])),
          "x-default": href(fallback, path),
        },
      },
    }),
  };
}

/** Head tags of a localized 404: its own title, no canonical or hreflang links (Next adds the noindex tag). */
export function notFoundMetadata(title: string, description: string): Metadata {
  return { title: `${title} – KTechnology`, description, alternates: null, openGraph: null };
}
