import nodemailer, { type Transporter } from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailConfig } from "./config";
import { smtpAuth } from "./auth";
import { logText, smtpErrorText } from "./errors";
import { imapClient, sentFolder } from "./sync";

/*
 * Outgoing mail for the e-mail campaigns: SMTP with the mailbox's own login, so the e-mails come from the company
 * address and its domain's SPF/DKIM apply. Each sent e-mail is also put into the mailbox's sent folder over IMAP,
 * where people see it in their mail client and where the Pošta sync finds it (once: the Message-ID is the same).
 */

const TIMEOUT_MS = 20_000;

export async function transport(config: MailConfig, socketTimeout = TIMEOUT_MS * 2): Promise<Transporter> {
  return nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    // TLS from the start on 465; on 587/25 the connection must upgrade with STARTTLS.
    secure: config.smtpPort === 465,
    requireTLS: config.smtpPort !== 465,
    auth: await smtpAuth(config),
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout,
  });
}

export type SmtpTestResult = { ok: true } | { ok: false; error: string };

/** Logs in to the SMTP server without sending anything; never throws. */
export async function testSmtp(config: MailConfig): Promise<SmtpTestResult> {
  let t: Transporter | null = null;
  try {
    t = await transport(config);
    await t.verify();
    return { ok: true };
  } catch (err) {
    console.error("SMTP test failed:", logText(err));
    return { ok: false, error: smtpErrorText(err, config.provider) };
  } finally {
    t?.close();
  }
}

export type OutgoingMail = {
  fromName: string;
  to: string;
  toName?: string | null;
  subject: string;
  text: string;
  /** The HTML version next to the text one, with its inline images (referenced as cid:…). */
  html?: string;
  inline?: { cid: string; filename: string; contentType: string; content: Buffer }[];
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  headers?: Record<string, string>;
  /** False for a test: it is not put into the sent folder. */
  copyToSent?: boolean;
};

/** The raw RFC 822 message, built once so SMTP and the sent folder get the very same e-mail. */
async function compose(config: MailConfig, mail: OutgoingMail): Promise<Buffer> {
  const composer = new MailComposer({
    from: { name: mail.fromName, address: config.user },
    to: mail.toName ? { name: mail.toName, address: mail.to } : mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    attachments: mail.inline?.map((a) => ({ ...a, contentDisposition: "inline" as const })),
    messageId: mail.messageId,
    inReplyTo: mail.inReplyTo ?? undefined,
    references: mail.references?.length ? mail.references : undefined,
    headers: mail.headers,
    date: new Date(),
  });
  return composer.compile().build();
}

/**
 * Sends one e-mail and returns the sent folder it was copied to (null when the copy failed: the e-mail went out
 * anyway, and the campaign records it itself). Throws the SMTP error when the server did not take it.
 */
export async function sendMail(config: MailConfig, mail: OutgoingMail): Promise<{ folder: string | null }> {
  const raw = await compose(config, mail);
  const t = await transport(config);
  try {
    await t.sendMail({ envelope: { from: config.user, to: [mail.to] }, raw });
  } finally {
    t.close();
  }
  if (mail.copyToSent === false) return { folder: null };
  return storeSent(config, raw);
}

/**
 * Puts a sent e-mail into the sent folder and returns that folder (null when it failed: the e-mail went out anyway).
 * Microsoft 365 saves mail sent over SMTP into Sent Items by itself, so there the folder is only looked up: a copy
 * of our own would show the e-mail twice.
 */
export async function storeSent(config: MailConfig, raw: Buffer): Promise<{ folder: string | null }> {
  try {
    const client = await imapClient(config);
    await client.connect();
    try {
      const folder = await sentFolder(client, config.sentFolder);
      if (config.provider !== "microsoft") await client.append(folder, raw, ["\\Seen"]);
      return { folder };
    } finally {
      await client.logout().catch(() => client.close());
    }
  } catch (err) {
    console.error("Copy to the sent folder failed:", logText(err));
    return { folder: null };
  }
}
