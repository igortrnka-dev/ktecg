"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  DEFAULT_ASSIGNMENT,
  FEATURE_KEYS,
  MAX_SKILLS_PER_FEATURE,
  deleteCustomSkill,
  getSkillSettings,
  parseKey,
  saveSkillSettings,
  syncBundledSkills,
  uploadCustomSkill,
} from "@/lib/ai/skills";
import { clearSkillError } from "@/lib/ai/skill-status";

const PAGE = "/admin/skills";
const back = (kind: "ok" | "error", text: string): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(text)}`);
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300);

/** "Nahrať skills KTechnology": uploads /skills; the first time it also switches them on for every feature. */
export async function syncSkills() {
  await requireAdmin();
  if (!process.env.ANTHROPIC_API_KEY) back("error", "Chýba ANTHROPIC_API_KEY, skills sa nedajú nahrať.");
  let result: Awaited<ReturnType<typeof syncBundledSkills>>;
  try {
    result = await syncBundledSkills();
  } catch (err) {
    return back("error", `Nahratie zlyhalo: ${reason(err)}`);
  }
  const settings = await getSkillSettings();
  const firstTime = FEATURE_KEYS.every((f) => settings.features[f].length === 0);
  if (firstTime) {
    for (const f of FEATURE_KEYS) {
      settings.features[f] = DEFAULT_ASSIGNMENT[f].map((name) => result.keys[name]).filter(Boolean);
    }
    settings.enabled = true;
    await saveSkillSettings(settings);
  }
  revalidatePath(PAGE);
  const parts = [
    result.created.length ? `nové: ${result.created.length}` : "",
    result.updated.length ? `aktualizované: ${result.updated.length}` : "",
  ].filter(Boolean);
  back("ok", `Skills KTechnology sú nahrané (${parts.join(", ") || "bez zmien"}).${firstTime ? " Zapol som ich pre všetky funkcie." : ""}`);
}

/** The feature × skill checkboxes and the main switch. */
export async function saveSkillAssignment(form: FormData) {
  await requireAdmin();
  const settings = await getSkillSettings();
  settings.enabled = form.get("enabled") === "on";
  for (const f of FEATURE_KEYS) {
    const keys = [...new Set(form.getAll(`f_${f}`).map(String))].filter((k) => parseKey(k) !== null);
    if (keys.length > MAX_SKILLS_PER_FEATURE) back("error", `Jedna funkcia môže mať najviac ${MAX_SKILLS_PER_FEATURE} skills.`);
    settings.features[f] = keys;
  }
  await saveSkillSettings(settings);
  await clearSkillError();
  revalidatePath(PAGE);
  back("ok", settings.enabled ? "Uložené. Claude bude používať vybrané skills." : "Uložené. Skills sú vypnuté.");
}

/** "Nahrať vlastný skill": a .zip, or SKILL.md with its other files. */
export async function uploadSkill(form: FormData) {
  await requireAdmin();
  if (!process.env.ANTHROPIC_API_KEY) back("error", "Chýba ANTHROPIC_API_KEY, skill sa nedá nahrať.");
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.reduce((n, f) => n + f.size, 0) > 30 * 1024 * 1024) back("error", "Skill môže mať spolu najviac 30 MB.");
  let result: Awaited<ReturnType<typeof uploadCustomSkill>>;
  try {
    result = await uploadCustomSkill(files);
  } catch (err) {
    return back("error", `Skill sa nepodarilo nahrať: ${reason(err)}`);
  }
  revalidatePath(PAGE);
  back("ok", `Skill ${result.name} je ${result.updated ? "aktualizovaný (nová verzia)" : "nahraný"}. Zapnite ho pri funkciách nižšie.`);
}

export async function removeSkill(form: FormData) {
  await requireAdmin();
  const key = String(form.get("key") ?? "");
  const ref = parseKey(key);
  if (!ref || ref.type !== "custom") back("error", "Zmazať sa dajú iba vlastné skills.");
  try {
    await deleteCustomSkill(ref!.skill_id);
  } catch (err) {
    return back("error", `Skill sa nepodarilo zmazať: ${reason(err)}`);
  }
  const settings = await getSkillSettings();
  for (const f of FEATURE_KEYS) settings.features[f] = settings.features[f].filter((k) => k !== key);
  await saveSkillSettings(settings);
  revalidatePath(PAGE);
  back("ok", "Skill je zmazaný.");
}
