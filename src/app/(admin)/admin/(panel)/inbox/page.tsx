import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import Icon from "@/components/admin/Icon";
import { fmtDate } from "@/components/admin/ui";
import { mailSetup } from "@/lib/mail/config";
import { BrowseError, listFolders, listMessages, readMessage, type FolderInfo, type FullMessage, type MessageList } from "@/lib/mail/browse";

type Search = { f?: string; p?: string; q?: string; m?: string; img?: string; sent?: string };

/** Remote content (tracking pixels, scripts, forms) stays blocked unless "Zobraziť obrázky" is on; links open in a new tab. */
function htmlDoc(html: string, images: boolean): string {
  // The CSP below blocks remote images, but a browser may still prefetch them while parsing, so the addresses go too.
  if (!images) html = html.replace(/\s(src|srcset|background|poster)\s*=\s*(["']?)\s*(https?:|\/\/)/gi, " data-blocked-$1=$2$3");
  const img = images ? "img-src data: cid: https: http:;" : "img-src data: cid:;";
  const csp = `default-src 'none'; ${img} style-src 'unsafe-inline' https:; font-src data: https:;`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{margin:16px;font:14px/1.5 -apple-system,system-ui,sans-serif;color:#1a1a1a;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
}

const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const opts: Intl.DateTimeFormatOptions =
    d.toDateString() === now.toDateString() ? { hour: "2-digit", minute: "2-digit" } : d.getFullYear() === now.getFullYear() ? { day: "numeric", month: "numeric" } : { day: "numeric", month: "numeric", year: "numeric" };
  return d.toLocaleString("sk-SK", { ...opts, timeZone: "Europe/Bratislava" });
}

export default async function Inbox({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const sp = await searchParams;
  const setup = await mailSetup();
  const config = setup.config;

  if (!config) {
    return (
      <div className="webmail webmail--empty">
        <h1>Schránka</h1>
        <p className="notice">Schránka ešte nie je pripojená. Nastavte ju v časti <Link href="/admin/mail">Pošta → Nastavenie schránky</Link>.</p>
      </div>
    );
  }

  const folder = sp.f || "INBOX";
  const page = Math.max(1, Number(sp.p) || 1);
  const query = (sp.q ?? "").slice(0, 200);
  const uid = Number(sp.m) || 0;
  const images = sp.img === "1";

  let error: string | null = null;
  let folders: FolderInfo[] = [];
  let list: MessageList = { total: 0, page: 1, pages: 1, messages: [] };
  let message: FullMessage | null = null;
  try {
    [folders, list, message] = await Promise.all([
      listFolders(config),
      listMessages(config, folder, page, query),
      uid ? readMessage(config, folder, uid) : Promise.resolve(null),
    ]);
  } catch (err) {
    error = err instanceof BrowseError ? err.message : "Schránku sa nepodarilo načítať. Podrobnosti sú v logu servera.";
    if (!(err instanceof BrowseError)) console.error("Schránka:", err);
  }

  const href = (next: Partial<Search>) => {
    const params = new URLSearchParams();
    const merged = { f: folder, p: String(list.page), q: query, m: uid ? String(uid) : "", img: images ? "1" : "", ...next };
    if (merged.f && merged.f !== "INBOX") params.set("f", merged.f);
    if (merged.p && merged.p !== "1") params.set("p", merged.p);
    if (merged.q) params.set("q", merged.q);
    if (merged.m) params.set("m", merged.m);
    if (merged.img) params.set("img", merged.img);
    const qs = params.toString();
    return qs ? `/admin/inbox?${qs}` : "/admin/inbox";
  };
  const current = folders.find((f) => f.path === folder);

  return (
    <div className={`webmail${uid ? " has-message" : ""}`}>
      <header className="webmail__bar">
        <h1>Schránka</h1>
        <span className="muted small">{config.user}</span>
        <form className="webmail__search" action="/admin/inbox" role="search">
          {folder !== "INBOX" && <input type="hidden" name="f" value={folder} />}
          <input name="q" type="search" defaultValue={query} placeholder={`Hľadať v priečinku ${current?.label ?? folder}`} aria-label="Hľadať odosielateľa, príjemcu alebo predmet" />
          <button className="abtn"><Icon name="search" />Hľadať</button>
        </form>
        <Link className="abtn" href={href({})} title="Načítať znova"><Icon name="refresh" />Obnoviť</Link>
        <Link className="abtn abtn--primary" href="/admin/inbox/compose"><Icon name="plus" />Nová správa</Link>
      </header>
      {sp.sent && <p className="notice notice--ok" role="status">E-mail bol odoslaný a uložený do Odoslanej pošty.</p>}

      {error ? (
        <p className="notice notice--error" role="alert">{error}</p>
      ) : (
        <div className="webmail__panes">
          <nav className="webmail__folders" aria-label="Priečinky">
            {folders.map((f) => (
              <Link
                key={f.path}
                href={href({ f: f.path, p: "1", q: "", m: "" })}
                className={`webmail__folder${f.path === folder ? " is-active" : ""}`}
                style={{ paddingLeft: 10 + f.depth * 14 }}
                aria-current={f.path === folder ? "page" : undefined}
              >
                <Icon name={f.specialUse === "\\Inbox" ? "inbox" : "folder"} />
                <span className="webmail__folder-name">{f.label}</span>
                {f.unseen > 0 && <span className="count">{f.unseen}</span>}
              </Link>
            ))}
          </nav>

          <section className="webmail__list" aria-label="Správy">
            <div className="webmail__list-head">
              <strong>{current?.label ?? folder}</strong>
              <span className="muted small">
                {query ? `nájdené: ${list.total}` : `${list.total} správ`}
                {list.pages > 1 && ` · strana ${list.page}/${list.pages}`}
              </span>
            </div>
            {list.messages.length === 0 ? (
              <p className="empty">{query ? "Nič sa nenašlo." : "Priečinok je prázdny."}</p>
            ) : (
              <ul className="webmail__items">
                {list.messages.map((m) => (
                  <li key={m.uid}>
                    <Link href={href({ m: String(m.uid) })} className={`webmail__item${m.uid === uid ? " is-active" : ""}${m.seen ? "" : " is-unread"}`} scroll={false}>
                      <span className="webmail__item-top">
                        <span className="webmail__from">{current?.specialUse === "\\Sent" ? `Komu: ${m.to || "—"}` : m.from || m.fromAddress || "—"}</span>
                        <time dateTime={m.date ?? undefined}>{shortDate(m.date)}</time>
                      </span>
                      <span className="webmail__subject">
                        {m.attachments && <Icon name="clip" />}
                        {m.subject || "(bez predmetu)"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {list.pages > 1 && (
              <div className="webmail__pager">
                {list.page > 1 ? <Link className="abtn" href={href({ p: String(list.page - 1), m: "" })}>Novšie</Link> : <span />}
                {list.page < list.pages && <Link className="abtn" href={href({ p: String(list.page + 1), m: "" })}>Staršie</Link>}
              </div>
            )}
          </section>

          <article className="webmail__reader" aria-label="Správa">
            {!uid ? (
              <p className="empty webmail__placeholder">Vyberte správu zo zoznamu.</p>
            ) : !message ? (
              <p className="empty webmail__placeholder">Správa sa nenašla, možno bola presunutá alebo zmazaná.</p>
            ) : (
              <>
                <div className="webmail__msg-head">
                  <Link className="webmail__back abtn" href={href({ m: "" })}><Icon name="back" />Späť na zoznam</Link>
                  <h2>{message.subject || "(bez predmetu)"}</h2>
                  <div className="webmail__actions">
                    {(["reply", "replyall", "forward"] as const).map((mode) => (
                      <Link key={mode} className="abtn" href={`/admin/inbox/compose?${new URLSearchParams({ mode, f: folder, m: String(uid) })}`}>
                        <Icon name={mode === "forward" ? "arrow" : "back"} />
                        {mode === "reply" ? "Odpovedať" : mode === "replyall" ? "Odpovedať všetkým" : "Preposlať"}
                      </Link>
                    ))}
                  </div>
                  <dl className="webmail__meta">
                    <dt>Od</dt><dd>{message.from || "—"}</dd>
                    {message.to && <><dt>Komu</dt><dd>{message.to}</dd></>}
                    {message.cc && <><dt>Kópia</dt><dd>{message.cc}</dd></>}
                    {message.replyTo && message.replyTo !== message.from && <><dt>Odpovedať</dt><dd>{message.replyTo}</dd></>}
                    <dt>Dátum</dt><dd>{fmtDate(message.date)}</dd>
                  </dl>
                  {message.attachments.length > 0 && (
                    <ul className="webmail__files">
                      {message.attachments.map((a) => (
                        <li key={a.index}>
                          <a className="abtn" href={`/admin/inbox/attachment?${new URLSearchParams({ f: folder, m: String(uid), i: String(a.index) })}`} download={a.filename}>
                            <Icon name="clip" />{a.filename} <span className="muted">({size(a.size)})</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                  {message.html && !images && (
                    <p className="muted small webmail__images">
                      Obrázky z internetu sú skryté, aby odosielateľ nevidel, že ste správu otvorili. <Link href={href({ img: "1" })} scroll={false}>Zobraziť obrázky</Link>
                    </p>
                  )}
                </div>
                {message.html ? (
                  <iframe
                    className="webmail__body"
                    title="Obsah správy"
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    srcDoc={htmlDoc(message.html, images)}
                  />
                ) : (
                  <pre className="webmail__text">{message.text || "(správa nemá text)"}</pre>
                )}
              </>
            )}
          </article>
        </div>
      )}
    </div>
  );
}
