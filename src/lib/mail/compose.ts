import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailConfig } from "./config";
import { logText } from "./errors";
import { imapClient, sentFolder } from "./sync";
import { db } from "../supabase/admin";
import { readOutreachSettings } from "../outreach/settings";

/*
 * Schránka → Nová správa / Odpovedať / Preposlať: one e-mail written by hand, sent over SMTP with the mailbox's own
 * login and then put into the sent folder over IMAP, so it shows in Odoslaná pošta and in every mail client.
 */

const TIMEOUT_MS = 20_000;
/** Websupport accepts messages up to about 50 MB; base64 makes attachments a third larger. */
export const MAX_ATTACHMENTS_BYTES = 20 * 1024 * 1024;
const SIGNATURE_KEY = "mail_signature";

export type ComposeAttachment = { filename: string; contentType: string; content: Buffer };
export type ComposedMail = {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo: string | null;
  references: string[];
  attachments: ComposeAttachment[];
};

/** The plain-text signature added under new e-mails; by default the campaign sender and company. */
export async function readSignature(): Promise<string> {
  const { data } = await db().from("settings").select("value").eq("key", SIGNATURE_KEY).maybeSingle();
  if (typeof data?.value === "string") return data.value;
  const s = await readOutreachSettings().catch(() => null);
  return [s?.sender_name, s?.company_name, s?.website].filter(Boolean).join("\n");
}

export async function writeSignature(text: string) {
  const { error } = await db().from("settings").upsert({ key: SIGNATURE_KEY, value: text.slice(0, 2000), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

async function senderName(): Promise<string | undefined> {
  const s = await readOutreachSettings().catch(() => null);
  return s?.sender_name || s?.company_name || undefined;
}

/** Sends the e-mail and copies it to the sent folder; returns that folder (null when only the copy failed). */
export async function sendComposed(config: MailConfig, mail: ComposedMail): Promise<{ folder: string | null }> {
  const domain = config.user.split("@")[1] || "localhost";
  const composer = new MailComposer({
    from: { name: (await senderName()) ?? "", address: config.user },
    to: mail.to,
    cc: mail.cc.length ? mail.cc : undefined,
    subject: mail.subject,
    text: mail.text,
    messageId: `<${randomUUID()}@${domain}>`,
    inReplyTo: mail.inReplyTo ?? undefined,
    references: mail.references.length ? mail.references : undefined,
    attachments: mail.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    date: new Date(),
  });
  // Bcc goes only into the SMTP envelope, never into the headers.
  const raw = await composer.compile().build();

  const transport = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    requireTLS: config.smtpPort !== 465,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS * 3,
  });
  try {
    await transport.sendMail({ envelope: { from: config.user, to: [...mail.to, ...mail.cc, ...mail.bcc] }, raw });
  } finally {
    transport.close();
  }

  try {
    const client = imapClient(config);
    await client.connect();
    try {
      const folder = await sentFolder(client, config.sentFolder);
      await client.append(folder, raw, ["\\Seen"]);
      return { folder };
    } finally {
      await client.logout().catch(() => client.close());
    }
  } catch (err) {
    console.error("Schránka: copy to the sent folder failed:", logText(err));
    return { folder: null };
  }
}
