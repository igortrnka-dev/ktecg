import * as z from "zod/v4";
import { db } from "../supabase/admin";
import { getCompanyProfile } from "../ai/client";
import { AiStepError, aiErrorText } from "../ai/errors";
import { extract, type Usage } from "../ai/research";
import { simulateAi } from "../demo/mode";
import { marketTitle, type MarketReportRow } from "../market";
import { plural } from "../plural";
import { normAddress } from "../mail/parse";
import { skillsFor } from "@/lib/ai/skills";

/*
 * E-mail campaigns: picking the leads, and Claude writing each lead's first e-mail and follow-ups from the lead's
 * research and a market analysis of its country. Everything Claude writes is a draft until the owner approves the
 * campaign (send.ts sends only approved e-mails).
 */

export const CAMPAIGN_STATUSES = ["generating", "review", "sending", "paused", "done", "failed"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export type MessageStatus = "draft" | "queued" | "sending" | "sent" | "skipped" | "stopped" | "failed";

export type CampaignFilters = { countries: string[]; tiers: string[]; statuses: string[]; max: number; sme?: boolean; personal?: boolean; lead_ids: string[] };

export type OutreachCampaign = {
  id: string;
  name: string;
  status: CampaignStatus;
  market_report_id: string | null;
  filters: CampaignFilters;
  instructions: string;
  follow_ups: number;
  follow_up_days: number;
  log: string;
  error: string | null;
  usage: Partial<Usage>;
  approved_at: string | null;
  created_at: string;
  finished_at: string | null;
};

export type OutreachMessage = {
  id: string;
  campaign_id: string;
  lead_id: string;
  step: number;
  to_email: string | null;
  to_name: string | null;
  language: string | null;
  subject: string;
  body: string;
  status: MessageStatus;
  note: string | null;
  scheduled_at: string | null;
  sent_at: string | null;
  message_id: string | null;
  created_at: string;
};

/** Leads one campaign may write to. */
export const MAX_LEADS = 50;
/** Lead statuses a campaign may pick: before contact, or contacted earlier without a reply. */
export const PICKABLE_STATUSES = ["new", "qualified", "contacted"];
/** Campaign statuses that hold their leads: such a lead is not picked by another campaign. */
const OPEN: CampaignStatus[] = ["generating", "review", "sending", "paused"];
/** A campaign still "generating" after this was cut off by a restart. */
const STALE_MS = 60 * 60 * 1000;

const stamp = () => new Date().toISOString().slice(11, 19);

/* ---------- countries and languages ---------- */

/** Country names as leads and analyses spell them (English, Slovak, German, local) → [key, language]. */
const COUNTRIES: [names: string[], lang: string][] = [
  [["germany", "nemecko", "deutschland", "de"], "de"],
  [["austria", "rakúsko", "österreich", "at"], "de"],
  [["switzerland", "švajčiarsko", "schweiz", "ch"], "de"],
  [["norway", "nórsko", "norge", "norwegen", "no"], "nb"],
  [["sweden", "švédsko", "sverige", "schweden", "se"], "sv"],
  [["finland", "fínsko", "suomi", "finnland", "fi"], "fi"],
  [["denmark", "dánsko", "danmark", "dänemark", "dk"], "da"],
  [["netherlands", "holandsko", "nizozemsko", "nederland", "niederlande", "nl"], "nl"],
  [["belgium", "belgicko", "belgië", "belgique", "belgien", "be"], "nl"],
  [["france", "francúzsko", "frankreich", "fr"], "fr"],
  [["italy", "taliansko", "italia", "italien", "it"], "it"],
  [["slovakia", "slovensko", "slowakei", "sk"], "sk"],
  [["czechia", "czech republic", "česko", "česká republika", "tschechien", "cz"], "cs"],
  [["poland", "poľsko", "polska", "polen", "pl"], "pl"],
];

const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();

/** One key per country, so "Nemecko" and "Germany" are the same. */
export function countryKey(country?: string | null): string {
  const c = norm(country);
  const hit = COUNTRIES.find(([names]) => names.includes(c));
  return hit ? hit[0][0] : c;
}

/** The language to write to a company in: the lead's own choice, else its country's main business language. */
export function languageFor(lead: { outreach_language?: string | null; country?: string | null }): string {
  const own = norm(lead.outreach_language);
  if (own && own !== "auto") return own;
  return COUNTRIES.find(([names]) => names.includes(norm(lead.country)))?.[1] ?? "en";
}

/* ---------- picking leads ---------- */

type Contact = { name?: string; role?: string; email?: string };
type LeadRow = {
  id: string;
  company_name: string;
  domain: string | null;
  website: string | null;
  country: string | null;
  city: string | null;
  industry: string | null;
  company_size: string | null;
  description: string | null;
  signals: { type: string; detail: string; url: string }[] | null;
  contacts: Contact[] | null;
  score: number | null;
  tier: string | null;
  qualification: string | null;
  recommended_roles: string[] | null;
  outreach_language: string | null;
  outreach_subject: string | null;
  outreach_body: string | null;
  status: string;
};

export async function optedOut(emails: string[]): Promise<Set<string>> {
  const list = [...new Set(emails.map(normAddress).filter((e) => e.includes("@")))];
  if (!list.length) return new Set();
  const { data, error } = await db().from("email_optouts").select("email").in("email", list);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => r.email as string));
}

/** Shared mailboxes (info@, office@, kontakt@…): they reach the company, not a person. */
const GENERIC = /^(info|office|kontakt|contact|mail|post|hello|hallo|hej|sales|vertrieb|verkauf|service|support|admin|zentrale|reception|empfang|bewerbung|jobs|karriere|career|careers|hr|personal|team|firma|company|kancelaria|obchod|sekretariat|sekretariat|anfrage|anfragen|enquiries|inquiries|general|mailbox|noreply|no-reply)([.\-_]?[a-z]{0,3})?@/i;

export function isGenericEmail(email?: string | null): boolean {
  return GENERIC.test(normAddress(email));
}

/** Whether the contact is a named person with their own address (not a shared mailbox). */
export function isPersonal(c: Contact): boolean {
  return Boolean(c.name?.trim()) && normAddress(c.email).includes("@") && !isGenericEmail(c.email);
}

/**
 * Who the campaign writes to: a named person with their own address first (the decision maker the research found),
 * else a named contact on a shared address, else any address. Opted-out addresses are skipped.
 */
function recipient(lead: LeadRow, blocked: Set<string>): Contact | null {
  const usable = (lead.contacts ?? []).filter((c) => normAddress(c.email).includes("@") && !blocked.has(normAddress(c.email)));
  return usable.find(isPersonal) ?? usable.find((c) => c.name?.trim()) ?? usable[0] ?? null;
}

/** Leads held by an open campaign. */
async function leadsInOpenCampaigns(): Promise<Set<string>> {
  const { data: open, error } = await db().from("outreach_campaigns").select("id").in("status", OPEN);
  if (error) throw new Error(error.message);
  const ids = (open ?? []).map((c) => c.id as string);
  if (!ids.length) return new Set();
  const { data, error: msgError } = await db().from("outreach_messages").select("lead_id").in("campaign_id", ids);
  if (msgError) throw new Error(msgError.message);
  return new Set((data ?? []).map((r) => r.lead_id as string));
}

/** Above this many employees a company counts as too large for KTechnology (owner's SME focus). */
export const SME_MAX_EMPLOYEES = 500;

/**
 * Whether the lead's company_size ("50-200", "ca. 1.200 Mitarbeiter", ">5000") says it is larger than an SME: its
 * smallest number is above SME_MAX_EMPLOYEES. An unknown size is not too large.
 */
export function tooLarge(size?: string | null): boolean {
  const numbers = (size ?? "")
    .replace(/(\d)[.\s'’,](?=\d{3}\b)/g, "$1")
    .match(/\d+/g)
    ?.map(Number)
    .filter((n) => n > 0);
  if (!numbers?.length) return false;
  const k = /\d\s*k\b/i.test(size ?? "") ? 1000 : 1;
  return Math.min(...numbers) * k > SME_MAX_EMPLOYEES;
}

export type Selection = { leads: LeadRow[]; withoutEmail: number; busy: number; large: number; generic: number };

/** The leads a new campaign with these filters would write to, best score first. */
export async function selectLeads(f: Pick<CampaignFilters, "countries" | "tiers" | "statuses" | "max" | "sme" | "personal">): Promise<Selection> {
  let query = db()
    .from("leads")
    .select("*")
    .in("status", f.statuses.length ? f.statuses : ["new", "qualified"])
    .order("score", { ascending: false, nullsFirst: false })
    .limit(1000);
  if (f.tiers.length) query = query.in("tier", f.tiers);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const countries = new Set(f.countries.map(countryKey));
  const matching = ((data ?? []) as LeadRow[]).filter((l) => !countries.size || countries.has(countryKey(l.country)));
  const inCountry = f.sme === false ? matching : matching.filter((l) => !tooLarge(l.company_size));
  const held = await leadsInOpenCampaigns();
  const free = inCountry.filter((l) => !held.has(l.id));
  const blocked = await optedOut(free.flatMap((l) => (l.contacts ?? []).map((c) => c.email ?? "")));
  const withEmail = free.filter((l) => recipient(l, blocked));
  const reachable = f.personal ? withEmail.filter((l) => isPersonal(recipient(l, blocked)!)) : withEmail;
  return {
    leads: reachable.slice(0, Math.min(MAX_LEADS, Math.max(1, f.max))),
    withoutEmail: free.length - withEmail.length,
    generic: withEmail.length - reachable.length,
    busy: inCountry.length - free.length,
    large: matching.length - inCountry.length,
  };
}

/** Creates the campaign with its chosen leads, or returns why it cannot. */
export async function createOutreachCampaign(input: {
  name: string;
  market_report_id: string | null;
  countries: string[];
  tiers: string[];
  statuses: string[];
  max: number;
  sme: boolean;
  personal: boolean;
  instructions: string;
  follow_ups: number;
  follow_up_days: number;
}): Promise<{ id: string } | { error: string }> {
  const selection = await selectLeads(input);
  if (!selection.leads.length) {
    return {
      error: `Týmto podmienkam nezodpovedá žiadny lead s e-mailovou adresou kontaktu, ktorý nie je v inej otvorenej kampani.${selection.generic ? ` ${selection.generic} ${plural(selection.generic, "lead má", "leady majú", "leadov má")} len všeobecnú adresu (info@…): doplňte im kontaktnú osobu tlačidlom „Preskúmať znova s Claude“ alebo ručne.` : ""}`,
    };
  }
  const filters: CampaignFilters = {
    countries: input.countries,
    tiers: input.tiers,
    statuses: input.statuses,
    max: input.max,
    sme: input.sme,
    personal: input.personal,
    lead_ids: selection.leads.map((l) => l.id),
  };
  const { data, error } = await db()
    .from("outreach_campaigns")
    .insert({
      name: input.name,
      market_report_id: input.market_report_id,
      filters,
      instructions: input.instructions,
      follow_ups: input.follow_ups,
      follow_up_days: input.follow_up_days,
      log: `${stamp()}  Vybraté leady: ${selection.leads.length}${selection.withoutEmail ? `, bez e-mailu kontaktu vynechané: ${selection.withoutEmail}` : ""}${selection.busy ? `, v inej otvorenej kampani: ${selection.busy}` : ""}${selection.generic ? `, len so všeobecnou adresou (info@…) vynechané: ${selection.generic}` : ""}${selection.large ? `, veľké firmy (nad ${SME_MAX_EMPLOYEES} zamestnancov) vynechané: ${selection.large}` : ""}.`,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Kampaň sa nepodarilo uložiť.");
  return { id: data.id };
}

/** Like closeStaleReports: writing lives only as a promise in this process. */
export async function closeStaleCampaigns() {
  const { data } = await db()
    .from("outreach_campaigns")
    .select("id, log")
    .eq("status", "generating")
    .lt("created_at", new Date(Date.now() - STALE_MS).toISOString());
  for (const c of data ?? []) {
    if (writing.has(c.id)) continue;
    const { count } = await db().from("outreach_messages").select("id", { count: "exact", head: true }).eq("campaign_id", c.id);
    await db()
      .from("outreach_campaigns")
      .update(
        count
          ? { status: "review", log: `${c.log}\n${stamp()}  Písanie sa prerušilo (reštart servera). Hotové návrhy sú nižšie, ostatné firmy dopíše tlačidlo „Dopísať zvyšné firmy“.` }
          : { status: "failed", error: "Písanie sa prerušilo (napr. reštart servera). Vytvorte kampaň znova.", finished_at: new Date().toISOString() },
      )
      .eq("id", c.id);
  }
}

/* ---------- writing ---------- */

const Sequence = z.object({
  language: z.string().describe("ISO 639-1 code of the language the e-mails are written in"),
  subject: z.string().describe("Subject of the first e-mail: short, specific, no clickbait, no ALL CAPS"),
  body: z.string().describe("The first e-mail, plain text, greeting to closing line, without name, signature or footer"),
  follow_ups: z
    .array(z.object({ body: z.string().describe("Plain text, greeting to closing line, without name, signature or footer") }))
    .describe("Follow-up e-mails sent as replies in the same thread if there is no answer, in order"),
});
type SequenceData = z.infer<typeof Sequence>;

const SYSTEM = (profile: string) => `You are the sales copywriter of KTechnology s.r.o.

About KTechnology:
${profile}

You write short, personal B2B cold e-mails and follow-ups to companies that may need skilled industrial staff.
Rules:
- Use only facts about KTechnology from the profile above; never invent certifications, figures, prices, rates,
  references, customers or countries. Never quote wages or hourly rates.
- Use only facts about the prospect from the lead data given; never invent people, projects or numbers.
- Plain text, no links, no attachments mentioned, no emojis, no marketing superlatives.
- Formal address in the language (Sie, vous, Ni, De…). Use the contact's name only in a form that does not need
  guessing their gender; if unsure, use a neutral greeting.
- Do not write the sender's name, a signature, contact details, a legal notice or an unsubscribe line: they are
  added automatically below the text. End with a closing greeting line only.
- In German texts, avoid construction-site wording (Baustelle, Bau-).
- The readers are mostly owners, managing directors and plant or production managers of small and mid-sized
  companies: write to them directly and practically (a flexible partner who takes the hiring burden off them, quick
  start, one contact), not like a corporate procurement pitch.`;

function marketContext(report: MarketReportRow | null, lead: LeadRow): string {
  const r = report?.report;
  if (!r) return "";
  const mentioned = r.companies.find(
    (c) => norm(c.name) === norm(lead.company_name) || (lead.domain && norm(c.website).includes(lead.domain)),
  );
  return `<market_analysis title="${marketTitle(report!)}" date="${report!.created_at.slice(0, 10)}">
Summary: ${r.summary}
Demand signals: ${r.demand_signals.slice(0, 6).map((s) => `${s.title}: ${s.detail}`).join(" | ")}
Industries: ${r.industries.slice(0, 5).map((i) => `${i.name}: ${i.detail}`).join(" | ")}
Regions: ${r.regions.slice(0, 5).map((i) => i.name).join(", ")}
${mentioned ? `This company is named in the analysis: ${mentioned.signal}` : ""}
</market_analysis>
Use the market analysis only as light background (at most one sentence, e.g. that many firms in their region or
industry are short of these trades), never with figures, and never say it is "our analysis".`;
}

async function marketReports(): Promise<MarketReportRow[]> {
  const { data } = await db().from("market_reports").select("*").eq("status", "done").order("created_at", { ascending: false }).limit(50);
  return (data ?? []) as MarketReportRow[];
}

/** The campaign's chosen analysis, else the newest finished one for the lead's country. */
function reportFor(lead: LeadRow, chosen: MarketReportRow | null, all: MarketReportRow[]): MarketReportRow | null {
  if (chosen) return chosen;
  const key = countryKey(lead.country);
  return all.find((r) => key && countryKey(r.country) === key) ?? null;
}

async function writeSequence(opts: {
  profile: string;
  campaign: OutreachCampaign;
  lead: LeadRow;
  report: MarketReportRow | null;
  contact: Contact;
  usage: Usage;
  extra?: string;
}): Promise<SequenceData> {
  const { campaign, lead, contact } = opts;
  const language = languageFor(lead);
  const n = campaign.follow_ups;
  const result = await extract({
    skills: await skillsFor("outreach"),
    system: SYSTEM(opts.profile),
    schema: Sequence,
    usage: opts.usage,
    prompt: `Write a cold e-mail sequence to this company in language "${language}".

1. The first e-mail: 80-140 words. Open with their concrete, recent signal (job ads, expansion, project, outage)
   from the lead data, say in one or two sentences how KTechnology can help (the roles we recommend for them), and
   end with one simple question or a call to action (a short call this or next week).
2. Exactly ${n} follow-up e-mail${n === 1 ? "" : "s"}, sent as replies in the same thread, ${campaign.follow_up_days}
   working days apart if they do not answer. Each 40-80 words, adds something new (a different angle or benefit from
   the profile, e.g. one contact and one invoice, crews on site in about 14 days, replacement), never just "following
   up". ${n > 1 ? "The last one closes politely and offers to stop writing." : ""}
${lead.outreach_subject || lead.outreach_body ? "\nThe lead already has a draft e-mail; reuse its good points, but follow the rules above.\n" : ""}
${campaign.instructions ? `The owner's instructions for this campaign: ${campaign.instructions}\n` : ""}${opts.extra ? `Extra instructions for this company: ${opts.extra}\n` : ""}
<recipient>${JSON.stringify({ name: contact.name ?? "", role: contact.role ?? "", shared_mailbox: isGenericEmail(contact.email) })}</recipient>
${isGenericEmail(contact.email) ? "The address is a shared company mailbox: address the e-mail to the person named in recipient if there is one (\"for the attention of\" style in the language), else to the right role (production or plant management), and ask to forward it to them.\n" : ""}
<lead>${JSON.stringify({
      company: lead.company_name,
      website: lead.website ?? lead.domain,
      country: lead.country,
      city: lead.city,
      industry: lead.industry,
      size: lead.company_size,
      description: lead.description,
      signals: lead.signals,
      qualification: lead.qualification,
      recommended_roles: lead.recommended_roles,
      existing_draft: lead.outreach_subject || lead.outreach_body ? { subject: lead.outreach_subject, body: lead.outreach_body } : undefined,
    })}</lead>
${marketContext(opts.report, lead)}`,
  });
  if (!result.subject.trim() || !result.body.trim()) throw new AiStepError("Claude nevrátil text e-mailu.");
  return { ...result, follow_ups: result.follow_ups.slice(0, n) };
}

/** A sample sequence for the local preview without an Anthropic key. */
function sampleSequence(campaign: OutreachCampaign, lead: LeadRow, contact: Contact): SequenceData {
  const signal = lead.signals?.[0]?.detail ?? "Ihre aktuellen Stellenanzeigen";
  const roles = (lead.recommended_roles ?? []).slice(0, 3).join(", ") || "Fachkräfte";
  const hello = contact.name ? `Guten Tag ${contact.name},` : "Guten Tag,";
  return {
    language: "de",
    subject: `${roles} für ${lead.company_name}`,
    body: `${hello}\n\n(Ukážkový text, bez ANTHROPIC_API_KEY Claude nepíše.) Wir haben gesehen: ${signal}. KTechnology stellt erfahrene ${roles} mit geprüften Fähigkeiten für Ihre Projekte bereit, mit einem Ansprechpartner und einer Rechnung.\n\nHätten Sie diese oder nächste Woche 15 Minuten für ein kurzes Gespräch?\n\nMit freundlichen Grüßen`,
    follow_ups: Array.from({ length: campaign.follow_ups }, (_, i) => ({
      body: `${hello}\n\n(Ukážkový text) ${i === campaign.follow_ups - 1 ? "Ich möchte Sie nicht weiter stören. Falls der Bedarf später entsteht, melden Sie sich gern." : "Unsere Teams sind in der Regel in etwa 14 Tagen vor Ort, und bei Ausfall stellen wir schnell Ersatz."}\n\nMit freundlichen Grüßen`,
    })),
  };
}

/** Saves one lead's drafts, replacing its unsent ones. */
async function saveDrafts(campaign: OutreachCampaign, lead: LeadRow, contact: Contact, seq: SequenceData) {
  const { error: delError } = await db()
    .from("outreach_messages")
    .delete()
    .eq("campaign_id", campaign.id)
    .eq("lead_id", lead.id)
    .in("status", ["draft", "failed", "skipped"]);
  if (delError) throw new Error(delError.message);
  const rows = [seq.body, ...seq.follow_ups.map((f) => f.body)].map((body, step) => ({
    campaign_id: campaign.id,
    lead_id: lead.id,
    step,
    to_email: normAddress(contact.email),
    to_name: contact.name?.trim() || null,
    language: seq.language.trim().toLowerCase().slice(0, 5) || languageFor(lead),
    subject: step === 0 ? seq.subject.trim() : `Re: ${seq.subject.trim()}`,
    body: body.trim(),
    status: "draft",
  }));
  const { error } = await db().from("outreach_messages").insert(rows);
  if (error) throw new Error(error.message);
}

async function loadCampaign(id: string): Promise<OutreachCampaign> {
  const { data, error } = await db().from("outreach_campaigns").select("*").eq("id", id).single<OutreachCampaign>();
  if (error || !data) throw new AiStepError("Kampaň sa nenašla, možno bola zmazaná.");
  return data;
}

/** Runs the writing in the background, like startMarketReport. */
/** Campaigns this server process is writing right now; one that is "generating" but not here was cut off by a restart. */
const g = globalThis as unknown as { __ktOutreachWriting?: Set<string> };
const writing = (g.__ktOutreachWriting ??= new Set<string>());

export function startWriting(id: string) {
  if (writing.has(id)) return;
  void writeCampaign(id).catch((err) => console.error("Outreach writing failed", id, err));
}

/** The chosen leads that have no e-mails in the campaign yet. */
export async function unwrittenLeads(campaign: Pick<OutreachCampaign, "id" | "filters">): Promise<string[]> {
  const ids = campaign.filters.lead_ids ?? [];
  if (!ids.length) return [];
  const { data, error } = await db().from("outreach_messages").select("lead_id").eq("campaign_id", campaign.id).limit(5000);
  if (error) throw new Error(error.message);
  const done = new Set((data ?? []).map((r) => r.lead_id as string));
  return ids.filter((leadId) => !done.has(leadId));
}

/**
 * Picks up writing that a server restart (e.g. a deploy) cut off: every campaign still "generating" that this process
 * is not writing goes on with the leads that have no e-mails yet. Called when the server starts.
 */
export async function resumeWriting() {
  const { data, error } = await db().from("outreach_campaigns").select("id").eq("status", "generating");
  if (error) throw new Error(error.message);
  for (const c of data ?? []) if (!writing.has(c.id)) startWriting(c.id);
}

/** "Dopísať zvyšné firmy": a campaign in review writes the chosen leads it is missing. */
export async function continueWriting(id: string): Promise<number> {
  const campaign = await loadCampaign(id);
  if (campaign.status !== "review" && campaign.status !== "failed") return 0;
  const missing = await unwrittenLeads(campaign);
  if (!missing.length) return 0;
  const { error } = await db().from("outreach_campaigns").update({ status: "generating", error: null, finished_at: null }).eq("id", id);
  if (error) throw new Error(error.message);
  if (simulateAi()) await writeCampaign(id);
  else startWriting(id);
  return missing.length;
}

/** Writes every chosen lead's e-mails, one lead at a time; a failed lead is logged and the rest go on. */
export async function writeCampaign(id: string) {
  if (writing.has(id)) return;
  writing.add(id);
  try {
    await writeCampaignNow(id);
  } finally {
    writing.delete(id);
  }
}

async function writeCampaignNow(id: string) {
  let campaign = await loadCampaign(id);
  const usage: Usage = { input_tokens: 0, output_tokens: 0, web_searches: 0, ...(campaign.usage ?? {}) };
  const log = campaign.log ? [campaign.log] : [];
  const note = async (line: string) => {
    log.push(`${stamp()}  ${line}`);
    await db().from("outreach_campaigns").update({ log: log.join("\n"), usage }).eq("id", id);
  };
  try {
    const simulate = simulateAi();
    const profile = simulate ? "" : await getCompanyProfile();
    const reports = await marketReports();
    const chosen = campaign.market_report_id ? reports.find((r) => r.id === campaign.market_report_id) ?? null : null;
    // Only the leads without e-mails yet: after a restart or "Dopísať zvyšné firmy" the written ones stay as they are.
    const todo = await unwrittenLeads(campaign);
    const before = (campaign.filters.lead_ids ?? []).length - todo.length;
    if (before) await note(`Pokračujem: ${before} ${plural(before, "firma už má", "firmy už majú", "firiem už má")} návrhy, zostáva ${todo.length}.`);
    const { data: leads, error } = todo.length ? await db().from("leads").select("*").in("id", todo) : { data: [], error: null };
    if (error) throw new Error(error.message);
    const blocked = await optedOut((leads ?? []).flatMap((l: LeadRow) => (l.contacts ?? []).map((c) => c.email ?? "")));
    let written = 0;
    for (const lead of (leads ?? []) as LeadRow[]) {
      campaign = await loadCampaign(id);
      const contact = recipient(lead, blocked);
      if (!contact) {
        await note(`${lead.company_name}: vynechaná, žiadny kontakt s e-mailom (alebo sa odhlásil).`);
        continue;
      }
      const report = reportFor(lead, chosen, reports);
      try {
        const seq = simulate ? sampleSequence(campaign, lead, contact) : await writeSequence({ profile, campaign, lead, report, contact, usage });
        await saveDrafts(campaign, lead, contact, seq);
        written++;
        await note(`${lead.company_name}: napísané (${seq.language.toUpperCase()}${report ? `, analýza ${marketTitle(report)}` : ", bez analýzy trhu"}).`);
      } catch (err) {
        console.error("Outreach: lead not written", lead.id, err);
        await note(`${lead.company_name}: nenapísané – ${aiErrorText(err)}`);
      }
    }
    const total = written + before;
    await note(`Hotovo: návrhy pre ${total} ${plural(total, "firmu", "firmy", "firiem")}. Skontrolujte ich a schváľte kampaň.`);
    await db()
      .from("outreach_campaigns")
      .update(total ? { status: "review", usage } : { status: "failed", error: "Claude nenapísal ani jeden e-mail.", usage, finished_at: new Date().toISOString() })
      .eq("id", id);
  } catch (err) {
    console.error("Outreach writing failed", id, err);
    const message = aiErrorText(err);
    log.push(`${stamp()}  Chyba: ${message}`);
    await db()
      .from("outreach_campaigns")
      .update({ status: "failed", error: message, log: log.join("\n"), usage, finished_at: new Date().toISOString() })
      .eq("id", id);
  }
}

/** "Napísať znova": one lead's unsent e-mails again, with optional extra instructions. */
export async function rewriteLead(campaignId: string, leadId: string, extra: string) {
  const campaign = await loadCampaign(campaignId);
  const { data: lead } = await db().from("leads").select("*").eq("id", leadId).single<LeadRow>();
  if (!lead) throw new AiStepError("Lead sa nenašiel.");
  const { count } = await db()
    .from("outreach_messages")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("lead_id", leadId)
    .in("status", ["queued", "sending", "sent"]);
  if (count) throw new AiStepError("Tejto firme už kampaň píše, e-maily sa nedajú napísať znova.");
  const blocked = await optedOut((lead.contacts ?? []).map((c) => c.email ?? ""));
  const contact = recipient(lead, blocked);
  if (!contact) throw new AiStepError("Lead nemá kontakt s e-mailom (alebo sa odhlásil).");
  const usage: Usage = { input_tokens: 0, output_tokens: 0, web_searches: 0 };
  const reports = await marketReports();
  const chosen = campaign.market_report_id ? reports.find((r) => r.id === campaign.market_report_id) ?? null : null;
  const seq = simulateAi()
    ? sampleSequence(campaign, lead, contact)
    : await writeSequence({ profile: await getCompanyProfile(), campaign, lead, report: reportFor(lead, chosen, reports), contact, usage, extra });
  await saveDrafts(campaign, lead, contact, seq);
  await db()
    .from("outreach_campaigns")
    .update({ log: `${campaign.log}\n${stamp()}  ${lead.company_name}: napísané znova (${seq.language.toUpperCase()}).` })
    .eq("id", campaignId);
}
