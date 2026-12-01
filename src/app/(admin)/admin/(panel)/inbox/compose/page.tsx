import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import Icon from "@/components/admin/Icon";
import SubmitButton from "@/components/admin/SubmitButton";
import ComposeForm, { type ComposeDefaults } from "@/components/admin/ComposeForm";
import { fmtDate } from "@/components/admin/ui";
import { mailConfig } from "@/lib/mail/config";
import { BrowseError, readMessage } from "@/lib/mail/browse";
import { readSignature } from "@/lib/mail/compose";
import { saveSignature } from "../../../inbox-actions";

type Search = { mode?: string; f?: string; m?: string; to?: string };
type Mode = "new" | "reply" | "replyall" | "forward";

const TITLES: Record<Mode, string> = { new: "Nová správa", reply: "Odpovedať", replyall: "Odpovedať všetkým", forward: "Preposlať" };

const prefixed = (subject: string, prefix: "Re" | "Fwd") =>
  new RegExp(`^${prefix === "Re" ? "(re|odp|aw|sv)" : "(fwd?|pd|wg|vb)"}\\s*:`, "i").test(subject.trim()) ? subject : `${prefix}: ${subject}`;

const quote = (text: string) => text.replace(/\r\n/g, "\n").trimEnd().split("\n").map((l) => `> ${l}`).join("\n");

export default async function Compose({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const sp = await searchParams;
  const mode: Mode = sp.mode && sp.mode in TITLES ? (sp.mode as Mode) : "new";
  const folder = sp.f || "INBOX";
  const uid = Number(sp.m) || 0;
  const config = await mailConfig();
  const signature = await readSignature();
  const sig = signature ? `\n\n-- \n${signature}` : "";

  if (!config) {
    return (
      <div className="compose">
        <h1>Nová správa</h1>
        <p className="notice">Schránka ešte nie je pripojená. Nastavte ju v časti <Link href="/admin/mail">Pošta → Nastavenie schránky</Link>.</p>
      </div>
    );
  }

  let error: string | null = null;
  const defaults: ComposeDefaults = { mode, folder, uid, to: sp.to ?? "", cc: "", subject: "", body: sig, inReplyTo: "", references: "", originalFiles: [] };
  if (mode !== "new" && uid) {
    try {
      const msg = await readMessage(config, folder, uid);
      if (!msg) error = "Pôvodná správa sa nenašla, možno bola presunutá alebo zmazaná.";
      else {
        const own = config.user.toLowerCase();
        const header = `Dňa ${fmtDate(msg.date)} ${msg.from || "odosielateľ"} napísal(a):`;
        if (mode === "forward") {
          defaults.subject = prefixed(msg.subject, "Fwd");
          defaults.body = `${sig}\n\n---------- Preposlaná správa ----------\nOd: ${msg.from}\nDátum: ${fmtDate(msg.date)}\nPredmet: ${msg.subject}\nKomu: ${msg.to}${msg.cc ? `\nKópia: ${msg.cc}` : ""}\n\n${msg.text.trimEnd()}`;
          defaults.originalFiles = msg.attachments.map((a) => a.filename);
        } else {
          const replyTo = msg.replyToAddresses.length ? msg.replyToAddresses : msg.fromAddresses;
          // A reply to our own sent e-mail goes to its recipients again.
          const to = replyTo.every((a) => a === own) ? msg.toAddresses : replyTo;
          defaults.to = to.join(", ");
          if (mode === "replyall") defaults.cc = [...msg.toAddresses, ...msg.ccAddresses].filter((a, i, all) => a !== own && !to.includes(a) && all.indexOf(a) === i).join(", ");
          defaults.subject = prefixed(msg.subject, "Re");
          defaults.body = `${sig}\n\n${header}\n${quote(msg.text)}`;
          defaults.inReplyTo = msg.messageId ?? "";
          defaults.references = [...msg.references, msg.messageId].filter(Boolean).join(" ");
        }
      }
    } catch (err) {
      error = err instanceof BrowseError ? err.message : "Pôvodnú správu sa nepodarilo načítať.";
    }
  }

  const back = `/admin/inbox?${new URLSearchParams({ ...(folder !== "INBOX" ? { f: folder } : {}), ...(uid ? { m: String(uid) } : {}) })}`;
  return (
    <div className="compose">
      <header className="page-head">
        <div className="page-head__text">
          <h1>{TITLES[mode]}</h1>
          <p className="page-sub">Odošle sa zo schránky {config.user} a kópia sa uloží do Odoslanej pošty.</p>
        </div>
        <Link className="abtn" href={back}><Icon name="back" />Späť do schránky</Link>
      </header>
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      <ComposeForm defaults={defaults} />
      <details className="card compose__signature">
        <summary>Podpis</summary>
        <form action={saveSignature} className="card__body">
          <label className="afield">
            <span className="sr-only">Podpis</span>
            <textarea name="signature" rows={4} defaultValue={signature} placeholder={"Igor Trnka\nKTechnology s.r.o.\n+421 …"} />
          </label>
          <p className="muted small">Pridá sa pod každú novú správu, odpoveď aj preposlanie. Zmena platí od ďalšej otvorenej správy.</p>
          <SubmitButton pending="Ukladám…">Uložiť podpis</SubmitButton>
        </form>
      </details>
    </div>
  );
}
