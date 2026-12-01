"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod/v4";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import {
  MINDMAP_MAX_NODES,
  MINDNODE_MAX_TEXT,
  TASK_PRIORITIES,
  TASK_STATUSES,
  newMindmapNodes,
  type TaskStatus,
} from "@/lib/work";

type Outcome = { ok: true } | { ok: false; error: string };

const str = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const now = () => new Date().toISOString();
const failed = (error: string): Outcome => ({ ok: false, error });

/* ---------- Úlohy ---------- */

const TaskInput = z.object({
  id: z.uuid().nullable(),
  title: z.string().trim().min(1, "Vyplňte názov úlohy.").max(200, "Názov úlohy je dlhší ako 200 znakov."),
  description: z.string().max(5000, "Popis je dlhší ako 5000 znakov."),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
  assignee_id: z.uuid().nullable(),
  due_date: z.iso.date().nullable(),
});

/** Top of a column: a position smaller than every task already there. */
async function topPosition(status: TaskStatus) {
  const { data } = await db().from("tasks").select("position").eq("status", status).order("position", { ascending: true }).limit(1);
  const first = (data?.[0] as { position: number } | undefined)?.position;
  return first == null ? 0 : first - 1;
}

/** Creates a task (no id) or saves the edited one, from the task dialog. */
export async function saveTask(form: FormData): Promise<Outcome> {
  await requireAdmin();
  const parsed = TaskInput.safeParse({
    id: str(form.get("id")) || null,
    title: str(form.get("title")),
    description: str(form.get("description")),
    status: str(form.get("status")) || "todo",
    priority: str(form.get("priority")) || "normal",
    assignee_id: str(form.get("assignee_id")) || null,
    due_date: str(form.get("due_date")) || null,
  });
  if (!parsed.success) return failed(parsed.error.issues[0]?.message ?? "Úlohu sa nepodarilo uložiť.");
  const { id, ...fields } = parsed.data;

  if (id) {
    const { data: before } = await db().from("tasks").select("status, done_at").eq("id", id).maybeSingle();
    if (!before) return failed("Úloha už neexistuje – možno ju medzitým niekto zmazal.");
    const moved = before.status !== fields.status;
    const { error } = await db()
      .from("tasks")
      .update({
        ...fields,
        ...(moved ? { position: await topPosition(fields.status) } : {}),
        done_at: fields.status === "done" ? (before.done_at ?? now()) : null,
        updated_at: now(),
      })
      .eq("id", id);
    if (error) return failed(`Úlohu sa nepodarilo uložiť: ${error.message}`);
  } else {
    const { error } = await db()
      .from("tasks")
      .insert({ ...fields, position: await topPosition(fields.status), done_at: fields.status === "done" ? now() : null });
    if (error) return failed(`Úlohu sa nepodarilo pridať: ${error.message}`);
  }
  revalidatePath("/admin/tasks");
  revalidatePath("/admin");
  return { ok: true };
}

/** Drag and drop on the board: the task goes to `status` at `position` (the board computes it between its neighbours). */
export async function moveTask(id: string, status: string, position: number): Promise<Outcome> {
  await requireAdmin();
  const parsed = z
    .object({ id: z.uuid(), status: z.enum(TASK_STATUSES), position: z.number().finite() })
    .safeParse({ id, status, position });
  if (!parsed.success) return failed("Úlohu sa nepodarilo presunúť.");
  const { data: before } = await db().from("tasks").select("done_at").eq("id", id).maybeSingle();
  if (!before) return failed("Úloha už neexistuje – možno ju medzitým niekto zmazal.");
  const { error } = await db()
    .from("tasks")
    .update({
      status: parsed.data.status,
      position: parsed.data.position,
      done_at: parsed.data.status === "done" ? (before.done_at ?? now()) : null,
      updated_at: now(),
    })
    .eq("id", id);
  if (error) return failed(`Úlohu sa nepodarilo presunúť: ${error.message}`);
  revalidatePath("/admin/tasks");
  revalidatePath("/admin");
  return { ok: true };
}

export async function deleteTask(id: string): Promise<Outcome> {
  await requireAdmin();
  if (!z.uuid().safeParse(id).success) return failed("Neplatná úloha.");
  const { error } = await db().from("tasks").delete().eq("id", id);
  if (error) return failed(`Úlohu sa nepodarilo zmazať: ${error.message}`);
  revalidatePath("/admin/tasks");
  revalidatePath("/admin");
  return { ok: true };
}

/** A task straight from a mind map node: title only, on top of "Na urobenie". */
export async function taskFromNode(title: string): Promise<Outcome> {
  await requireAdmin();
  const clean = String(title ?? "").trim().slice(0, 200);
  if (!clean) return failed("Uzol nemá text.");
  const { error } = await db().from("tasks").insert({ title: clean, position: await topPosition("todo") });
  if (error) return failed(`Úlohu sa nepodarilo pridať: ${error.message}`);
  revalidatePath("/admin/tasks");
  return { ok: true };
}

/* ---------- Ľudia ---------- */

export async function addMember(form: FormData) {
  await requireAdmin();
  const name = str(form.get("name")).slice(0, 80);
  const email = str(form.get("email")).slice(0, 200) || null;
  if (!name) redirect("/admin/tasks?error=" + encodeURIComponent("Vyplňte meno."));
  if (email && !z.email().safeParse(email).success) {
    redirect("/admin/tasks?error=" + encodeURIComponent("E-mail nie je platný."));
  }
  const { error } = await db().from("team_members").insert({ name, email });
  if (error) redirect("/admin/tasks?error=" + encodeURIComponent(`Človeka sa nepodarilo pridať: ${error.message}`));
  revalidatePath("/admin/tasks");
  redirect("/admin/tasks?member=added");
}

/** Removes a person; their tasks stay on the board, unassigned. */
export async function removeMember(form: FormData) {
  await requireAdmin();
  const id = str(form.get("id"));
  if (!z.uuid().safeParse(id).success) redirect("/admin/tasks");
  const { error } = await db().from("team_members").delete().eq("id", id);
  if (error) redirect("/admin/tasks?error=" + encodeURIComponent(`Človeka sa nepodarilo odstrániť: ${error.message}`));
  revalidatePath("/admin/tasks");
  redirect("/admin/tasks?member=removed");
}

/* ---------- Mindmapy ---------- */

export async function createMindmap(form: FormData) {
  await requireAdmin();
  const title = str(form.get("title")).slice(0, 120) || "Nová mindmapa";
  const { data, error } = await db()
    .from("mindmaps")
    .insert({ title, nodes: newMindmapNodes(title) })
    .select("id")
    .single();
  if (error || !data) redirect("/admin/mindmaps?error=" + encodeURIComponent(`Mindmapu sa nepodarilo vytvoriť: ${error?.message ?? ""}`));
  revalidatePath("/admin/mindmaps");
  redirect(`/admin/mindmaps/${data.id}`);
}

export async function deleteMindmap(form: FormData) {
  await requireAdmin();
  const id = str(form.get("id"));
  if (!z.uuid().safeParse(id).success) redirect("/admin/mindmaps");
  const { error } = await db().from("mindmaps").delete().eq("id", id);
  if (error) redirect("/admin/mindmaps?error=" + encodeURIComponent(`Mindmapu sa nepodarilo zmazať: ${error.message}`));
  revalidatePath("/admin/mindmaps");
  redirect("/admin/mindmaps?deleted");
}

const NodeInput = z.object({
  id: z.string().min(1).max(64),
  parent: z.string().min(1).max(64).nullable(),
  text: z.string().max(MINDNODE_MAX_TEXT),
  x: z.number().finite(),
  y: z.number().finite(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable(),
});

const MapInput = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1, "Mindmapa potrebuje názov.").max(120, "Názov je dlhší ako 120 znakov."),
  nodes: z.array(NodeInput).min(1).max(MINDMAP_MAX_NODES, `Mindmapa môže mať najviac ${MINDMAP_MAX_NODES} uzlov.`),
});

/** Autosave of the editor: the whole map at once. Checks that the nodes form one tree under a single root. */
export async function saveMindmap(input: { id: string; title: string; nodes: unknown[] }): Promise<Outcome & { savedAt?: string }> {
  await requireAdmin();
  const parsed = MapInput.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0]?.message ?? "Mindmapu sa nepodarilo uložiť.");
  const { id, title, nodes } = parsed.data;

  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length) return failed("Mindmapa má dva uzly s rovnakým id.");
  if (nodes.filter((n) => n.parent === null).length !== 1) return failed("Mindmapa musí mať práve jednu hlavnú tému.");
  const parentOf = new Map(nodes.map((n) => [n.id, n.parent]));
  for (const n of nodes) {
    if (n.parent !== null && !ids.has(n.parent)) return failed("Uzol odkazuje na neexistujúceho rodiča.");
    // Walk up to the root; more steps than nodes means a cycle.
    let cur: string | null = n.id;
    for (let steps = 0; cur !== null; steps++) {
      if (steps > nodes.length) return failed("Uzly mindmapy tvoria kruh.");
      cur = parentOf.get(cur) ?? null;
    }
  }

  const savedAt = now();
  const { data, error } = await db().from("mindmaps").update({ title, nodes, updated_at: savedAt }).eq("id", id).select("id");
  if (error) return failed(`Mindmapu sa nepodarilo uložiť: ${error.message}`);
  if (!data?.length) return failed("Mindmapa už neexistuje – možno ju medzitým niekto zmazal.");
  revalidatePath("/admin/mindmaps");
  return { ok: true, savedAt };
}
