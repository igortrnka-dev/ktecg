"use client";

import { useActionState, useState } from "react";
import { sendInboxMail } from "@/app/(admin)/admin/inbox-actions";
import Icon from "./Icon";

export type ComposeDefaults = {
  mode: "new" | "reply" | "replyall" | "forward";
  folder: string;
  uid: number;
  to: string;
  cc: string;
  subject: string;
  body: string;
  inReplyTo: string;
  references: string;
  /** Forward: names of the original's attachments, sent along unless unchecked. */
  originalFiles: string[];
};

const MAX = 20 * 1024 * 1024;
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);

/** Schránka → write an e-mail. Fields are controlled, so nothing typed is lost when sending fails. */
export default function ComposeForm({ defaults }: { defaults: ComposeDefaults }) {
  const [state, action, pending] = useActionState(sendInboxMail, null);
  const [v, setV] = useState({ to: defaults.to, cc: defaults.cc, bcc: "", subject: defaults.subject, body: defaults.body });
  const [showCc, setShowCc] = useState(Boolean(defaults.cc));
  const [files, setFiles] = useState<File[]>([]);
  const bind = (name: keyof typeof v) => ({ name, value: v[name], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [name]: e.target.value })) });
  const total = files.reduce((n, f) => n + f.size, 0);

  return (
    <form
      className="card compose__form"
      action={(form) => {
        form.delete("files");
        files.forEach((f) => form.append("files", f));
        return action(form);
      }}
    >
      <input type="hidden" name="mode" value={defaults.mode} />
      <input type="hidden" name="f" value={defaults.folder} />
      <input type="hidden" name="m" value={defaults.uid || ""} />
      <input type="hidden" name="in_reply_to" value={defaults.inReplyTo} />
      <input type="hidden" name="references" value={defaults.references} />
      <div className="card__body compose__fields">
        <label className="compose__row">
          <span>Komu</span>
          <input {...bind("to")} type="text" required autoFocus={!defaults.to} placeholder="adresa@firma.sk, ďalšia@firma.de" spellCheck={false} autoCapitalize="off" />
          {!showCc && <button type="button" className="abtn abtn--ghost" onClick={() => setShowCc(true)}>Kópia</button>}
        </label>
        {showCc && (
          <>
            <label className="compose__row"><span>Kópia</span><input {...bind("cc")} type="text" spellCheck={false} autoCapitalize="off" /></label>
            <label className="compose__row"><span>Skrytá</span><input {...bind("bcc")} type="text" spellCheck={false} autoCapitalize="off" /></label>
          </>
        )}
        <label className="compose__row"><span>Predmet</span><input {...bind("subject")} type="text" maxLength={300} /></label>
        <label className="afield">
          <span className="sr-only">Text správy</span>
          <textarea {...bind("body")} rows={18} autoFocus={Boolean(defaults.to)} className="compose__body" />
        </label>

        {defaults.originalFiles.length > 0 && (
          <label className="check">
            <input type="checkbox" name="keep_files" defaultChecked />
            Priložiť prílohy pôvodnej správy ({defaults.originalFiles.join(", ")})
          </label>
        )}
        {files.length > 0 && (
          <ul className="webmail__files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span className="abtn">
                  <Icon name="clip" />{f.name} <span className="muted">({size(f.size)})</span>
                  <button type="button" className="compose__remove" aria-label={`Odstrániť ${f.name}`} onClick={() => setFiles((all) => all.filter((_, j) => j !== i))}>×</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {total > MAX && <p className="notice notice--error">Prílohy majú spolu {size(total)}, najviac sa dá poslať 20 MB.</p>}
        {state?.error && <p className="notice notice--error" role="alert">{state.error}</p>}
      </div>
      <div className="card__foot">
        <button className="abtn abtn--primary" disabled={pending || total > MAX}>{pending ? "Odosielam…" : <><Icon name="mail" />Odoslať</>}</button>
        <label className="abtn compose__attach">
          <Icon name="clip" />Priložiť súbor
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              setFiles((all) => [...all, ...picked]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
    </form>
  );
}
