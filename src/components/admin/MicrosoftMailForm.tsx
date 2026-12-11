"use client";

import { useActionState, useState } from "react";
import { connectMicrosoft } from "@/app/(admin)/admin/actions";
import type { MicrosoftView } from "@/lib/mail/microsoft";
import Icon from "./Icon";

/** Pošta → Nastavenie schránky → Microsoft 365. The stored client secret is never sent here; an empty field keeps it. */
export default function MicrosoftMailForm({ view, redirectUri }: { view: MicrosoftView; redirectUri: string }) {
  const [result, action, pending] = useActionState(connectMicrosoft, null);
  const [values, setValues] = useState({ tenant: view.tenant, client_id: view.clientId, client_secret: "", user: view.user, sent_folder: view.sentFolder });
  const bind = (name: keyof typeof values) => ({
    name,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  const [copied, setCopied] = useState(false);
  return (
    <form action={action} autoComplete="off">
      <div className="card__body">
        <label className="afield">
          <span>Adresa návratu (redirect URI) – vložte ju do registrácie aplikácie v Microsoft Entra</span>
          <span style={{ display: "flex", gap: 8 }}>
            <input value={redirectUri} readOnly spellCheck={false} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1 }} />
            <button
              type="button"
              className="abtn"
              onClick={() => navigator.clipboard?.writeText(redirectUri).then(() => setCopied(true), () => setCopied(false))}
            >
              {copied ? "Skopírované" : "Kopírovať"}
            </button>
          </span>
        </label>
        <div className="row2" style={{ marginTop: 12 }}>
          <label className="afield">
            <span>ID adresára (nájomníka) / Directory (tenant) ID</span>
            <input {...bind("tenant")} required placeholder="xxxxxxxx-xxxx-… alebo ktechnology.sk" spellCheck={false} autoCapitalize="off" />
          </label>
          <label className="afield">
            <span>ID aplikácie (klienta) / Application (client) ID</span>
            <input {...bind("client_id")} required placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" spellCheck={false} autoCapitalize="off" />
          </label>
        </div>
        <div className="row2" style={{ marginTop: 12 }}>
          <label className="afield">
            <span>Tajný kľúč klienta (client secret, jeho Hodnota)</span>
            <input
              {...bind("client_secret")}
              type="password"
              autoComplete="new-password"
              required={!view.hasSecret}
              placeholder={view.hasSecret ? "uložený, nechajte prázdne" : ""}
            />
          </label>
          <label className="afield">
            <span>E-mailová adresa schránky</span>
            <input {...bind("user")} required type="email" spellCheck={false} autoCapitalize="off" />
          </label>
        </div>
        <label className="afield" style={{ marginTop: 12 }}>
          <span>Priečinok odoslanej pošty (nepovinné)</span>
          <input {...bind("sent_folder")} placeholder="nájde sa sám (Sent Items / Odoslaná pošta)" spellCheck={false} />
        </label>
        <p className="muted small" style={{ marginTop: 12 }}>
          Microsoft 365 už neprijíma heslo cez IMAP/SMTP, preto sa schránka pripája prihlásením cez Microsoft. Po kliknutí sa otvorí
          prihlásenie Microsoftu: prihláste sa účtom tejto schránky a povoľte prístup. Admin si uloží len zašifrovaný prihlasovací
          token, heslo nevidí. Číta sa server outlook.office365.com, odosiela cez smtp.office365.com.
        </p>
        {result && (
          <p className={`notice ${result.ok ? "notice--ok" : "notice--error"}`} role={result.ok ? "status" : "alert"} style={{ marginTop: 12 }}>
            {result.message}
          </p>
        )}
      </div>
      <div className="card__foot">
        <button className="abtn abtn--primary" disabled={pending}>
          <Icon name="check" />{pending ? "Presmerúvam na Microsoft…" : view.connected ? "Uložiť a prihlásiť sa znova cez Microsoft" : "Uložiť a prihlásiť sa cez Microsoft"}
        </button>
      </div>
    </form>
  );
}
