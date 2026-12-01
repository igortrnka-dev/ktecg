/*
 * Shared shapes of the task board ("Úlohy") and the mind maps ("Mindmapy"); see supabase/migrations/0008_mindmaps_tasks.sql.
 * No server-only imports: the client editors use these too.
 */

export const TASK_STATUSES = ["todo", "doing", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const taskStatusLabel: Record<TaskStatus, string> = {
  todo: "Na urobenie",
  doing: "Rozpracované",
  review: "Na kontrolu",
  done: "Hotové",
};

export const TASK_PRIORITIES = ["high", "normal", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const taskPriorityLabel: Record<TaskPriority, string> = {
  high: "Vysoká",
  normal: "Bežná",
  low: "Nízka",
};

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_id: string | null;
  due_date: string | null;
  position: number;
  created_at: string;
  updated_at: string;
  done_at: string | null;
};

export type TeamMember = { id: string; name: string; email: string | null };

/** "Ján Novák" -> "JN"; one word -> its first two letters. */
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** A stable avatar tone per person, from a small set of calm colours. */
export const AVATAR_TONES = ["#1f4fc9", "#17723f", "#8a5300", "#6b2fb3", "#b0360f", "#0e7490", "#3a3a42"];
export function avatarTone(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

export type MindNode = {
  id: string;
  /** null only for the root (the central topic). */
  parent: string | null;
  text: string;
  /** Centre of the node on the canvas. */
  x: number;
  y: number;
  /** A branch colour; children without one use their branch's colour. */
  color: string | null;
};

export type Mindmap = { id: string; title: string; nodes: MindNode[]; created_at: string; updated_at: string };

export const MIND_COLORS = ["#e8431f", "#2457e6", "#17723f", "#8a5300", "#6b2fb3", "#0e7490", "#b42318"];

export const MINDMAP_MAX_NODES = 500;
export const MINDNODE_MAX_TEXT = 200;

/** A new map: just the central topic. */
export function newMindmapNodes(title: string): MindNode[] {
  return [{ id: "root", parent: null, text: title, x: 0, y: 0, color: null }];
}

/** Codes PostgREST returns when a table does not exist yet (the migration has not run). */
export const MISSING_TABLE = ["42P01", "PGRST205"];
