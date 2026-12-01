/** A failure of the mail sync whose message is already Slovak and safe to show in the admin. */
export class MailStepError extends Error {}
/** A failed read or write of our own database during the sync. */
export class MailDbError extends Error {}

export const MAIL_ERROR = {
  auth: "Schránka odmietla prihlásenie. Skontrolujte používateľa (celú e-mailovú adresu) a heslo v nastavení schránky. Ak sú údaje správne, Websupport zrejme blokuje prihlásenie zo zahraničia (GEO ochrana): server admina beží v Nemecku, preto v admin.websupport.sk pri tejto schránke v Pokročilých nastaveniach → GEO ochrana pridajte Nemecko (zmena platí do 15 minút).",
  host: "Server pošty sa nenašiel. Skontrolujte server v nastavení schránky (pre Websupport imap.m1.websupport.sk).",
  network: "Nepodarilo sa spojiť so serverom pošty (sieť alebo časový limit). Skontrolujte server a port v nastavení schránky.",
  tls: "Šifrované spojenie so serverom pošty zlyhalo (certifikát). Skontrolujte server a port (993) v nastavení schránky.",
  db: "E-maily sa nepodarilo uložiť do databázy. Skontrolujte, či bola spustená migrácia supabase/migrations/0004_mail.sql; podrobnosti sú v logu servera.",
  /** Pošta and the overview, when lead_emails cannot be read. */
  read: "E-maily sa nepodarilo načítať z databázy. Ak ešte nebola spustená migrácia supabase/migrations/0004_mail.sql, spustite ju v Supabase (SQL Editor).",
  other: "Synchronizácia pošty zlyhala. Podrobnosti sú v logu servera.",
  smtpAuth: "Server odchádzajúcej pošty (SMTP) odmietol prihlásenie. Skontrolujte používateľa a heslo v nastavení schránky. Ak sú údaje správne, Websupport zrejme blokuje prihlásenie zo zahraničia (GEO ochrana): server admina beží v Nemecku, preto v admin.websupport.sk pri tejto schránke v Pokročilých nastaveniach → GEO ochrana pridajte Nemecko (zmena platí do 15 minút).",
  smtpHost: "Server odchádzajúcej pošty (SMTP) sa nenašiel. Skontrolujte ho v nastavení schránky (pre Websupport smtp.m1.websupport.sk).",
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

/** A short Slovak reason for a failed SMTP login or send. */
export function smtpErrorText(err: unknown): string {
  if (err instanceof MailStepError) return err.message;
  const e = (err ?? {}) as SmtpLikeError;
  const code = e.code ?? "";
  if (code === "EAUTH" || e.responseCode === 535) return MAIL_ERROR.smtpAuth;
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
export function mailErrorText(err: unknown): string {
  if (err instanceof MailStepError) return err.message;
  if (err instanceof MailDbError) return MAIL_ERROR.db;
  const e = (err ?? {}) as ImapLikeError;
  const code = e.code ?? "";
  if (e.authenticationFailed || e.serverResponseCode === "AUTHENTICATIONFAILED") return MAIL_ERROR.auth;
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
