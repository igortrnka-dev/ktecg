import type { ImapFlow, ListResponse } from "imapflow";
import { simpleParser } from "mailparser";
import type { MailConfig } from "./config";
import { logText, mailErrorText } from "./errors";
import { imapClient } from "./sync";

/*
 * Schránka: reads the company mailbox for the admin's webmail view. Read-only like the sync: folders are opened with
 * EXAMINE and bodies are fetched with BODY.PEEK, so nothing is marked read, moved or deleted.
 */

export const PAGE_SIZE = 50;
const MAX_SOURCE = 15 * 1024 * 1024;

export type FolderInfo = { path: string; name: string; label: string; specialUse: string | null; depth: number; messages: number; unseen: number };
export type MessageSummary = {
  uid: number;
  from: string;
  fromAddress: string;
  to: string;
  subject: string;
  date: string | null;
  seen: boolean;
  flagged: boolean;
  attachments: boolean;
  size: number;
};
export type MessageList = { total: number; page: number; pages: number; messages: MessageSummary[] };
export type Attachment = { index: number; filename: string; contentType: string; size: number };
export type FullMessage = {
  uid: number;
  subject: string;
  from: string;
  to: string;
  cc: string;
  replyTo: string;
  date: string | null;
  text: string;
  html: string | null;
  attachments: Attachment[];
  /** For replies: the Message-ID and thread, and the bare addresses. */
  messageId: string | null;
  references: string[];
  fromAddresses: string[];
  toAddresses: string[];
  ccAddresses: string[];
  replyToAddresses: string[];
};

const SPECIAL_LABEL: Record<string, string> = {
  "\\Inbox": "Doručená pošta",
  "\\Sent": "Odoslaná pošta",
  "\\Drafts": "Koncepty",
  "\\Junk": "Spam",
  "\\Trash": "Kôš",
  "\\Archive": "Archív",
};
const SPECIAL_ORDER = ["\\Inbox", "\\Drafts", "\\Sent", "\\Archive", "\\Junk", "\\Trash"];

export class BrowseError extends Error {}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Rough plain text of an HTML-only e-mail, for quoting it in a reply or forward. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(parseInt(e.slice(e[1] === "x" || e[1] === "X" ? 2 : 1), e[1] === "x" || e[1] === "X" ? 16 : 10) || 32) : (ENTITIES[e.toLowerCase()] ?? m))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Opens a connection, runs `fn` and always logs out; IMAP errors become a Slovak BrowseError. */
async function withClient<T>(config: MailConfig, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  let client: ImapFlow;
  try {
    client = await imapClient(config);
    await client.connect();
  } catch (err) {
    console.error("Schránka: connect failed:", logText(err));
    throw new BrowseError(mailErrorText(err, config.provider));
  }
  try {
    return await fn(client);
  } catch (err) {
    if (err instanceof BrowseError) throw err;
    console.error("Schránka:", logText(err));
    throw new BrowseError(mailErrorText(err, config.provider));
  } finally {
    await client.logout().catch(() => client.close());
  }
}

/** Nesting level for indenting; folders under INBOX ("INBOX.Sent") count from the top. */
function depthOf(f: ListResponse): number {
  const delim = f.delimiter || "/";
  const parts = f.path.split(delim).length - 1;
  return Math.max(0, f.path.toUpperCase().startsWith(`INBOX${delim}`) ? parts - 1 : parts);
}

function folderInfo(f: ListResponse): FolderInfo {
  const special = f.path.toUpperCase() === "INBOX" ? "\\Inbox" : (f.specialUse ?? null);
  return {
    path: f.path,
    name: f.name,
    label: (special && SPECIAL_LABEL[special]) || f.name,
    specialUse: special,
    depth: depthOf(f),
    messages: f.status?.messages ?? 0,
    unseen: f.status?.unseen ?? 0,
  };
}

/** Folders with message and unread counts; special folders first, then the rest by name. */
export async function listFolders(config: MailConfig): Promise<FolderInfo[]> {
  return withClient(config, async (client) => {
    const list = await client.list({ statusQuery: { messages: true, unseen: true } });
    const folders = list.filter((f) => !f.flags.has("\\Noselect") && !f.flags.has("\\NonExistent")).map(folderInfo);
    const rank = (f: FolderInfo) => {
      const i = f.specialUse ? SPECIAL_ORDER.indexOf(f.specialUse) : -1;
      return i === -1 ? SPECIAL_ORDER.length : i;
    };
    return folders.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path, "sk"));
  });
}

const person = (a?: { name?: string; address?: string }) => (a ? a.name?.trim() || a.address || "" : "");
const people = (list?: { name?: string; address?: string }[]) => (list ?? []).map(person).filter(Boolean).join(", ");

function hasAttachments(structure: unknown): boolean {
  const s = structure as { disposition?: string; childNodes?: unknown[] } | undefined;
  if (!s) return false;
  if (s.disposition === "attachment") return true;
  return (s.childNodes ?? []).some(hasAttachments);
}

/** One page of a folder, newest first; with `query`, only messages whose sender, recipient or subject match. */
export async function listMessages(config: MailConfig, folder: string, page: number, query: string): Promise<MessageList> {
  return withClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true }).catch(() => {
      throw new BrowseError(`Priečinok „${folder}“ sa v schránke nenašiel.`);
    });
    try {
      const q = query.trim();
      const found = q
        ? await client.search({ or: [{ from: q }, { to: q }, { subject: q }] }, { uid: true })
        : await client.search({ all: true }, { uid: true });
      const uids = (found || []).sort((a, b) => b - a);
      const total = uids.length;
      const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const current = Math.min(Math.max(1, page), pages);
      const slice = uids.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
      const messages: MessageSummary[] = [];
      if (slice.length) {
        for await (const msg of client.fetch(slice, { uid: true, envelope: true, flags: true, size: true, internalDate: true, bodyStructure: true }, { uid: true })) {
          const env = msg.envelope ?? {};
          const date = env.date ?? msg.internalDate;
          messages.push({
            uid: msg.uid,
            from: person(env.from?.[0]),
            fromAddress: env.from?.[0]?.address ?? "",
            to: people(env.to),
            subject: env.subject?.trim() || "",
            date: date ? new Date(date).toISOString() : null,
            seen: msg.flags?.has("\\Seen") ?? false,
            flagged: msg.flags?.has("\\Flagged") ?? false,
            attachments: hasAttachments(msg.bodyStructure),
            size: msg.size ?? 0,
          });
        }
      }
      messages.sort((a, b) => b.uid - a.uid);
      return { total, page: current, pages, messages };
    } finally {
      lock.release();
    }
  });
}

async function source(client: ImapFlow, folder: string, uid: number): Promise<Buffer | null> {
  const lock = await client.getMailboxLock(folder, { readOnly: true }).catch(() => {
    throw new BrowseError(`Priečinok „${folder}“ sa v schránke nenašiel.`);
  });
  try {
    // fetchOne with BODY.PEEK (source) leaves the message unread.
    const msg = await client.fetchOne(String(uid), { uid: true, source: true, size: true }, { uid: true });
    if (!msg || !msg.source) return null;
    if ((msg.size ?? msg.source.length) > MAX_SOURCE) throw new BrowseError("Správa je väčšia ako 15 MB, otvorte ju vo webmaile.");
    return msg.source;
  } finally {
    lock.release();
  }
}

/** The whole message, parsed; null when it no longer exists. Nothing is marked read. */
export async function readMessage(config: MailConfig, folder: string, uid: number): Promise<FullMessage | null> {
  return withClient(config, async (client) => {
    const raw = await source(client, folder, uid);
    if (!raw) return null;
    const parsed = await simpleParser(raw);
    const addr = (v: unknown) => [v ?? []].flat().map((o) => (o as { text?: string }).text ?? "").filter(Boolean).join(", ");
    const bare = (v: unknown) =>
      [v ?? []].flat().flatMap((o) => ((o as { value?: { address?: string }[] }).value ?? []).map((a) => a.address?.trim().toLowerCase() ?? "")).filter(Boolean);
    const refs = parsed.references ? [parsed.references].flat() : [];
    return {
      uid,
      subject: parsed.subject?.trim() || "",
      from: addr(parsed.from),
      to: addr(parsed.to),
      cc: addr(parsed.cc),
      replyTo: addr(parsed.replyTo),
      date: parsed.date ? parsed.date.toISOString() : null,
      text: parsed.text?.trim() ? parsed.text : typeof parsed.html === "string" ? htmlToText(parsed.html) : "",
      html: typeof parsed.html === "string" ? parsed.html : null,
      attachments: parsed.attachments
        .flatMap((a, index) => (a.related ? [] : [{ index, filename: a.filename || `príloha-${index + 1}`, contentType: a.contentType, size: a.size }])),
      messageId: parsed.messageId ?? null,
      references: refs,
      fromAddresses: bare(parsed.from),
      toAddresses: bare(parsed.to),
      ccAddresses: bare(parsed.cc),
      replyToAddresses: bare(parsed.replyTo),
    };
  });
}

/** One attachment of a message, for the download route. */
export async function readAttachment(config: MailConfig, folder: string, uid: number, index: number) {
  return withClient(config, async (client) => {
    const raw = await source(client, folder, uid);
    if (!raw) return null;
    const parsed = await simpleParser(raw);
    const a = parsed.attachments[index];
    return a ? { filename: a.filename || `priloha-${index + 1}`, contentType: a.contentType || "application/octet-stream", content: a.content } : null;
  });
}

/** Every real attachment of a message (not inline images), for forwarding. */
export async function readAllAttachments(config: MailConfig, folder: string, uid: number) {
  return withClient(config, async (client) => {
    const raw = await source(client, folder, uid);
    if (!raw) return [];
    const parsed = await simpleParser(raw);
    return parsed.attachments
      .filter((a) => !a.related)
      .map((a, i) => ({ filename: a.filename || `priloha-${i + 1}`, contentType: a.contentType || "application/octet-stream", content: a.content }));
  });
}

/** Marks the original as answered after a reply (the only change Schránka makes to existing mail). */
export async function markAnswered(config: MailConfig, folder: string, uid: number) {
  await withClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      await client.messageFlagsAdd(String(uid), ["\\Answered"], { uid: true });
    } finally {
      lock.release();
    }
  });
}
