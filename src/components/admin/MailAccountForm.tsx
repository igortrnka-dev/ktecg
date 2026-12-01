"use client";

import { useActionState, useState } from "react";
import { mailAccountAction } from "@/app/(admin)/admin/actions";
import type { MailAccountView } from "@/lib/mail/config";
import Icon from "./Icon";

/** Pošta → Nastavenie schránky. The stored password is never sent here; an empty field keeps it. */
export default function MailAccountForm({ view }: { view: MailAccountView }) {
  const [result, action, pending] = useActionState(mailAccountAction, null);
  const [intent, setIntent] = useState<"test" | "save">("test");
  // Controlled, so what was typed stays in the form after a test (React resets uncontrolled fields after an action).
  const [values, setValues] = useState({ host: view.host, port: String(view.port), user: view.user, password: "", sent_folder: view.sentFolder, smtp_host: view.smtpHost, smtp_port: String(view.smtpPort) });
  const bind = (name: keyof typeof values) => ({
    name,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  return (
    <form action={action} autoComplete="off">
      <div className="card__body">
        <div className="row3">
          <label className="afield" style={{ gridColumn: "span 2" }}>
            <span>Server (IMAP)</span>
            <input {...bind("host")} required placeholder="imap.m1.websupport.sk" spellCheck={false} autoCapitalize="off" />
          </label>
          <label className="afield">
            <span>Port</span>
            <input {...bind("port")} type="number" min={1} max={65535} required />
          </label>
        </div>
        <div className="row2" style={{ marginTop: 12 }}>
          <label className="afield">
            <span>Používateľ (e-mailová adresa)</span>
            <input {...bind("user")} required autoComplete="off" spellCheck={false} autoCapitalize="off" />
          </label>
          <label className="afield">
            <span>Heslo</span>
            <input
              {...bind("password")}
              type="password"
              autoComplete="new-password"
              required={!view.hasPassword}
              placeholder={view.hasPassword ? "uložené, nechajte prázdne" : ""}
            />
          </label>
        </div>
        <label className="afield" style={{ marginTop: 12 }}>
          <span>Priečinok odoslanej pošty (nepovinné)</span>
          <input {...bind("sent_folder")} placeholder="nájde sa sám, napr. Sent alebo INBOX.Sent" spellCheck={false} />
        </label>
        <div className="row3" style={{ marginTop: 12 }}>
          <label className="afield" style={{ gridColumn: "span 2" }}>
            <span>Server odchádzajúcej pošty (SMTP, pre e-mailové kampane)</span>
            <input {...bind("smtp_host")} placeholder="smtp.m1.websupport.sk" spellCheck={false} autoCapitalize="off" />
          </label>
          <label className="afield">
            <span>Port SMTP</span>
            <input {...bind("smtp_port")} type="number" min={1} max={65535} />
          </label>
        </div>
        <p className="muted small" style={{ marginTop: 12 }}>
          Port 993 používa šifrovanie TLS, iný port musí podporovať STARTTLS. Heslo sa ukladá zašifrované a v administrácii
          sa už nikdy nezobrazí; ak ho nemeníte, pole nechajte prázdne. Odosielanie (SMTP) používa rovnaké prihlásenie, port 465
          so šifrovaním TLS.
        </p>
        {result && (
          <p className={`notice ${result.ok ? "notice--ok" : "notice--error"}`} role={result.ok ? "status" : "alert"} style={{ marginTop: 12 }}>
            {result.message}
          </p>
        )}
      </div>
      <div className="card__foot">
        <button className="abtn" name="intent" value="test" disabled={pending} onClick={() => setIntent("test")}>
          <Icon name="check" />{pending && intent === "test" ? "Testujem…" : "Otestovať spojenie"}
        </button>
        <button className="abtn abtn--primary" name="intent" value="save" disabled={pending} onClick={() => setIntent("save")}>
          {pending && intent === "save" ? "Overujem a ukladám…" : "Uložiť"}
        </button>
      </div>
    </form>
  );
}
