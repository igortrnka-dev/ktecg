import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { MISSING_TABLE, type MindNode } from "@/lib/work";
import { fmtDate } from "@/components/admin/ui";
import PageNotice from "@/components/admin/PageNotice";
import SubmitButton from "@/components/admin/SubmitButton";
import Icon from "@/components/admin/Icon";
import { plural } from "@/lib/plural";
import { createMindmap, deleteMindmap } from "../../work-actions";

type Row = { id: string; title: string; nodes: MindNode[]; updated_at: string };

export default async function Mindmaps({ searchParams }: { searchParams: Promise<{ error?: string; deleted?: string }> }) {
  await requireAdmin();
  const { error: formError, deleted } = await searchParams;
  const { data, error } = await db().from("mindmaps").select("id, title, nodes, updated_at").order("updated_at", { ascending: false });
  const missing = error && MISSING_TABLE.includes(error.code ?? "");
  const maps = (data ?? []) as Row[];

  return (
    <>
      <header className="page-head">
        <div className="page-head__text">
          <h1>Mindmapy</h1>
          <p className="page-sub">
            Myšlienkové mapy na plánovanie – obchodná stratégia, nový trh, príprava projektu. Každá zmena sa ukladá sama.
          </p>
        </div>
        {!missing && !error && (
          <form action={createMindmap} className="head-actions">
            <label className="afield">
              <span className="sr-only">Názov novej mindmapy</span>
              <input name="title" placeholder="Názov, napr. Expanzia do Nórska" maxLength={120} required />
            </label>
            <SubmitButton className="abtn abtn--primary" pending="Vytváram…"><Icon name="plus" />Nová mindmapa</SubmitButton>
          </form>
        )}
      </header>

      {deleted !== undefined && <PageNotice param="deleted">Mindmapa je zmazaná.</PageNotice>}
      {formError && <p className="notice notice--error page-notice" role="alert">{formError}</p>}

      {missing ? (
        <p className="notice notice--error">
          V databáze ešte nie je tabuľka mindmáp. Spustite v Supabase (SQL Editor) súbor
          <code> supabase/migrations/0008_mindmaps_tasks.sql</code>.
        </p>
      ) : error ? (
        <p className="notice notice--error">Mindmapy sa nepodarilo načítať: {error.message}</p>
      ) : maps.length === 0 ? (
        <div className="card"><p className="empty">Zatiaľ žiadna mindmapa. Zadajte názov hore a vytvorte prvú.</p></div>
      ) : (
        <ul className="mapgrid">
          {maps.map((m) => {
            const count = Array.isArray(m.nodes) ? m.nodes.length : 0;
            const rootId = m.nodes?.find((n) => n.parent === null)?.id;
            const topics = (m.nodes ?? []).filter((n) => n.parent !== null && n.parent === rootId);
            return (
              <li key={m.id} className="card mapcard">
                <Link href={`/admin/mindmaps/${m.id}`} className="mapcard__link">
                  <span className="mapcard__icon" aria-hidden><Icon name="mindmap" size={18} /></span>
                  <strong>{m.title}</strong>
                  <span className="muted small">
                    {count} {plural(count, "uzol", "uzly", "uzlov")} · upravené {fmtDate(m.updated_at)}
                  </span>
                  {topics.length > 0 && (
                    <span className="tags">
                      {topics.slice(0, 4).map((t) => <span key={t.id} className="tag">{t.text || "bez textu"}</span>)}
                      {topics.length > 4 && <span className="tag">+{topics.length - 4}</span>}
                    </span>
                  )}
                </Link>
                <form action={deleteMindmap} className="mapcard__del">
                  <input type="hidden" name="id" value={m.id} />
                  <SubmitButton className="abtn abtn--small abtn--ghost abtn--danger" pending="…" title="Zmazať mindmapu"
                    confirm={`Zmazať mindmapu „${m.title}“? Nedá sa to vrátiť.`}>
                    <Icon name="trash" /><span className="sr-only">Zmazať</span>
                  </SubmitButton>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
