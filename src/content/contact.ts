import type { Locale } from "@/i18n/config";
import { EMAIL } from "@/components/site/email";

/**
 * What the contact page shows on the left: the company address and the people to call or write to.
 * The owner fills these in; nothing here is invented. While `ADDRESS` is null the address block is hidden,
 * and while `PEOPLE` is empty the page shows one card for the office with the company e-mail.
 */
/** Registered office per the Slovak business register (ORSR); the page adds the country in its language. */
export const ADDRESS: { lines: string[] } | null = { lines: ["Mojzesovo 684", "941 04 Mojzesovo"] };
/** Company IDs shown under the address. */
export const COMPANY_IDS = "IČO 57095574 · IČ DPH SK2122574641";

export type ContactPerson = {
  name: string;
  /** Job title per language; a missing language falls back to English, then Slovak. */
  role: Partial<Record<Locale, string>> & { sk: string };
  phone?: string;
  email?: string;
};

export const PEOPLE: ContactPerson[] = [
  {
    name: "Tomáš Kozár",
    role: { sk: "CEO / Founder" },
    phone: "+421 907 725 002",
    email: "tomas.kozar@ktechnology.sk",
  },
  {
    name: "Igor Trnka",
    role: {
      sk: "Projektový koordinátor",
      en: "Project Coordinator",
      de: "Projektkoordinator",
      fr: "Coordinateur de projet",
      sv: "Projektkoordinator",
      pl: "Koordynator projektu",
    },
    phone: "+421 949 285 881",
    email: "igor.trnka@ktechnology.sk",
  },
];

/** The office card shown while PEOPLE is empty. */
export const OFFICE_EMAIL = EMAIL;

export const roleIn = (p: ContactPerson, locale: Locale) => p.role[locale] ?? p.role.en ?? p.role.sk;

/** "+421 900 000 000" → "tel:+421900000000". */
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;
