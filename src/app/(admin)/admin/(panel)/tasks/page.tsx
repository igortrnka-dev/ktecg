import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { MISSING_TABLE, avatarTone, initials, type Task, type TeamMember } from "@/lib/work";
import PageNotice from "@/components/admin/PageNotice";
import SubmitButton from "@/components/admin/SubmitButton";
import Icon from "@/components/admin/Icon";
import TaskBoard from "@/components/admin/TaskBoard";
import { addMember, removeMember } from "../../work-actions";

export default async function Tasks({ searchParams }: { searchParams: Promise<{ error?: string; member?: string }> }) {
  await requireAdmin();
  const { error: formError, member } = await searchParams;
  const [tasksRes, membersRes] = await Promise.all([
    db().from("tasks").select("*").order("position", { ascending: true }).order("created_at", { ascending: false }),
    db().from("team_members").select("id, name, email").order("name", { ascending: true }),
  ]);
  const error = tasksRes.error ?? membersRes.error;
  const missing = error && MISSING_TABLE.includes(error.code ?? "");
  const tasks = (tasksRes.data ?? []) as Task[];
  const members = (membersRes.data ?? []) as TeamMember[];
  const openCount = (id: string) => tasks.filter((t) => t.assignee_id === id && t.status !== "done").length;

  return (
    <>
      <header className="page-head">
        <div className="page-head__text">
          <h1>Úlohy</h1>
          <p className="page-sub">
            Nástenka úloh pre tím. Kartu presuňte myšou do iného stĺpca, kliknutím ju otvoríte a priradíte človeku,
            termín a prioritu.
          </p>
        </div>
      </header>

      {member === "added" && <PageNotice param="member">Človek je pridaný – môžete mu prideľovať úlohy.</PageNotice>}
      {member === "removed" && <PageNotice param="member">Človek je odstránený. Jeho úlohy zostali na nástenke bez priradenia.</PageNotice>}
      {formError && <p className="notice notice--error page-notice" role="alert">{formError}</p>}

      {missing ? (
        <p className="notice notice--error">
          V databáze ešte nie sú tabuľky úloh. Spustite v Supabase (SQL Editor) súbor
          <code> supabase/migrations/0008_mindmaps_tasks.sql</code>.
        </p>
      ) : error ? (
        <p className="notice notice--error">Úlohy sa nepodarilo načítať: {error.message}</p>
      ) : (
        <>
          <TaskBoard tasks={tasks} members={members} />

          <section className="card team-card" aria-labelledby="team-h">
            <div className="card__head">
              <div>
                <h2 id="team-h">Ľudia v tíme <span className="count">{members.length}</span></h2>
                <p>Komu sa dajú prideľovať úlohy. Nepotrebujú prístup do adminu.</p>
              </div>
            </div>
            <ul className="team">
              {members.map((m) => (
                <li key={m.id} className="team__row">
                  <span className="avatar" style={{ background: avatarTone(m.id) }} aria-hidden>{initials(m.name)}</span>
                  <span className="team__main">
                    <strong>{m.name}</strong>
                    <span className="muted small">{m.email ?? "bez e-mailu"} · otvorené úlohy: {openCount(m.id)}</span>
                  </span>
                  <form action={removeMember}>
                    <input type="hidden" name="id" value={m.id} />
                    <SubmitButton className="abtn abtn--small abtn--ghost abtn--danger" pending="Odstraňujem…"
                      confirm={`Odstrániť ${m.name} z tímu? Úlohy zostanú na nástenke bez priradenia.`}>
                      <Icon name="trash" />Odstrániť
                    </SubmitButton>
                  </form>
                </li>
              ))}
              {members.length === 0 && <li className="empty">Zatiaľ nikto. Pridajte prvého človeka nižšie.</li>}
            </ul>
            <form action={addMember} className="card__foot team__add">
              <label className="afield">
                <span className="sr-only">Meno</span>
                <input name="name" placeholder="Meno a priezvisko" required maxLength={80} />
              </label>
              <label className="afield">
                <span className="sr-only">E-mail</span>
                <input name="email" type="email" placeholder="E-mail (nepovinné)" maxLength={200} />
              </label>
              <SubmitButton pending="Pridávam…"><Icon name="plus" />Pridať človeka</SubmitButton>
            </form>
          </section>
        </>
      )}
    </>
  );
}
