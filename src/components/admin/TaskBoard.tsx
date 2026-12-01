"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Icon from "./Icon";
import { Due } from "./ui";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  avatarTone,
  initials,
  taskPriorityLabel,
  taskStatusLabel,
  type Task,
  type TaskStatus,
  type TeamMember,
} from "@/lib/work";
import { deleteTask, moveTask, saveTask } from "@/app/(admin)/admin/work-actions";

const UNASSIGNED = "none";

/** Position between two neighbours in a column (smaller = higher); either side may be missing. */
function between(above: number | undefined, below: number | undefined) {
  if (above === undefined && below === undefined) return 0;
  if (above === undefined) return below! - 1;
  if (below === undefined) return above + 1;
  return (above + below) / 2;
}

export default function TaskBoard({ tasks: initial, members }: { tasks: Task[]; members: TeamMember[] }) {
  const router = useRouter();
  const [tasks, setTasks] = useState(initial);
  const [who, setWho] = useState<string>("all");
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ status: TaskStatus; index: number } | null>(null);
  const [, startTransition] = useTransition();

  // Fresh data from the server (after a save or a refresh) replaces the optimistic copy.
  useEffect(() => setTasks(initial), [initial]);

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const visible = tasks.filter((t) =>
    who === "all" ? true : who === UNASSIGNED ? !t.assignee_id : t.assignee_id === who,
  );
  const column = (status: TaskStatus) =>
    visible.filter((t) => t.status === status).sort((a, b) => a.position - b.position);

  function onDragOver(e: React.DragEvent<HTMLElement>, status: TaskStatus) {
    if (!dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-task]")].filter((c) => c.dataset.task !== dragId);
    let index = cards.length;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) {
        index = i;
        break;
      }
    }
    if (drop?.status !== status || drop.index !== index) setDrop({ status, index });
  }

  function onDrop(e: React.DragEvent<HTMLElement>, status: TaskStatus) {
    e.preventDefault();
    const id = dragId;
    const target = drop;
    setDragId(null);
    setDrop(null);
    if (!id || !target || target.status !== status) return;
    const rest = column(status).filter((t) => t.id !== id);
    const position = between(rest[target.index - 1]?.position, rest[target.index]?.position);
    const task = tasks.find((t) => t.id === id);
    if (!task || (task.status === status && task.position === position)) return;
    setTasks((all) => all.map((t) => (t.id === id ? { ...t, status, position } : t)));
    startTransition(async () => {
      const res = await moveTask(id, status, position);
      if (!res.ok) setError(res.error);
      router.refresh();
    });
  }

  return (
    <div className="board-wrap">
      <div className="board-bar">
        <div className="seg" role="group" aria-label="Filtrovať podľa človeka">
          {[
            { id: "all", label: "Všetci" },
            ...members.map((m) => ({ id: m.id, label: m.name })),
            { id: UNASSIGNED, label: "Nepridelené" },
          ].map((o) => (
            <a key={o.id} href="#" aria-current={who === o.id ? "true" : undefined}
              onClick={(e) => { e.preventDefault(); setWho(o.id); }}>
              {o.label}
            </a>
          ))}
        </div>
        <button className="abtn abtn--primary" onClick={() => setEditing("new")}><Icon name="plus" />Nová úloha</button>
      </div>

      {error && (
        <p className="notice notice--error" role="alert">
          {error} <button className="linkbtn" onClick={() => setError(null)}>Zavrieť</button>
        </p>
      )}

      <div className="board">
        {TASK_STATUSES.map((status) => {
          const list = column(status);
          return (
            <section key={status} className={`board__col board__col--${status} ${drop?.status === status ? "is-over" : ""}`}
              aria-label={taskStatusLabel[status]}
              onDragOver={(e) => onDragOver(e, status)}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
              onDrop={(e) => onDrop(e, status)}>
              <header className="board__head">
                <h2>{taskStatusLabel[status]} <span className="count">{list.length}</span></h2>
                {status === "todo" && (
                  <button className="abtn abtn--small abtn--ghost" aria-label="Pridať úlohu" title="Pridať úlohu" onClick={() => setEditing("new")}>
                    <Icon name="plus" />
                  </button>
                )}
              </header>
              <ol className="board__list">
                {list.map((t) => {
                  const person = t.assignee_id ? byId.get(t.assignee_id) : undefined;
                  const lifted = t.id === dragId;
                  // Index among the cards that stay put, the same count onDragOver uses.
                  const i = lifted ? -1 : list.filter((o) => o.id !== dragId).indexOf(t);
                  return (
                    <li key={t.id} className={lifted && drop ? "is-lifted" : undefined}>
                      {drop?.status === status && drop.index === i && <div className="board__slot" aria-hidden />}
                      <article className={`tcard ${lifted ? "is-dragging" : ""} ${t.status === "done" ? "is-done" : ""}`}
                        data-task={t.id} draggable tabIndex={0} role="button"
                        aria-label={`${t.title}${person ? `, ${person.name}` : ""}. Otvoriť úlohu`}
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); setDragId(t.id); }}
                        onDragEnd={() => { setDragId(null); setDrop(null); }}
                        onClick={() => setEditing(t)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEditing(t); } }}>
                        {t.priority !== "normal" && (
                          <span className={`chip ${t.priority === "high" ? "chip--bad" : "chip--plain"} tcard__prio`}>
                            {t.priority === "high" ? "Vysoká priorita" : "Nízka priorita"}
                          </span>
                        )}
                        <strong className="tcard__title">{t.title}</strong>
                        {t.description && <p className="tcard__desc clamp">{t.description}</p>}
                        <footer className="tcard__foot">
                          {person ? (
                            <span className="tcard__who">
                              <span className="avatar avatar--sm" style={{ background: avatarTone(person.id) }} aria-hidden>{initials(person.name)}</span>
                              {person.name}
                            </span>
                          ) : (
                            <span className="muted small">Nepridelené</span>
                          )}
                          {t.due_date && t.status !== "done" ? <Due date={t.due_date} /> : null}
                        </footer>
                      </article>
                    </li>
                  );
                })}
                {drop?.status === status && drop.index >= list.filter((t) => t.id !== dragId).length && (
                  <li aria-hidden><div className="board__slot" /></li>
                )}
                {list.length === 0 && drop?.status !== status && <li className="board__empty">Žiadne úlohy</li>}
              </ol>
            </section>
          );
        })}
      </div>

      {editing && (
        <TaskDialog
          task={editing === "new" ? null : editing}
          members={members}
          defaultAssignee={who !== "all" && who !== UNASSIGNED ? who : ""}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

function TaskDialog({ task, members, defaultAssignee, onClose, onSaved }: {
  task: Task | null;
  members: TeamMember[];
  defaultAssignee: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await saveTask(new FormData(e.currentTarget));
    setBusy(false);
    if (res.ok) onSaved();
    else setError(res.error);
  }

  async function remove() {
    if (!task || !window.confirm(`Zmazať úlohu „${task.title}“? Nedá sa to vrátiť.`)) return;
    setBusy(true);
    const res = await deleteTask(task.id);
    setBusy(false);
    if (res.ok) onSaved();
    else setError(res.error);
  }

  return (
    <dialog ref={ref} className="dlg" aria-labelledby="task-dlg-h" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }}>
      <form className="dlg__body" onSubmit={submit}>
        <header className="dlg__head">
          <h2 id="task-dlg-h">{task ? "Úloha" : "Nová úloha"}</h2>
          <button type="button" className="abtn abtn--small abtn--ghost" aria-label="Zavrieť" onClick={() => ref.current?.close()}>✕</button>
        </header>
        {task && <input type="hidden" name="id" value={task.id} />}
        <label className="afield">
          <span>Názov</span>
          <input name="title" defaultValue={task?.title ?? ""} required maxLength={200} autoFocus placeholder="Čo treba urobiť" />
        </label>
        <label className="afield">
          <span>Popis</span>
          <textarea name="description" rows={4} defaultValue={task?.description ?? ""} maxLength={5000} placeholder="Podrobnosti, odkazy, kontakty…" />
        </label>
        <div className="row2">
          <label className="afield">
            <span>Kto to robí</span>
            <select name="assignee_id" defaultValue={task ? task.assignee_id ?? "" : defaultAssignee}>
              <option value="">Nepridelené</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label className="afield">
            <span>Termín</span>
            <input type="date" name="due_date" defaultValue={task?.due_date ?? ""} />
          </label>
        </div>
        <div className="row2">
          <label className="afield">
            <span>Stav</span>
            <select name="status" defaultValue={task?.status ?? "todo"}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{taskStatusLabel[s]}</option>)}
            </select>
          </label>
          <label className="afield">
            <span>Priorita</span>
            <select name="priority" defaultValue={task?.priority ?? "normal"}>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{taskPriorityLabel[p]}</option>)}
            </select>
          </label>
        </div>
        {members.length === 0 && (
          <p className="muted small">Ľudí, ktorým sa dajú úlohy prideliť, pridáte pod nástenkou v časti Ľudia v tíme.</p>
        )}
        {error && <p className="notice notice--error" role="alert">{error}</p>}
        <footer className="dlg__foot">
          {task && (
            <button type="button" className="abtn abtn--ghost abtn--danger" onClick={remove} disabled={busy}>
              <Icon name="trash" />Zmazať
            </button>
          )}
          <span className="dlg__spacer" />
          <button type="button" className="abtn" onClick={() => ref.current?.close()}>Zrušiť</button>
          <button className="abtn abtn--primary" disabled={busy}>{busy ? "Ukladám…" : task ? "Uložiť" : "Pridať úlohu"}</button>
        </footer>
      </form>
    </dialog>
  );
}
