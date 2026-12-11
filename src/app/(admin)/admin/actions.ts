"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { allowedEmails, isAdminUser, requireAdmin } from "@/lib/auth";
import { createAuthClient } from "@/lib/supabase/server";
import { missingSupabaseEnv } from "@/lib/supabase/config";
import { db } from "@/lib/supabase/admin";
import { runInProgress, startRun } from "@/lib/ai/prospect";
import { normalizeDomain } from "@/lib/ai/client";
import { aiErrorText } from "@/lib/ai/errors";
import { enrichLead, writeOutreach } from "@/lib/ai/leads";
import { FOLLOW_UP, NEXT_ACTION, workdayIn } from "@/lib/inquiries";
import { leadInquiryIds, redactOtherMail, redactRunLogs } from "@/lib/erase";
import { fmtDay, PRE_CONTACT } from "@/components/admin/ui";
import { isDemo, simulateAi, simulateMail } from "@/lib/demo/mode";
import { demoSignIn, demoSignOut } from "@/lib/demo/session";
import { simulateEnrich, simulateMarketReport, simulateOutreach, simulateRun } from "@/lib/demo/ai";
import { createMarketReport, startMarketReport } from "@/lib/ai/market";
import { marketLog } from "@/lib/ai/runlog";
import { httpUrl, marketTitle, type MarketReportRow } from "@/lib/market";
import { syncMail, testMailbox, type SyncResult } from "@/lib/mail/sync";
import { deleteMailAccount, defaultSmtpHost, saveMailAccount, storedPassword, DEFAULT_PORT, DEFAULT_SMTP_PORT, type MailConfig } from "@/lib/mail/config";
import { testSmtp } from "@/lib/mail/smtp";
import { MS_CALLBACK_PATH, MS_STATE_COOKIE, authorizeUrl, deleteMicrosoft, newState, readMicrosoft, saveMicrosoftApp } from "@/lib/mail/microsoft";
import { microsoftRedirectUri } from "@/lib/mail/origin";
import { isRunning, readMailState, writeMailState } from "@/lib/mail/state";
import { simulateMailSync } from "@/lib/demo/mail";

const list = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** supabase-js reports a failed write in `error` instead of throwing; throw so the panel's error page shows it. */
function check<R extends { error: { message: string } | null }>(result: R): R {
  if (result.error) throw new Error(result.error.message);
  return result;
}

export async function signIn(_: string | null, form: FormData): Promise<string | null> {
  if (isDemo()) {
    if (!process.env.DEMO_ADMIN_PASSWORD) return "Ukážkový režim: v .env.local chýba DEMO_ADMIN_PASSWORD.";
    const email = String(form.get("email")).trim().toLowerCase();
    const ok = allowedEmails().includes(email) && (await demoSignIn(email, String(form.get("password"))));
    if (!ok) return "Nesprávny e-mail alebo heslo.";
    redirect("/admin");
  }
  const missing = missingSupabaseEnv();
  if (missing.length) return `Admin ešte nie je nastavený – v .env.local chýba ${missing.join(", ")}.`;
  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email")),
    password: String(form.get("password")),
  });
  if (error) return "Nesprávny e-mail alebo heslo.";
  if (!isAdminUser(data.user)) {
    await supabase.auth.signOut();
    return "Tento účet nemá prístup.";
  }
  redirect("/admin");
}

export async function signOut() {
  if (isDemo()) {
    await demoSignOut();
    redirect("/admin/login");
  }
  if (missingSupabaseEnv().length) redirect("/admin/login");
  const supabase = await createAuthClient();
  await supabase.auth.signOut();
  redirect("/admin/login");
}

export async function saveCampaign(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const row = {
    name: String(form.get("name") || "Kampaň bez názvu"),
    countries: list(form.get("countries")),
    industries: list(form.get("industries")),
    roles: list(form.get("roles")),
    notes: String(form.get("notes") ?? ""),
    outreach_language: String(form.get("outreach_language") || "auto"),
    leads_per_run: Math.min(30, Math.max(1, Number(form.get("leads_per_run")) || 10)),
    active: form.get("active") === "on",
  };
  if (id) check(await db().from("campaigns").update(row).eq("id", id));
  else check(await db().from("campaigns").insert(row));
  revalidatePath("/admin/campaigns");
}

export async function deleteCampaign(form: FormData) {
  await requireAdmin();
  check(await db().from("campaigns").delete().eq("id", String(form.get("id"))));
  revalidatePath("/admin/campaigns");
}

export async function runCampaign(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  let started: boolean;
  if (simulateAi()) {
    started = !(await runInProgress(id));
    if (started) await simulateRun(id);
  } else {
    started = (await startRun(id, "manual")) !== null;
  }
  revalidatePath("/admin/campaigns");
  redirect(started ? "/admin/campaigns" : `/admin/campaigns?busy=${id}`);
}

export async function updateLead(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const { data: before } = await db().from("leads").select("status").eq("id", id).single();
  // The lead page saves the pipeline and the e-mail draft from separate forms, so only fields that were sent change.
  const sent = (key: string) => (form.has(key) ? String(form.get(key) ?? "") : undefined);
  const status = sent("status");
  const patch = {
    status,
    next_action: sent("next_action") === undefined ? undefined : sent("next_action") || null,
    next_action_at: sent("next_action_at") === undefined ? undefined : sent("next_action_at") || null,
    notes: sent("notes"),
    outreach_subject: sent("outreach_subject"),
    outreach_body: sent("outreach_body"),
  };
  const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
  if (Object.keys(changes).length) check(await db().from("leads").update(changes).eq("id", id));
  if (before && status && before.status !== status) {
    check(await db().from("lead_events").insert({ lead_id: id, type: "status", body: `${before.status} → ${status}` }));
  }
  revalidatePath(`/admin/leads/${id}`);
}

export async function addLead(form: FormData) {
  await requireAdmin();
  const website = String(form.get("website") ?? "").trim();
  const domain = normalizeDomain(website);
  const { data, error } = await db()
    .from("leads")
    .insert({
      company_name: String(form.get("company_name")),
      website,
      domain,
      country: String(form.get("country") ?? ""),
      source: "manual",
    })
    .select("id")
    .single();
  // The domain is unique: open the lead we already have (the page says so) instead of failing.
  if (error?.code === "23505" && domain) {
    const { data: existing } = await db().from("leads").select("id").eq("domain", domain).maybeSingle();
    if (existing) redirect(`/admin/leads/${existing.id}?existing=1`);
  }
  if (error || !data) throw new Error(error?.message ?? "Lead sa nepodarilo uložiť.");
  redirect(`/admin/leads/${data.id}`);
}

/**
 * Deletes a lead with its history and recorded e-mails (spam, test records, erasure requests), the website
 * inquiries linked to it or sent from its contacts' addresses, and the contacts' e-mails and full names in the
 * prospecting run logs and in other leads' recorded e-mails. The lead's e-mails go with it (on delete cascade),
 * also while 0004_mail.sql has not been run.
 */
export async function deleteLead(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const { data: lead } = await db().from("leads").select("company_name, contacts").eq("id", id).maybeSingle();
  if (!lead) redirect("/admin/leads");
  const inquiryIds = await leadInquiryIds(id, lead.contacts);
  if (inquiryIds.length) check(await db().from("inquiries").delete().in("id", inquiryIds));
  await redactRunLogs(lead.contacts);
  await redactOtherMail(id, lead.contacts);
  check(await db().from("lead_events").delete().eq("lead_id", id));
  check(await db().from("leads").delete().eq("id", id));
  revalidatePath("/admin", "layout");
  redirect(`/admin/leads?deleted=${encodeURIComponent(lead.company_name)}`);
}

/** Records a failed Claude step in the lead's history, where the admin sees the reason, instead of the generic error page. */
async function logAiFailure(leadId: string, what: string, err: unknown) {
  unstable_rethrow(err); // redirect() and notFound() are not failures
  console.error(`${what}:`, err);
  const { error } = await db().from("lead_events").insert({ lead_id: leadId, type: "ai", body: `${what}: ${aiErrorText(err)}` });
  if (error) console.error("Could not log the AI failure", error);
}

export async function enrich(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  try {
    if (simulateAi()) await simulateEnrich(id);
    else await enrichLead(id);
  } catch (err) {
    await logAiFailure(id, "Claude lead nepreskúmal", err);
  }
  revalidatePath(`/admin/leads/${id}`);
}

export async function rewriteOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const language = String(form.get("language") || "en");
  const instructions = String(form.get("instructions") ?? "");
  try {
    if (simulateAi()) await simulateOutreach(id, language, instructions);
    else await writeOutreach(id, language, instructions);
  } catch (err) {
    await logAiFailure(id, "Claude e-mail neprepísal", err);
  }
  revalidatePath(`/admin/leads/${id}`);
}

/**
 * "Označiť ako oslovený" / "E-mail odoslaný": records the sent e-mail. Only a new or qualified lead moves to
 * contacted (a won customer or a meeting keeps its status), and an answered inquiry task becomes a follow-up.
 */
export async function logContacted(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const { data: before } = await db().from("leads").select("status, next_action").eq("id", id).maybeSingle();
  if (!before) {
    revalidatePath(`/admin/leads/${id}`);
    return;
  }
  const promote = PRE_CONTACT.includes(before.status);
  const followUp = before.next_action === NEXT_ACTION ? { next_action: FOLLOW_UP, next_action_at: workdayIn(3) } : null;
  if (promote || followUp) check(await db().from("leads").update({ ...(promote ? { status: "contacted" } : {}), ...followUp }).eq("id", id));
  if (promote) check(await db().from("lead_events").insert({ lead_id: id, type: "status", body: `${before.status} → contacted` }));
  const next = followUp ? ` Ďalší krok „${NEXT_ACTION}“ sa zmenil na „${FOLLOW_UP}“ s termínom ${fmtDay(followUp.next_action_at)}.` : "";
  check(await db().from("lead_events").insert({ lead_id: id, type: "outreach", body: `E-mail odoslaný.${next}` }));
  revalidatePath(`/admin/leads/${id}`);
}

export async function saveSettings(form: FormData) {
  await requireAdmin();
  check(
    await db()
      .from("settings")
      .upsert({ key: "company_profile", value: String(form.get("company_profile") ?? ""), updated_at: new Date().toISOString() }),
  );
  revalidatePath("/admin/settings");
}

/** A form list of at most 10 items of at most 80 characters each, or null when it is longer. */
function shortList(v: FormDataEntryValue | null): string[] | null {
  const items = list(v);
  return items.length <= 10 && items.every((item) => item.length <= 80) ? items : null;
}

const MARKET_FIELDS = ["country", "roles", "industries", "question"] as const;

/** Back to the form with a notice; what was typed comes along, so the form shows it again. */
function backToMarketForm(form: FormData, notice: Record<string, string>): never {
  const params = new URLSearchParams(notice);
  for (const key of MARKET_FIELDS) {
    const value = String(form.get(key) ?? "").trim();
    if (value) params.set(key, value.slice(0, 1200));
  }
  redirect(`/admin/market?${params}`);
}

export async function startMarketAnalysis(form: FormData) {
  await requireAdmin();
  const country = String(form.get("country") ?? "").trim();
  const roles = shortList(form.get("roles"));
  const industries = shortList(form.get("industries"));
  // Browsers send textarea line breaks as CRLF but count them as one character against maxLength.
  const question = String(form.get("question") ?? "").replace(/\r\n?/g, "\n").trim();
  if (!country || country.length > 100) backToMarketForm(form, { error: "country" });
  if (!roles) backToMarketForm(form, { error: "roles" });
  if (!industries) backToMarketForm(form, { error: "industries" });
  if (question.length > 1000) backToMarketForm(form, { error: "question" });

  const id = await createMarketReport({ country, roles, industries, question });
  if (!id) backToMarketForm(form, { busy: "1" });
  if (simulateAi()) await simulateMarketReport(id);
  else startMarketReport(id);
  revalidatePath("/admin", "layout");
  redirect(`/admin/market/${id}`);
}

export async function deleteMarketReport(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const { data: row } = await db().from("market_reports").select("country, roles").eq("id", id).maybeSingle();
  if (row) check(await db().from("market_reports").delete().eq("id", id));
  revalidatePath("/admin", "layout");
  redirect(row ? `/admin/market?deleted=${encodeURIComponent(marketTitle(row))}` : "/admin/market");
}

async function leadIdByDomain(domain: string): Promise<string | null> {
  const { data } = await db().from("leads").select("id").eq("domain", domain).maybeSingle();
  return data?.id ?? null;
}

/**
 * "Pridať ako lead" on a company of a market analysis: a new lead, or the lead that already has the company's
 * domain. The report remembers the lead, so the page links to it, also for a company without a website.
 */
export async function addCompanyAsLead(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const index = Number(form.get("index"));
  const { data: row } = await db().from("market_reports").select("*").eq("id", id).maybeSingle<MarketReportRow>();
  const company = row?.report && Number.isInteger(index) ? row.report.companies[index] : undefined;
  if (!row?.report || !company) redirect(`/admin/market/${id}`);

  const domain = normalizeDomain(company.website);
  let leadId: string | null = null;
  if (company.lead_id) {
    const { data } = await db().from("leads").select("id").eq("id", company.lead_id).maybeSingle();
    leadId = data?.id ?? null;
  }
  if (!leadId && domain) leadId = await leadIdByDomain(domain);
  if (!leadId) {
    const { data: lead, error } = await db()
      .from("leads")
      .insert({
        company_name: company.name.trim() || domain || "Firma z analýzy trhu",
        website: httpUrl(company.website),
        domain,
        country: row.country,
        city: company.city.trim() || null,
        industry: company.industry.trim() || null,
        signals: company.signal.trim() ? [{ type: "market_report", detail: company.signal.trim(), url: httpUrl(company.url) ?? "" }] : [],
        status: "new",
        source: "ai_prospecting",
      })
      .select("id")
      .single();
    // The domain is unique: a lead with it was added after our lookup.
    if (error?.code === "23505" && domain) leadId = await leadIdByDomain(domain);
    else if (error || !lead) throw new Error(error?.message ?? "Lead sa nepodarilo uložiť.");
    else {
      leadId = lead.id;
      check(await db().from("lead_events").insert({ lead_id: lead.id, type: "created", body: marketLog.addedEvent(marketTitle(row), fmtDay(row.created_at)) }));
    }
  }
  if (!leadId) throw new Error("Lead sa nepodarilo uložiť.");

  const companies = row.report.companies.map((c, i) => (i === index ? { ...c, lead_id: leadId } : c));
  check(await db().from("market_reports").update({ report: { ...row.report, companies } }).eq("id", id));
  revalidatePath("/admin", "layout");
}

/** An inactive campaign from the analysis' suggested campaign, to check and start by hand. */
export async function createCampaignFromReport(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const { data: row } = await db().from("market_reports").select("*").eq("id", id).maybeSingle<MarketReportRow>();
  if (!row?.report) redirect(`/admin/market/${id}`);

  const suggested = row.report.suggested_campaign;
  const clean = (items: string[] | undefined, fallback: string[]) => {
    const kept = (items ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 10);
    return kept.length ? kept : fallback;
  };
  const title = marketTitle(row);
  const name = suggested?.name?.trim() || `Kampaň z analýzy ${title}`;
  const regions = row.report.regions.map((r) => r.name.trim()).filter(Boolean).slice(0, 5).join(", ");
  check(
    await db().from("campaigns").insert({
      name,
      countries: clean(suggested?.countries, [row.country]),
      industries: clean(suggested?.industries, row.industries),
      roles: clean(suggested?.roles, row.roles),
      notes: `Z analýzy trhu ${title} (${fmtDay(row.created_at)}).${regions ? ` Zameraj sa najmä na regióny: ${regions}.` : ""}`,
      outreach_language: "auto",
      leads_per_run: 10,
      active: false,
    }),
  );
  revalidatePath("/admin/campaigns");
  redirect(`/admin/campaigns?created=${encodeURIComponent(name)}`);
}

/** Back to Pošta with what the sync did; a failure is shown from the stored state on the page. */
function afterMailSync(result: SyncResult): never {
  revalidatePath("/admin", "layout");
  if (result.status === "ok") redirect(`/admin/mail?synced=${result.saved}`);
  redirect(result.status === "busy" ? "/admin/mail?busy=1" : "/admin/mail");
}

/** "Synchronizovať teraz": reads new mail now; in the preview without IMAP settings, finds a sample reply. */
export async function syncMailNow() {
  await requireAdmin();
  afterMailSync(simulateMail() ? await simulateMailSync() : await syncMail());
}

/**
 * "Prehľadať znova 90 dní": forgets where each folder was read up to and reads the last 90 days again, for leads
 * added after their e-mails arrived. E-mails already recorded are skipped, so nothing is saved twice.
 */
export async function rescanMail() {
  await requireAdmin();
  afterMailSync(simulateMail() ? await simulateMailSync() : await syncMail({ reset: true }));
}

export type MailFormState = { ok: boolean; message: string } | null;

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** The mailbox from the form; an empty password means "keep the stored one". Returns a Slovak error instead. */
async function mailFromForm(form: FormData): Promise<MailConfig | string> {
  const host = String(form.get("host") ?? "").trim().toLowerCase();
  const port = Number(String(form.get("port") ?? "").trim() || DEFAULT_PORT);
  const user = String(form.get("user") ?? "").trim();
  const typed = String(form.get("password") ?? "");
  const sentFolder = String(form.get("sent_folder") ?? "").trim().slice(0, 200) || null;
  const smtpHost = String(form.get("smtp_host") ?? "").trim().toLowerCase() || defaultSmtpHost(host);
  const smtpPort = Number(String(form.get("smtp_port") ?? "").trim() || DEFAULT_SMTP_PORT);
  if (!HOST.test(host) || host.length > 253) return "Zadajte adresu servera pošty, napr. imap.m1.websupport.sk.";
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "Port musí byť číslo od 1 do 65535 (pre IMAP so šifrovaním 993).";
  if (!HOST.test(smtpHost) || smtpHost.length > 253) return "Zadajte server odchádzajúcej pošty, napr. smtp.m1.websupport.sk.";
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) return "Port SMTP musí byť číslo od 1 do 65535 (so šifrovaním 465).";
  if (!user || user.length > 320) return "Zadajte používateľa, zvyčajne celú e-mailovú adresu.";
  if (typed.length > 1000) return "Heslo je príliš dlhé.";
  const password = typed || (await storedPassword());
  if (!password) return "Zadajte heslo k schránke.";
  return { provider: "password", host, port, user, password, sentFolder, smtpHost, smtpPort };
}

/** One sentence on the SMTP login, which only the e-mail campaigns need. */
async function smtpNote(config: MailConfig): Promise<string> {
  const smtp = await testSmtp(config);
  return smtp.ok
    ? ` Odosielanie (SMTP ${config.smtpHost}:${config.smtpPort}) funguje.`
    : ` Odosielanie (SMTP) zatiaľ nefunguje, e-mailové kampane nepôjdu odoslať: ${smtp.error}`;
}

/** "Otestovať spojenie": tries the settings in the form without saving them. */
export async function testMailAccount(_: MailFormState, form: FormData): Promise<MailFormState> {
  await requireAdmin();
  const config = await mailFromForm(form);
  if (typeof config === "string") return { ok: false, message: config };
  const result = await testMailbox(config);
  if (!result.ok) return { ok: false, message: result.error };
  return { ok: true, message: `Spojenie funguje. Prihlásenie prešlo, počet správ v Doručenej pošte: ${result.inbox}, odoslaná pošta je v priečinku „${result.sent}“.${await smtpNote(config)} Nastavenie zatiaľ nie je uložené.` };
}

/** "Uložiť": tests the settings and saves them (password encrypted) only when the mailbox accepts them. */
export async function saveMailAccountForm(_: MailFormState, form: FormData): Promise<MailFormState> {
  await requireAdmin();
  const config = await mailFromForm(form);
  if (typeof config === "string") return { ok: false, message: config };
  const result = await testMailbox(config);
  if (!result.ok) return { ok: false, message: `Neuložené: ${result.error}` };
  const changed = await saveMailAccount(config);
  const state = await readMailState();
  if (!isRunning(state)) await writeMailState({ ...state, last_error: null, folders: changed ? {} : state.folders });
  void syncMail();
  revalidatePath("/admin", "layout");
  return { ok: true, message: `Uložené a pripojené. Odoslaná pošta sa číta z priečinka „${result.sent}“; synchronizácia sa práve spustila.${await smtpNote(config)}` };
}

/** "Odstrániť zo správy": forgets the account stored in the admin; the IMAP_* env vars apply again if they are set. */
export async function removeMailAccount() {
  await requireAdmin();
  await deleteMailAccount();
  revalidatePath("/admin", "layout");
  redirect("/admin/mail?removed=1");
}

/** The mailbox form's two buttons: "test" tries the settings, "save" tests and stores them. */
export async function mailAccountAction(prev: MailFormState, form: FormData): Promise<MailFormState> {
  return form.get("intent") === "save" ? saveMailAccountForm(prev, form) : testMailAccount(prev, form);
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Microsoft 365 → "Uložiť a prihlásiť sa cez Microsoft": stores the app registration (secret encrypted) and sends
 * the browser to Microsoft's sign-in; Microsoft returns to /admin/mail/microsoft (route.ts there).
 */
export async function connectMicrosoft(_: MailFormState, form: FormData): Promise<MailFormState> {
  await requireAdmin();
  const tenant = String(form.get("tenant") ?? "").trim().toLowerCase();
  const clientId = String(form.get("client_id") ?? "").trim().toLowerCase();
  const secret = String(form.get("client_secret") ?? "").trim();
  const user = String(form.get("user") ?? "").trim().toLowerCase();
  const sentFolder = String(form.get("sent_folder") ?? "").trim().slice(0, 200) || null;
  if (!GUID.test(tenant) && !HOST.test(tenant)) return { ok: false, message: "Zadajte ID adresára (nájomníka) z Microsoft Entra, alebo doménu firmy (ktechnology.sk)." };
  if (!GUID.test(clientId)) return { ok: false, message: "ID aplikácie (klienta) má tvar xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx; skopírujte ho zo stránky Prehľad aplikácie v Microsoft Entra." };
  if (secret && (GUID.test(secret) || secret.length < 20 || secret.length > 200))
    return { ok: false, message: "Vložte Hodnotu tajného kľúča (Value), nie jeho ID. Hodnota sa v Microsoft Entra ukazuje len hneď po vytvorení." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user) || user.length > 320) return { ok: false, message: "Zadajte e-mailovú adresu schránky, napr. office@ktechnology.sk." };
  const before = await readMicrosoft();
  if (!secret && !before?.clientSecret) return { ok: false, message: "Vložte tajný kľúč aplikácie (client secret, jeho Hodnotu)." };
  await saveMicrosoftApp({ tenant, clientId, clientSecret: secret || null, user, sentFolder });
  const account = await readMicrosoft();
  if (!account) return { ok: false, message: "Nastavenie sa nepodarilo uložiť. Podrobnosti sú v logu servera." };
  const state = newState();
  (await cookies()).set(MS_STATE_COOKIE, state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: MS_CALLBACK_PATH, maxAge: 900 });
  redirect(authorizeUrl(account, await microsoftRedirectUri(), state));
}

/** Microsoft 365 → "Odpojiť": forgets the app and the sign-in; the password settings (if any) apply again. */
export async function disconnectMicrosoft() {
  await requireAdmin();
  await deleteMicrosoft();
  const state = await readMailState();
  if (!isRunning(state)) await writeMailState({ ...state, last_error: null, folders: {} });
  revalidatePath("/admin", "layout");
  redirect("/admin/mail?ms=removed");
}
