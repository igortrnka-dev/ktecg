import { promises as fs } from "node:fs";
import path from "node:path";
import { toFile } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/supabase/admin";
import { anthropic } from "./client";

/**
 * Agent Skills: folders with a SKILL.md that live in the Anthropic workspace of the API key
 * (Skills API) and are loaded into Claude's code-execution container on each call that names them.
 * The admin page /admin/skills uploads the bundles from /skills, uploads custom ones and chooses
 * which skills each Claude feature of the admin uses (settings key "ai_skills").
 */

export const SKILL_FEATURES = {
  prospecting: { label: "AI vyhľadávanie firiem", hint: "hľadanie nových firiem v kampaniach" },
  leads: { label: "Leady a dopyty z webu", hint: "hodnotenie, obohatenie leadu, návrh e-mailu, odpoveď na dopyt" },
  market: { label: "Analýzy trhu", hint: "prieskum krajiny a správa o trhu" },
  outreach: { label: "E-mailové kampane", hint: "prvý e-mail a follow-upy pre kampane" },
} as const;
export type SkillFeature = keyof typeof SKILL_FEATURES;
export const FEATURE_KEYS = Object.keys(SKILL_FEATURES) as SkillFeature[];

/** The API accepts at most 20 skills per request; fewer keep each call fast. */
export const MAX_SKILLS_PER_FEATURE = 8;

/** A chosen skill, stored as "custom:skill_…" or "anthropic:xlsx". */
export type SkillKey = string;
export type SkillSettings = { enabled: boolean; features: Record<SkillFeature, SkillKey[]> };

const SETTINGS_KEY = "ai_skills";
const emptyFeatures = () => Object.fromEntries(FEATURE_KEYS.map((f) => [f, []])) as unknown as Record<SkillFeature, SkillKey[]>;

export async function getSkillSettings(): Promise<SkillSettings> {
  const { data } = await db().from("settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
  const value = (data?.value ?? {}) as Partial<SkillSettings>;
  const features = emptyFeatures();
  for (const f of FEATURE_KEYS) {
    const list = value.features?.[f];
    if (Array.isArray(list)) features[f] = list.filter((k): k is string => typeof k === "string" && parseKey(k) !== null);
  }
  return { enabled: value.enabled === true, features };
}

export async function saveSkillSettings(settings: SkillSettings) {
  const { error } = await db()
    .from("settings")
    .upsert({ key: SETTINGS_KEY, value: settings, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export function parseKey(key: string): Anthropic.Beta.BetaSkillParams | null {
  const m = /^(custom|anthropic):([A-Za-z0-9_\-.]{1,128})$/.exec(key);
  return m ? { type: m[1] as "custom" | "anthropic", skill_id: m[2], version: "latest" } : null;
}

export const skillKey = (s: Pick<Anthropic.Skill, "id" | "source">): SkillKey =>
  `${s.source.type === "custom" ? "custom" : "anthropic"}:${s.id}`;

/**
 * The skills a feature should load, or [] when skills are off or Claude is not connected.
 * Never throws: a broken setting must not stop the feature itself.
 */
export async function skillsFor(feature: SkillFeature): Promise<Anthropic.Beta.BetaSkillParams[]> {
  if (!process.env.ANTHROPIC_API_KEY) return [];
  try {
    const settings = await getSkillSettings();
    if (!settings.enabled) return [];
    return settings.features[feature]
      .slice(0, MAX_SKILLS_PER_FEATURE)
      .map(parseKey)
      .filter((s): s is Anthropic.Beta.BetaSkillParams => s !== null);
  } catch {
    return [];
  }
}

/* ---------- Skills in the Anthropic workspace ---------- */

export type WorkspaceSkill = {
  key: SkillKey;
  id: string;
  name: string;
  source: Anthropic.SkillSource["type"];
  updated_at: string;
  latest_version_id: string;
};

/** Every skill the API key can use: custom ones from the workspace and Anthropic's ready-made ones. */
export async function listWorkspaceSkills(): Promise<WorkspaceSkill[]> {
  const out: WorkspaceSkill[] = [];
  for await (const s of anthropic().skills.list()) {
    if (s.source.type !== "custom" && s.source.type !== "anthropic") continue;
    out.push({
      key: skillKey(s),
      id: s.id,
      name: s.display_name,
      source: s.source.type,
      updated_at: s.updated_at,
      latest_version_id: s.latest_version_id,
    });
    if (out.length >= 200) break;
  }
  return out.sort((a, b) => (a.source === b.source ? a.name.localeCompare(b.name) : a.source === "custom" ? -1 : 1));
}

/* ---------- KTechnology's own skills, kept in the repository ---------- */

const BUNDLE_DIR = path.join(process.cwd(), "skills");

export type Bundle = { name: string; description: string; files: { path: string; content: Buffer }[] };

/** Reads `name` and `description` from a SKILL.md frontmatter. */
export function frontmatter(md: string): { name: string; description: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return null;
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, "m").exec(m[1])?.[1].trim().replace(/^["']|["']$/g, "") ?? "";
  const name = field("name");
  const description = field("description");
  return name && description ? { name, description } : null;
}

async function walk(dir: string, base = ""): Promise<{ path: string; full: string }[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const out: { path: string; full: string }[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel)));
    else if (e.isFile()) out.push({ path: rel, full: path.join(dir, e.name) });
  }
  return out;
}

/** The skill folders under /skills (each with SKILL.md). */
export async function bundledSkills(): Promise<Bundle[]> {
  let dirs: string[];
  try {
    dirs = (await fs.readdir(BUNDLE_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const bundles: Bundle[] = [];
  for (const dir of dirs) {
    const files = await walk(path.join(BUNDLE_DIR, dir));
    const skillMd = files.find((f) => f.path === "SKILL.md");
    if (!skillMd) continue;
    const meta = frontmatter(await fs.readFile(skillMd.full, "utf8"));
    if (!meta) continue;
    bundles.push({
      ...meta,
      files: await Promise.all(files.map(async (f) => ({ path: `${dir}/${f.path}`, content: await fs.readFile(f.full) }))),
    });
  }
  return bundles;
}

const uploadables = (files: { path: string; content: Buffer }[]) =>
  Promise.all(files.map((f) => toFile(f.content, f.path, { type: f.path.endsWith(".md") ? "text/markdown" : "application/octet-stream" })));

/**
 * Uploads every bundle: a new skill when the workspace has none with its name, else a new version
 * (a full snapshot) of the existing one. Returns the workspace keys by bundle name.
 */
export async function syncBundledSkills(): Promise<{ created: string[]; updated: string[]; keys: Record<string, SkillKey> }> {
  const bundles = await bundledSkills();
  const existing = (await listWorkspaceSkills()).filter((s) => s.source === "custom");
  const created: string[] = [];
  const updated: string[] = [];
  const keys: Record<string, SkillKey> = {};
  for (const b of bundles) {
    const files = await uploadables(b.files);
    const match = existing.find((s) => s.name === b.name);
    if (match) {
      await anthropic().skills.versions.create(match.id, { files });
      updated.push(b.name);
      keys[b.name] = match.key;
    } else {
      const skill = await anthropic().skills.create({ files, display_name: b.name });
      created.push(b.name);
      keys[b.name] = skillKey(skill);
    }
  }
  return { created, updated, keys };
}

/** Which of KTechnology's skills each feature uses after the first upload. */
export const DEFAULT_ASSIGNMENT: Record<SkillFeature, string[]> = {
  prospecting: ["ktech-sales-playbook", "ktech-prospect-research", "ktech-lead-scoring", "ktech-cold-email"],
  leads: ["ktech-sales-playbook", "ktech-prospect-research", "ktech-lead-scoring", "ktech-cold-email", "ktech-objections-and-calls"],
  market: ["ktech-sales-playbook", "ktech-market-analysis", "ktech-prospect-research"],
  outreach: ["ktech-sales-playbook", "ktech-cold-email", "ktech-objections-and-calls"],
};

/** Uploads a custom skill from a .zip or from loose files (one of them SKILL.md) picked in the admin. */
export async function uploadCustomSkill(files: File[]): Promise<{ name: string; key: SkillKey; updated: boolean }> {
  if (!files.length) throw new Error("Vyberte súbor SKILL.md alebo .zip so skillom.");
  const zip = files.length === 1 && /\.zip$/i.test(files[0].name);
  let name: string;
  let uploads: Awaited<ReturnType<typeof toFile>>[];
  if (zip) {
    name = files[0].name.replace(/\.zip$/i, "");
    uploads = [await toFile(Buffer.from(await files[0].arrayBuffer()), files[0].name, { type: "application/zip" })];
  } else {
    const skillMd = files.find((f) => f.name === "SKILL.md");
    if (!skillMd) throw new Error("Medzi súbormi chýba SKILL.md.");
    const meta = frontmatter(await skillMd.text());
    if (!meta) throw new Error("SKILL.md musí začínať hlavičkou s poľami name a description.");
    if (!/^[a-z0-9-]{1,64}$/.test(meta.name) || /anthropic|claude/.test(meta.name))
      throw new Error("Pole name smie mať len malé písmená, číslice a pomlčky (do 64 znakov) a nesmie obsahovať slová anthropic ani claude.");
    name = meta.name;
    uploads = await Promise.all(
      files.map(async (f) => toFile(Buffer.from(await f.arrayBuffer()), `${meta.name}/${f.name}`, { type: f.type || undefined })),
    );
  }
  const match = (await listWorkspaceSkills()).find((s) => s.source === "custom" && s.name === name);
  if (match) {
    await anthropic().skills.versions.create(match.id, { files: uploads });
    return { name, key: match.key, updated: true };
  }
  const skill = await anthropic().skills.create({ files: uploads, ...(zip ? {} : { display_name: name }) });
  return { name: skill.display_name, key: skillKey(skill), updated: false };
}

export async function deleteCustomSkill(id: string) {
  await anthropic().skills.delete(id);
}
