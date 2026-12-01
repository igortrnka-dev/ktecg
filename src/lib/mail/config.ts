import { companyDomain } from "../inquiries";
import { db } from "../supabase/admin";
import { decryptSecret, encryptSecret } from "./secret";

/*
 * The mailbox is set up in the admin (Pošta → Nastavenie schránky) and stored in settings under 'mail_account', with the
 * password encrypted (secret.ts). The IMAP_* env vars still work as a fallback while nothing is stored there.
 * The password never leaves the server: pages only learn whether one is stored.
 */

/** The env vars of the fallback; IMAP_PORT (default 993) and IMAP_SENT_FOLDER are optional. */
export const MAIL_ENV = ["IMAP_HOST", "IMAP_USER", "IMAP_PASSWORD"] as const;

/** Shown as the default address and used as the mailbox of the local preview. */
export const COMPANY_MAILBOX = "office@ktechnology.sk";

export const DEFAULT_HOST = "imap.websupport.sk";
export const DEFAULT_PORT = 993;

const KEY = "mail_account";

export type MailConfig = { host: string; port: number; user: string; password: string; sentFolder: string | null };

/** What the settings row holds; `password` is encrypted. */
type StoredAccount = { host: string; port: number; user: string; sent_folder: string | null; password: string; updated_at: string };

/** Safe for the browser: everything but the password. */
export type MailAccountView = {
  host: string;
  port: number;
  user: string;
  sentFolder: string;
  hasPassword: boolean;
  updatedAt: string | null;
};

export type MailSetup = {
  config: MailConfig | null;
  /** Where the working settings come from. */
  source: "admin" | "env" | null;
  /** A stored account whose password cannot be decrypted (the key changed). */
  unreadable: boolean;
  /** What the form shows: the stored account, else the env values, else the Websupport defaults. */
  view: MailAccountView;
};

/** Names (never values) of the fallback env vars that are empty. */
export function missingMailEnv(): string[] {
  return MAIL_ENV.filter((name) => !process.env[name]?.trim());
}

/** The fallback from IMAP_* env vars, or null when one is missing. */
export function envMailConfig(): MailConfig | null {
  if (missingMailEnv().length) return null;
  return {
    host: process.env.IMAP_HOST!.trim(),
    port: Number(process.env.IMAP_PORT) || DEFAULT_PORT,
    user: process.env.IMAP_USER!.trim(),
    password: process.env.IMAP_PASSWORD!,
    sentFolder: process.env.IMAP_SENT_FOLDER?.trim() || null,
  };
}

async function readStored(): Promise<StoredAccount | null> {
  try {
    const { data, error } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(error.message);
    const v = data?.value as Partial<StoredAccount> | undefined;
    if (!v || typeof v !== "object" || !v.host || !v.user) return null;
    return {
      host: String(v.host),
      port: Number(v.port) || DEFAULT_PORT,
      user: String(v.user),
      sent_folder: v.sent_folder ? String(v.sent_folder) : null,
      password: String(v.password ?? ""),
      updated_at: String(v.updated_at ?? ""),
    };
  } catch (err) {
    // Without the database (no keys yet) the env fallback still works.
    console.error("Mail settings could not be read:", err instanceof Error ? err.message : err);
    return null;
  }
}

export async function mailSetup(): Promise<MailSetup> {
  const stored = await readStored();
  const env = envMailConfig();
  if (stored) {
    const password = stored.password ? decryptSecret(stored.password) : null;
    const view: MailAccountView = {
      host: stored.host,
      port: stored.port,
      user: stored.user,
      sentFolder: stored.sent_folder ?? "",
      hasPassword: password !== null,
      updatedAt: stored.updated_at || null,
    };
    if (password !== null) {
      return { config: { host: stored.host, port: stored.port, user: stored.user, password, sentFolder: stored.sent_folder }, source: "admin", unreadable: false, view };
    }
    return { config: env, source: env ? "env" : null, unreadable: Boolean(stored.password), view };
  }
  const view: MailAccountView = {
    host: env?.host ?? process.env.IMAP_HOST?.trim() ?? DEFAULT_HOST,
    port: env?.port ?? (Number(process.env.IMAP_PORT) || DEFAULT_PORT),
    user: env?.user ?? process.env.IMAP_USER?.trim() ?? COMPANY_MAILBOX,
    sentFolder: env?.sentFolder ?? "",
    hasPassword: false,
    updatedAt: null,
  };
  return { config: env, source: env ? "env" : null, unreadable: false, view };
}

export async function mailConfig(): Promise<MailConfig | null> {
  return (await mailSetup()).config;
}

export async function mailConfigured(): Promise<boolean> {
  return Boolean(await mailConfig());
}

/** The password stored in the admin, decrypted; for a test or save that leaves the password field empty. */
export async function storedPassword(): Promise<string | null> {
  const stored = await readStored();
  return stored?.password ? decryptSecret(stored.password) : null;
}

/** Saves the account; the password is encrypted here. Returns whether the mailbox (host or user) changed. */
export async function saveMailAccount(config: MailConfig): Promise<boolean> {
  const before = await readStored();
  const value: StoredAccount = {
    host: config.host,
    port: config.port,
    user: config.user,
    sent_folder: config.sentFolder,
    password: encryptSecret(config.password),
    updated_at: new Date().toISOString(),
  };
  const { error } = await db().from("settings").upsert({ key: KEY, value, updated_at: value.updated_at });
  if (error) throw new Error(error.message);
  const prev = before ?? envMailConfig();
  return !prev || prev.host.toLowerCase() !== config.host.toLowerCase() || prev.user.toLowerCase() !== config.user.toLowerCase();
}

export async function deleteMailAccount() {
  const { error } = await db().from("settings").delete().eq("key", KEY);
  if (error) throw new Error(error.message);
}

/** The company's own address (lowercased); mail from it counts as sent. */
export function ownAddress(config: MailConfig | null): string {
  return (config?.user || COMPANY_MAILBOX).toLowerCase();
}

/** KTechnology's own domain: its addresses never match a lead. */
export function ownDomain(config: MailConfig | null): string | null {
  return companyDomain(ownAddress(config));
}
