import { randomBytes } from "node:crypto";
import { db } from "../supabase/admin";
import { MS_ERROR, MailStepError } from "./errors";
import { decryptSecret, encryptSecret } from "./secret";

/*
 * Microsoft 365 (Exchange Online) mailbox over IMAP and SMTP with OAuth 2.0 (XOAUTH2): Microsoft turned off password
 * login for IMAP/SMTP. The owner registers an app in Microsoft Entra (delegated permissions IMAP.AccessAsUser.All,
 * SMTP.Send, offline_access), saves its IDs here and signs in once with the mailbox's account
 * ("Prihlásiť sa cez Microsoft"). The refresh token is stored encrypted in settings under 'mail_microsoft' and keeps
 * the sync running; every 15-minute sync renews it, so it does not expire while the admin runs.
 */

export const MS_IMAP_HOST = "outlook.office365.com";
export const MS_IMAP_PORT = 993;
export const MS_SMTP_HOST = "smtp.office365.com";
export const MS_SMTP_PORT = 587;

const KEY = "mail_microsoft";
const SCOPES = ["offline_access", "https://outlook.office.com/IMAP.AccessAsUser.All", "https://outlook.office.com/SMTP.Send"];
/** The path Microsoft sends the sign-in back to; it must be added as a Web redirect URI in the app registration. */
export const MS_CALLBACK_PATH = "/admin/mail/microsoft";
/** Holds the sign-in's random state until Microsoft returns. */
export const MS_STATE_COOKIE = "kt_ms_state";

type Stored = {
  tenant: string;
  client_id: string;
  /** Encrypted. */
  client_secret: string;
  user: string;
  /** Encrypted; empty until the first sign-in. */
  refresh_token: string;
  sent_folder: string | null;
  connected_at: string | null;
  updated_at: string;
};

export type MicrosoftAccount = {
  tenant: string;
  clientId: string;
  clientSecret: string | null;
  user: string;
  refreshToken: string | null;
  sentFolder: string | null;
  connectedAt: string | null;
  updatedAt: string;
};

/** Safe for the browser: no secret or token, only whether they are stored. */
export type MicrosoftView = {
  tenant: string;
  clientId: string;
  user: string;
  sentFolder: string;
  hasSecret: boolean;
  connected: boolean;
  /** Stored, but the secret or token cannot be decrypted (the server key changed). */
  unreadable: boolean;
  connectedAt: string | null;
};

export async function readMicrosoft(): Promise<MicrosoftAccount | null> {
  try {
    const { data, error } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(error.message);
    const v = data?.value as Partial<Stored> | undefined;
    if (!v || typeof v !== "object" || !v.client_id || !v.user) return null;
    return {
      tenant: String(v.tenant ?? ""),
      clientId: String(v.client_id),
      clientSecret: v.client_secret ? decryptSecret(String(v.client_secret)) : null,
      user: String(v.user),
      refreshToken: v.refresh_token ? decryptSecret(String(v.refresh_token)) : null,
      sentFolder: v.sent_folder ? String(v.sent_folder) : null,
      connectedAt: v.connected_at ? String(v.connected_at) : null,
      updatedAt: String(v.updated_at ?? ""),
    };
  } catch (err) {
    console.error("Microsoft 365 settings could not be read:", err instanceof Error ? err.message : err);
    return null;
  }
}

export function microsoftView(account: MicrosoftAccount | null, fallbackUser: string): MicrosoftView {
  return {
    tenant: account?.tenant || fallbackUser.split("@")[1] || "",
    clientId: account?.clientId ?? "",
    user: account?.user ?? fallbackUser,
    sentFolder: account?.sentFolder ?? "",
    hasSecret: Boolean(account?.clientSecret),
    connected: Boolean(account?.clientSecret && account.refreshToken),
    unreadable: Boolean(account && (!account.clientSecret || (account.connectedAt && !account.refreshToken))),
    connectedAt: account?.connectedAt ?? null,
  };
}

async function write(account: MicrosoftAccount) {
  const value: Stored = {
    tenant: account.tenant,
    client_id: account.clientId,
    client_secret: account.clientSecret ? encryptSecret(account.clientSecret) : "",
    user: account.user,
    refresh_token: account.refreshToken ? encryptSecret(account.refreshToken) : "",
    sent_folder: account.sentFolder,
    connected_at: account.connectedAt,
    updated_at: new Date().toISOString(),
  };
  const { error } = await db().from("settings").upsert({ key: KEY, value, updated_at: value.updated_at });
  if (error) throw new Error(error.message);
}

/**
 * Saves the app registration; a sign-in follows. An empty secret keeps the stored one. Changing the app, tenant or
 * address drops the old sign-in. Returns whether the mailbox address changed.
 */
export async function saveMicrosoftApp(input: { tenant: string; clientId: string; clientSecret: string | null; user: string; sentFolder: string | null }): Promise<boolean> {
  const before = await readMicrosoft();
  const same = before && before.tenant === input.tenant && before.clientId === input.clientId && before.user.toLowerCase() === input.user.toLowerCase();
  const secret = input.clientSecret || before?.clientSecret || null;
  await write({
    tenant: input.tenant,
    clientId: input.clientId,
    clientSecret: secret,
    user: input.user,
    sentFolder: input.sentFolder,
    refreshToken: same ? before.refreshToken : null,
    connectedAt: same ? before.connectedAt : null,
    updatedAt: "",
  });
  cache = null;
  return !before || before.user.toLowerCase() !== input.user.toLowerCase();
}

export async function deleteMicrosoft() {
  const { error } = await db().from("settings").delete().eq("key", KEY);
  if (error) throw new Error(error.message);
  cache = null;
}

/** Fresh random value for the sign-in's state cookie (protects the callback from forged requests). */
export function newState(): string {
  return randomBytes(24).toString("base64url");
}

const authority = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;

export function authorizeUrl(account: MicrosoftAccount, redirectUri: string, state: string): string {
  const url = new URL(`${authority(account.tenant)}/authorize`);
  url.search = new URLSearchParams({
    client_id: account.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    response_mode: "query",
    scope: SCOPES.join(" "),
    state,
    login_hint: account.user,
    prompt: "select_account",
  }).toString();
  return url.href;
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string; error_codes?: number[] };

async function tokenRequest(account: MicrosoftAccount, params: Record<string, string>): Promise<TokenResponse & { access_token: string }> {
  if (!account.clientSecret) throw new MailStepError(MS_ERROR.secretMissing);
  let res: Response;
  try {
    res = await fetch(`${authority(account.tenant)}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: account.clientId, client_secret: account.clientSecret, scope: SCOPES.join(" "), ...params }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error("Microsoft token request failed:", err instanceof Error ? err.message : err);
    throw new MailStepError(MS_ERROR.network);
  }
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !body.access_token) {
    // error_description has no secrets, only the AADSTS code and a trace id.
    console.error("Microsoft token error:", body.error, body.error_description?.split("\r\n")[0]);
    throw new MailStepError(tokenErrorText(body));
  }
  return body as TokenResponse & { access_token: string };
}

/** Slovak text for an AADSTS error of the token endpoint. */
export function tokenErrorText(body: { error?: string; error_description?: string }): string {
  const d = body.error_description ?? "";
  if (/AADSTS7000215|AADSTS7000222|invalid_client/.test(d) || body.error === "invalid_client") return MS_ERROR.secret;
  if (/AADSTS700016|AADSTS90002|AADSTS900023|AADSTS90013/.test(d)) return MS_ERROR.app;
  if (/AADSTS50011/.test(d)) return MS_ERROR.redirect;
  if (/AADSTS65001|AADSTS65004|consent/i.test(d)) return MS_ERROR.consent;
  if (body.error === "invalid_grant" || /AADSTS70008|AADSTS700082|AADSTS50173|AADSTS50076|AADSTS50079/.test(d)) return MS_ERROR.signIn;
  return MS_ERROR.other;
}

/** "Prihlásiť sa cez Microsoft" came back with a code: trades it for tokens and stores the refresh token. */
export async function completeSignIn(code: string, redirectUri: string): Promise<void> {
  const account = await readMicrosoft();
  if (!account) throw new MailStepError("Najprv uložte údaje aplikácie Microsoft 365 v nastavení schránky.");
  const tokens = await tokenRequest(account, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
  if (!tokens.refresh_token) throw new MailStepError(MS_ERROR.consent);
  await write({ ...account, refreshToken: tokens.refresh_token, connectedAt: new Date().toISOString() });
  cache = { token: tokens.access_token, expires: Date.now() + (tokens.expires_in ?? 3600) * 1000 };
}

let cache: { token: string; expires: number } | null = null;
let refreshing: Promise<string> | null = null;

/** A valid access token for IMAP and SMTP (cached until five minutes before it expires). */
export async function microsoftAccessToken(): Promise<string> {
  if (cache && cache.expires - 5 * 60_000 > Date.now()) return cache.token;
  refreshing ??= (async () => {
    const account = await readMicrosoft();
    if (!account?.refreshToken) throw new MailStepError(MS_ERROR.signIn);
    const tokens = await tokenRequest(account, { grant_type: "refresh_token", refresh_token: account.refreshToken });
    // Microsoft sends a new refresh token each time; keeping it extends the sign-in.
    if (tokens.refresh_token && tokens.refresh_token !== account.refreshToken) {
      await write({ ...account, refreshToken: tokens.refresh_token }).catch((err) =>
        console.error("Microsoft refresh token could not be stored:", err instanceof Error ? err.message : err),
      );
    }
    cache = { token: tokens.access_token, expires: Date.now() + (tokens.expires_in ?? 3600) * 1000 };
    return tokens.access_token;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}
