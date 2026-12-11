import { companyDomain } from "../inquiries";
import { db } from "../supabase/admin";
import type { MailProvider } from "./errors";
import { MS_IMAP_HOST, MS_IMAP_PORT, MS_SMTP_HOST, MS_SMTP_PORT, microsoftView, readMicrosoft, type MicrosoftView } from "./microsoft";
import { decryptSecret, encryptSecret } from "./secret";

/*
 * The mailbox is set up in the admin (Pošta → Nastavenie schránky) and stored in settings under 'mail_account', with the
 * password encrypted (secret.ts). The IMAP_* env vars still work as a fallback while nothing is stored there.
 * The password never leaves the server: pages only learn whether one is stored.
 * A Microsoft 365 mailbox connected with "Prihlásiť sa cez Microsoft" (microsoft.ts) takes precedence over both: it
 * logs in with OAuth tokens instead of a password.
 */

/** The env vars of the fallback; IMAP_PORT (default 993) and IMAP_SENT_FOLDER are optional. */
export const MAIL_ENV = ["IMAP_HOST", "IMAP_USER", "IMAP_PASSWORD"] as const;

/** Shown as the default address and used as the mailbox of the local preview. */
export const COMPANY_MAILBOX = "office@ktechnology.sk";

export const DEFAULT_HOST = "imap.m1.websupport.sk";
export const DEFAULT_PORT = 993;
/** SMTP for the e-mail campaigns: the same login, Websupport's smtp.m1.websupport.sk with TLS on 465. */
export const DEFAULT_SMTP_PORT = 465;

/** "imap.firma.sk" → "smtp.firma.sk"; any other host is kept (many providers use one host for both). */
export function defaultSmtpHost(imapHost: string): string {
  return imapHost.replace(/^imap\./i, "smtp.");
}

const KEY = "mail_account";

export type MailConfig = {
  /** "microsoft": IMAP/SMTP log in with an OAuth access token (XOAUTH2), `password` is empty. */
  provider: MailProvider;
  host: string;
  port: number;
  user: string;
  password: string;
  sentFolder: string | null;
  /** Outgoing mail (e-mail campaigns), with the same user and password. */
  smtpHost: string;
  smtpPort: number;
};

/** What the settings row holds; `password` is encrypted. */
type StoredAccount = {
  host: string;
  port: number;
  user: string;
  sent_folder: string | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  password: string;
  updated_at: string;
};

/** Safe for the browser: everything but the password. */
export type MailAccountView = {
  host: string;
  port: number;
  user: string;
  sentFolder: string;
  smtpHost: string;
  smtpPort: number;
  hasPassword: boolean;
  updatedAt: string | null;
};

export type MailSetup = {
  config: MailConfig | null;
  /** Where the working settings come from. */
  source: "microsoft" | "admin" | "env" | null;
  /** A stored account whose password cannot be decrypted (the key changed). */
  unreadable: boolean;
  /** What the form shows: the stored account, else the env values, else the Websupport defaults. */
  view: MailAccountView;
  /** The Microsoft 365 form. */
  microsoft: MicrosoftView;
};

/** Names (never values) of the fallback env vars that are empty. */
export function missingMailEnv(): string[] {
  return MAIL_ENV.filter((name) => !process.env[name]?.trim());
}

const envSmtp = (imapHost: string) => ({
  smtpHost: process.env.SMTP_HOST?.trim() || defaultSmtpHost(imapHost),
  smtpPort: Number(process.env.SMTP_PORT) || DEFAULT_SMTP_PORT,
});

/** The fallback from IMAP_* env vars (SMTP_HOST/SMTP_PORT optional), or null when one is missing. */
export function envMailConfig(): MailConfig | null {
  if (missingMailEnv().length) return null;
  const host = process.env.IMAP_HOST!.trim();
  return {
    host,
    port: Number(process.env.IMAP_PORT) || DEFAULT_PORT,
    user: process.env.IMAP_USER!.trim(),
    provider: "password",
    password: process.env.IMAP_PASSWORD!,
    sentFolder: process.env.IMAP_SENT_FOLDER?.trim() || null,
    ...envSmtp(host),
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
      smtp_host: v.smtp_host ? String(v.smtp_host) : null,
      smtp_port: Number(v.smtp_port) || null,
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
  return withMicrosoft(await passwordSetup());
}

async function withMicrosoft(setup: Omit<MailSetup, "microsoft">): Promise<MailSetup> {
  const ms = await readMicrosoft();
  const microsoft = microsoftView(ms, setup.view.user || COMPANY_MAILBOX);
  if (!ms || !microsoft.connected) return { ...setup, microsoft };
  const config: MailConfig = {
    provider: "microsoft",
    host: MS_IMAP_HOST,
    port: MS_IMAP_PORT,
    user: ms.user,
    password: "",
    sentFolder: ms.sentFolder,
    smtpHost: MS_SMTP_HOST,
    smtpPort: MS_SMTP_PORT,
  };
  return { ...setup, config, source: "microsoft", unreadable: false, microsoft };
}

async function passwordSetup(): Promise<Omit<MailSetup, "microsoft">> {
  const stored = await readStored();
  const env = envMailConfig();
  if (stored) {
    const password = stored.password ? decryptSecret(stored.password) : null;
    const smtpHost = stored.smtp_host || defaultSmtpHost(stored.host);
    const smtpPort = stored.smtp_port || DEFAULT_SMTP_PORT;
    const view: MailAccountView = {
      host: stored.host,
      port: stored.port,
      user: stored.user,
      sentFolder: stored.sent_folder ?? "",
      smtpHost,
      smtpPort,
      hasPassword: password !== null,
      updatedAt: stored.updated_at || null,
    };
    if (password !== null) {
      const config: MailConfig = { provider: "password", host: stored.host, port: stored.port, user: stored.user, password, sentFolder: stored.sent_folder, smtpHost, smtpPort };
      return { config, source: "admin", unreadable: false, view };
    }
    return { config: env, source: env ? "env" : null, unreadable: Boolean(stored.password), view };
  }
  const host = env?.host ?? process.env.IMAP_HOST?.trim() ?? DEFAULT_HOST;
  const view: MailAccountView = {
    host,
    port: env?.port ?? (Number(process.env.IMAP_PORT) || DEFAULT_PORT),
    user: env?.user ?? process.env.IMAP_USER?.trim() ?? COMPANY_MAILBOX,
    sentFolder: env?.sentFolder ?? "",
    ...envSmtp(host),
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
    smtp_host: config.smtpHost,
    smtp_port: config.smtpPort,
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
