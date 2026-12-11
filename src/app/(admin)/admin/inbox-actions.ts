"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { mailConfig } from "@/lib/mail/config";
import { logText, smtpErrorText } from "@/lib/mail/errors";
import { BrowseError, markAnswered, readAllAttachments } from "@/lib/mail/browse";
import { MAX_ATTACHMENTS_BYTES, sendComposed, writeSignature, type ComposeAttachment } from "@/lib/mail/compose";

export type ComposeState = { error: string } | null;

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** "a@b.sk, Ján <c@d.sk>; e@f.sk" → bare addresses; null when one of them is not an address. */
function addresses(v: FormDataEntryValue | null): string[] | null {
  const parts = String(v ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const a = (p.match(/<([^>]+)>/)?.[1] ?? p).trim().toLowerCase();
    if (!EMAIL.test(a) || a.length > 254) return null;
    if (!out.includes(a)) out.push(a);
  }
  return out.slice(0, 50);
}

/** "Odoslať": sends the e-mail from the company mailbox and goes to Odoslaná pošta. */
export async function sendInboxMail(_: ComposeState, form: FormData): Promise<ComposeState> {
  await requireAdmin();
  const config = await mailConfig();
  if (!config) return { error: "Schránka nie je nastavená (Pošta → Nastavenie schránky)." };

  const to = addresses(form.get("to"));
  const cc = addresses(form.get("cc"));
  const bcc = addresses(form.get("bcc"));
  if (!to || !cc || !bcc) return { error: "Niektorá adresa nie je platná. Adresy oddeľte čiarkou." };
  if (!to.length) return { error: "Zadajte aspoň jedného príjemcu." };
  const subject = String(form.get("subject") ?? "").trim().slice(0, 300);
  const body = String(form.get("body") ?? "").replace(/\r\n/g, "\n").slice(0, 200_000);
  if (!subject && !body.trim()) return { error: "Správa nemá predmet ani text." };

  const attachments: ComposeAttachment[] = [];
  for (const file of form.getAll("files")) {
    if (typeof file === "string" || !file.size) continue;
    attachments.push({ filename: file.name || "priloha", contentType: file.type || "application/octet-stream", content: Buffer.from(await file.arrayBuffer()) });
  }
  const folder = String(form.get("f") ?? "");
  const uid = Number(form.get("m")) || 0;
  const mode = String(form.get("mode") ?? "new");
  if (mode === "forward" && uid && form.get("keep_files") === "on") {
    try {
      attachments.push(...(await readAllAttachments(config, folder, uid)));
    } catch (err) {
      return { error: err instanceof BrowseError ? err.message : "Prílohy pôvodnej správy sa nepodarilo načítať." };
    }
  }
  const total = attachments.reduce((n, a) => n + a.content.length, 0);
  if (total > MAX_ATTACHMENTS_BYTES) return { error: "Prílohy majú spolu viac ako 20 MB. Pošlite ich ako odkaz alebo v dvoch e-mailoch." };

  const references = String(form.get("references") ?? "").split(/\s+/).filter(Boolean).slice(-20);
  const inReplyTo = String(form.get("in_reply_to") ?? "").trim() || null;

  let sentTo: string | null;
  try {
    ({ folder: sentTo } = await sendComposed(config, { to, cc, bcc, subject, text: body, inReplyTo, references, attachments }));
  } catch (err) {
    console.error("Schránka: send failed:", logText(err));
    return { error: smtpErrorText(err, config.provider) };
  }
  if ((mode === "reply" || mode === "replyall") && uid && folder) {
    await markAnswered(config, folder, uid).catch((err) => console.error("Schránka: \\Answered failed:", logText(err)));
  }
  revalidatePath("/admin/inbox");
  redirect(sentTo ? `/admin/inbox?f=${encodeURIComponent(sentTo)}&sent=1` : "/admin/inbox?sent=1");
}

/** "Uložiť podpis": the signature that new e-mails, replies and forwards start with. */
export async function saveSignature(form: FormData) {
  await requireAdmin();
  await writeSignature(String(form.get("signature") ?? "").replace(/\r\n/g, "\n").trim());
  revalidatePath("/admin/inbox/compose");
}
