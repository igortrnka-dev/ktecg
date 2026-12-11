/** A failure of the mail sync whose message is already Slovak and safe to show in the admin. */
export class MailStepError extends Error {}
/** A failed read or write of our own database during the sync. */
export class MailDbError extends Error {}

const ADMIN_CENTER = "Centrum spravovania Microsoft 365 (admin.microsoft.com) → Používatelia → Aktívni používatelia → schránka → Pošta → Spravovať e-mailové aplikácie";

export const MS_ERROR = {
  signIn: "Prihlásenie do Microsoft 365 chýba, vypršalo alebo bolo zrušené. V Pošta → Nastavenie schránky kliknite na „Prihlásiť sa cez Microsoft“ a prihláste sa účtom schránky.",
  secret: "Microsoft odmietol tajný kľúč aplikácie (client secret je nesprávny alebo vypršal). V Microsoft Entra → Registrácie aplikácií → aplikácia → Certifikáty a tajné kľúče vytvorte nový, vložte jeho Hodnotu (nie ID) do nastavenia schránky a prihláste sa znova.",
  secretMissing: "Chýba tajný kľúč aplikácie (client secret). Vložte ho v Pošta → Nastavenie schránky a prihláste sa cez Microsoft.",
  app: "Microsoft nenašiel aplikáciu alebo organizáciu. Skontrolujte ID aplikácie (klienta) a ID adresára (nájomníka) v nastavení schránky; oboje je na stránke Prehľad aplikácie v Microsoft Entra.",
  redirect: "Adresa návratu (redirect URI) v registrácii aplikácie nesedí. V Microsoft Entra → aplikácia → Overovanie pridajte presne adresu, ktorú ukazuje nastavenie schránky.",
  consent: "Aplikácia nemá povolené oprávnenia. V Microsoft Entra → aplikácia → Povolenia rozhrania API pridajte IMAP.AccessAsUser.All, SMTP.Send a offline_access, kliknite na „Udeliť súhlas správcu“ a prihláste sa znova.",
  network: "Nepodarilo sa spojiť s prihlasovaním Microsoftu (sieť alebo časový limit). Skúste to o chvíľu znova.",
  other: "Prihlásenie do Microsoft 365 zlyhalo. Podrobnosti sú v logu servera.",
  imapAuth: `Microsoft 365 odmietol prihlásenie do schránky cez IMAP. Skontrolujte, či má schránka zapnutý IMAP (${ADMIN_CENTER} → IMAP), a prihláste sa znova cez „Prihlásiť sa cez Microsoft“ účtom tejto schránky. Zmena v Microsoft 365 sa prejaví do hodiny.`,
  smtpAuth: `Microsoft 365 odmietol odosielanie (SMTP). Zapnite pre schránku Overený SMTP (${ADMIN_CENTER} → Overený SMTP), uložte a o pár minút skúste znova. Ak to nepomôže, prihláste sa znova cez „Prihlásiť sa cez Microsoft“.`,
};

export const MAIL_ERROR = {
  auth: "Schránka odmietla prihlásenie. Skontrolujte používateľa (celú e-mailovú adresu) a heslo v nastavení schránky. Pri schránke vo Websupporte môže prihlásenie zo zahraničia blokovať GEO ochrana (server admina beží v Nemecku). Ak je schránka v Microsoft 365, heslo nefunguje: pripojte ju cez „Microsoft 365“ v nastavení schránky.",
  host: "Server pošty sa nenašiel. Skontrolujte server v nastavení schránky (napr. outlook.office365.com pre Microsoft 365).",
  network: "Nepodarilo sa spojiť so serverom pošty (sieť alebo časový limit). Skontrolujte server a port v nastavení schránky.",
  tls: "Šifrované spojenie so serverom pošty zlyhalo (certifikát). Skontrolujte server a port (993) v nastavení schránky.",
  db: "E-maily sa nepodarilo uložiť do databázy. Skontrolujte, či bola spustená migrácia supabase/migrations/0004_mail.sql; podrobnosti sú v logu servera.",
  /** Pošta and the overview, when lead_emails cannot be read. */
  read: "E-maily sa nepodarilo načítať z databázy. Ak ešte nebola spustená migrácia supabase/migrations/0004_mail.sql, spustite ju v Supabase (SQL Editor).",
  other: "Synchronizácia pošty zlyhala. Podrobnosti sú v logu servera.",
  smtpAuth: "Server odchádzajúcej pošty (SMTP) odmietol prihlásenie. Skontrolujte používateľa a heslo v nastavení schránky. Pri schránke vo Websupporte môže prihlásenie zo zahraničia blokovať GEO ochrana (server admina beží v Nemecku). Ak je schránka v Microsoft 365, pripojte ju cez „Microsoft 365“ v nastavení schránky.",
  smtpHost: "Server odchádzajúcej pošty (SMTP) sa nenašiel. Skontrolujte ho v nastavení schránky (pre Microsoft 365 smtp.office365.com).",
  smtpNetwork: "Nepodarilo sa spojiť so serverom odchádzajúcej pošty (SMTP). Skontrolujte server a port (465) v nastavení schránky.",
  smtpTls: "Šifrované spojenie so serverom odchádzajúcej pošty (SMTP) zlyhalo. Skontrolujte server a port (465 so SSL, 587 so STARTTLS).",
  smtpOther: "Odoslanie e-mailu zlyhalo. Podrobnosti sú v logu servera.",
};

type SmtpLikeError = { code?: string; responseCode?: number; command?: string; message?: string };

/** Whether the server refused this recipient for good (5xx to RCPT TO, e.g. the mailbox does not exist). */
export function isRecipientRejected(err: unknown): boolean {
  const e = (err ?? {}) as SmtpLikeError;
  return e.code === "EENVELOPE" || (Number(e.responseCode) >= 550 && Number(e.responseCode) < 560 && /RCPT/i.test(e.command ?? ""));
}

/** Which login the mailbox uses; Microsoft 365 gets its own hints. */
export type MailProvider = "password" | "microsoft";

/** A short Slovak reason for a failed SMTP login or send. */
export function smtpErrorText(err: unknown, provider?: MailProvider): string {
  if (err instanceof MailStepError) return err.message;
  const e = (err ?? {}) as SmtpLikeError;
  const code = e.code ?? "";
  if (code === "EAUTH" || e.responseCode === 535) return provider === "microsoft" ? MS_ERROR.smtpAuth : MAIL_ERROR.smtpAuth;
  if (code === "EDNS" || code === "ENOTFOUND" || code === "EAI_AGAIN") return MAIL_ERROR.smtpHost;
  if (code === "ETLS" || /CERT|SELF_SIGNED|ERR_TLS|ERR_SSL/.test(code)) return MAIL_ERROR.smtpTls;
  if (code === "ECONNECTION" || code === "ESOCKET" || NETWORK.has(code)) return MAIL_ERROR.smtpNetwork;
  if (isRecipientRejected(err)) return `Server adresu príjemcu odmietol${e.responseCode ? ` (${e.responseCode})` : ""}.`;
  return MAIL_ERROR.smtpOther;
}

const NETWORK = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EPIPE",
  "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "UPGRADE_TIMEOUT", "ETIMEOUT",
  "NoConnection", "EConnectionClosed", "ClosedAfterConnectTLS", "ClosedAfterConnectText",
]);

type ImapLikeError = { code?: string; authenticationFailed?: boolean; serverResponseCode?: string; tlsFailed?: boolean; message?: string };

/** A short Slovak reason for the admin; the raw error belongs in the server log. */
export function mailErrorText(err: unknown, provider?: MailProvider): string {
  if (err instanceof MailStepError) return err.message;
  if (err instanceof MailDbError) return MAIL_ERROR.db;
  const e = (err ?? {}) as ImapLikeError;
  const code = e.code ?? "";
  if (e.authenticationFailed || e.serverResponseCode === "AUTHENTICATIONFAILED") return provider === "microsoft" ? MS_ERROR.imapAuth : MAIL_ERROR.auth;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return MAIL_ERROR.host;
  if (e.tlsFailed || /CERT|SELF_SIGNED|VERIFY|ISSUER|ERR_TLS|ERR_SSL/.test(code)) return MAIL_ERROR.tls;
  if (NETWORK.has(code)) return MAIL_ERROR.network;
  return MAIL_ERROR.other;
}

/** Code and message only: never the request, which for LOGIN would carry the password. */
export function logText(err: unknown): string {
  const e = (err ?? {}) as ImapLikeError;
  return [e.code, e.serverResponseCode, e.message].filter(Boolean).join(" ") || String(err);
}
