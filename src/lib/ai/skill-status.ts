import { db } from "@/lib/supabase/admin";

const KEY = "ai_skills_error";

/** Remembers the last time Claude rejected the chosen skills, so the Skills page can show it. */
export async function recordSkillError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  console.error("[skills] request rejected with skills, retried without them:", message);
  try {
    await db()
      .from("settings")
      .upsert({ key: KEY, value: { at: new Date().toISOString(), message: message.slice(0, 500) }, updated_at: new Date().toISOString() });
  } catch {
    // Only a notice for the admin page; the feature already retries without skills.
  }
}

export async function lastSkillError(): Promise<{ at: string; message: string } | null> {
  const { data } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
  const v = data?.value as { at?: unknown; message?: unknown } | null;
  return v && typeof v.at === "string" && typeof v.message === "string" ? { at: v.at, message: v.message } : null;
}

export async function clearSkillError() {
  await db().from("settings").delete().eq("key", KEY);
}
