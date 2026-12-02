import type { Dictionary } from "@/i18n";
import { locales, localeNames, type Locale } from "@/i18n/config";
import { href } from "@/content/site";
import { ADDRESS, COMPANY_IDS, PEOPLE } from "@/content/contact";
import { EMAIL } from "./email";
import { siteUrl } from "@/lib/site/metadata";

/**
 * schema.org data for search engines and AI answers (JSON-LD). Only facts the site itself shows: company, address,
 * IDs, contacts, the countries named in the FAQ and the service divisions. Left out locally (no site URL).
 */

/** Countries the site names as places of work (FAQ), as ISO codes. Change together with the FAQ text. */
const AREA_SERVED = ["DE", "AT", "SE", "NO", "FI", "DK", "BE", "NL", "LU", "FR", "PL", "CZ", "SK"];

const abs = (path: string) => (siteUrl ? new URL(path, siteUrl).href : path);
const orgId = () => abs("/#organization");

function JsonLd({ data }: { data: unknown }) {
  // "<" escaped so a text can never close the script tag.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

const areaServed = AREA_SERVED.map((c) => ({ "@type": "Country", name: c }));

/** The company and the website, on every page. */
export function OrganizationLd({ t, locale }: { t: Dictionary; locale: Locale }) {
  if (!siteUrl) return null;
  const vat = COMPANY_IDS.match(/SK\d{10}/)?.[0];
  const ico = COMPANY_IDS.match(/IČO\s*(\d{8})/)?.[1];
  const [street, cityLine] = ADDRESS?.lines ?? [];
  // "941 04 Mojzesovo" → postal code "941 04", locality "Mojzesovo".
  const [, postalCode = "", locality = cityLine ?? ""] = cityLine?.match(/^(\d{3}\s?\d{2})\s+(.+)$/) ?? [];
  const knowsAbout = t.services.divisions.flatMap((d) => d.activities);
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "ProfessionalService",
            "@id": orgId(),
            name: "KTechnology",
            legalName: "KTechnology s.r.o.",
            url: abs(href(locale, "")),
            logo: abs("/img/logo.png"),
            image: abs("/img/hero.jpg"),
            description: t.meta.description,
            email: EMAIL,
            ...(PEOPLE[0]?.phone && { telephone: PEOPLE[0].phone }),
            ...(vat && { vatID: vat }),
            ...(ico && { identifier: { "@type": "PropertyValue", propertyID: "IČO", value: ico } }),
            ...(street && {
              address: {
                "@type": "PostalAddress",
                streetAddress: street,
                postalCode,
                addressLocality: locality,
                addressCountry: "SK",
              },
            }),
            areaServed,
            knowsAbout,
            knowsLanguage: locales.map((l) => localeNames[l]),
            contactPoint: PEOPLE.filter((p) => p.phone || p.email).map((p) => ({
              "@type": "ContactPoint",
              contactType: "sales",
              name: p.name,
              ...(p.phone && { telephone: p.phone }),
              ...(p.email && { email: p.email }),
              availableLanguage: ["Slovak", "English", "German"],
              areaServed: AREA_SERVED,
            })),
          },
          {
            "@type": "WebSite",
            "@id": abs("/#website"),
            url: abs("/"),
            name: "KTechnology",
            inLanguage: locales,
            publisher: { "@id": orgId() },
          },
        ],
      }}
    />
  );
}

/** One service division (its page), offered by the company. */
export function ServiceLd({ t, locale, slug, index }: { t: Dictionary; locale: Locale; slug: string; index: number }) {
  if (!siteUrl) return null;
  const d = t.services.divisions[index];
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "Service",
        name: d.name,
        serviceType: d.name,
        description: `${d.lead} ${d.short}`,
        url: abs(href(locale, `services/${slug}`)),
        inLanguage: locale,
        provider: { "@id": orgId() },
        areaServed,
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: d.name,
          itemListElement: d.activities.map((a) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: a } })),
        },
      }}
    />
  );
}
