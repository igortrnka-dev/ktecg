import { db } from "../supabase/admin";

/*
 * How the e-mail campaigns send, stored in settings under 'outreach_settings' and edited in the admin
 * (E-mailové kampane → Nastavenie odosielania). Nothing goes out while `enabled` is off or the legal footer
 * (company name and address) is missing.
 */

export type OutreachSettings = {
  /** The main switch: off stops all sending at once (approved e-mails wait). */
  enabled: boolean;
  /** The name in "From" and under the e-mail, e.g. "Igor Trnka". */
  sender_name: string;
  /** The signature under the name: job title, phone and one free line (e.g. a slogan or LinkedIn). */
  sender_title: string;
  phone: string;
  signature_extra: string;
  /** The legal footer: who sends the e-mail. */
  company_name: string;
  address: string;
  /** IČO / company registration. */
  reg_no: string;
  website: string;
  /** E-mails a day across all campaigns (first e-mails and follow-ups together). */
  daily_limit: number;
  /** Sending hours, Monday to Friday, Slovak time. */
  start_hour: number;
  end_hour: number;
};

export const DEFAULT_SETTINGS: OutreachSettings = {
  enabled: false,
  sender_name: "",
  sender_title: "",
  phone: "",
  signature_extra: "",
  company_name: "KTechnology s.r.o.",
  address: "",
  reg_no: "",
  website: "",
  daily_limit: 25,
  start_hour: 8,
  end_hour: 17,
};

export const MAX_DAILY = 150;
const KEY = "outreach_settings";

const clampInt = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function normalizeSettings(v: Partial<OutreachSettings> | null | undefined): OutreachSettings {
  const s = { ...DEFAULT_SETTINGS, ...(v && typeof v === "object" ? v : {}) };
  const start = clampInt(s.start_hour, 0, 23, DEFAULT_SETTINGS.start_hour);
  const end = clampInt(s.end_hour, 1, 24, DEFAULT_SETTINGS.end_hour);
  return {
    enabled: Boolean(s.enabled),
    sender_name: String(s.sender_name ?? "").trim().slice(0, 100),
    sender_title: String(s.sender_title ?? "").trim().slice(0, 100),
    phone: String(s.phone ?? "").trim().slice(0, 50),
    signature_extra: String(s.signature_extra ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    company_name: String(s.company_name ?? "").trim().slice(0, 150),
    address: String(s.address ?? "").trim().slice(0, 300),
    reg_no: String(s.reg_no ?? "").trim().slice(0, 100),
    website: String(s.website ?? "").trim().slice(0, 200),
    daily_limit: clampInt(s.daily_limit, 1, MAX_DAILY, DEFAULT_SETTINGS.daily_limit),
    start_hour: start,
    end_hour: end > start ? end : Math.min(24, start + 1),
  };
}

export async function readOutreachSettings(): Promise<OutreachSettings> {
  const { data, error } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeSettings(data?.value as Partial<OutreachSettings> | undefined);
}

export async function writeOutreachSettings(settings: OutreachSettings) {
  const { error } = await db().from("settings").upsert({ key: KEY, value: normalizeSettings(settings), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** The public address of the site, for the unsubscribe link; null when NEXT_PUBLIC_SITE_URL is not set. */
export function siteUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  return url && /^https?:\/\//.test(url) ? url : null;
}

/** What still stops sending, as Slovak sentences; empty when everything is ready. */
export function missingForSending(s: OutreachSettings, mail: { smtp: boolean }): string[] {
  const missing: string[] = [];
  if (!mail.smtp) missing.push("Schránka nie je nastavená (Pošta → Nastavenie schránky), e-maily nie je odkiaľ odoslať.");
  if (!s.sender_name) missing.push("Chýba meno odosielateľa.");
  if (!s.company_name || !s.address) missing.push("Chýba názov firmy alebo adresa sídla do pätičky e-mailu (vyžaduje to zákon).");
  if (!siteUrl()) missing.push("Na serveri chýba NEXT_PUBLIC_SITE_URL, bez neho nefunguje odkaz na odhlásenie.");
  return missing;
}
