"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { aiErrorText } from "@/lib/ai/errors";
import { simulateAi, simulateMail } from "@/lib/demo/mode";
import { mailConfigured } from "@/lib/mail/config";
import { normAddress } from "@/lib/mail/parse";
import { continueWriting, createOutreachCampaign, MAX_LEADS, PICKABLE_STATUSES, rewriteLead, startWriting, writeCampaign } from "@/lib/outreach/campaigns";
import { parseLogo, writeLogo } from "@/lib/outreach/logo";
import { optOut } from "@/lib/outreach/optout";
import { sendDue, sendTest } from "@/lib/outreach/send";
import { missingForSending, normalizeSettings, readOutreachSettings, writeOutreachSettings } from "@/lib/outreach/settings";

const list = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

const int = (v: FormDataEntryValue | null, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? Math.min(max, Math.max(min, n)) : fallback;
};

function check<R extends { error: { message: string } | null }>(result: R): R {
  if (result.error) throw new Error(result.error.message);
  return result;
}

const page = (id: string, notice?: string) => `/admin/outreach/${id}${notice ? `?notice=${encodeURIComponent(notice)}` : ""}`;

/** "Vytvoriť kampaň": picks the leads and lets Claude write in the background. */
export async function createOutreach(form: FormData) {
  await requireAdmin();
  const statuses = form.getAll("statuses").map(String).filter((s) => PICKABLE_STATUSES.includes(s));
  const result = await createOutreachCampaign({
    name: String(form.get("name") ?? "").trim().slice(0, 150) || "E-mailová kampaň",
    market_report_id: String(form.get("market_report_id") ?? "") || null,
    countries: list(form.get("countries")).slice(0, 20),
    tiers: form.getAll("tiers").map(String).filter((t) => ["A", "B", "C"].includes(t)),
    statuses: statuses.length ? statuses : ["new", "qualified"],
    max: int(form.get("max"), 1, MAX_LEADS, 20),
    sme: form.get("sme") === "on",
    personal: form.get("personal") === "on",
    instructions: String(form.get("instructions") ?? "").trim().slice(0, 2000),
    follow_ups: int(form.get("follow_ups"), 0, 3, 2),
    follow_up_days: int(form.get("follow_up_days"), 2, 21, 4),
  });
  if ("error" in result) redirect(`/admin/outreach?error=${encodeURIComponent(result.error)}#nova`);
  // The preview writes the sample drafts at once; the real writing runs in the background.
  if (simulateAi()) await writeCampaign(result.id);
  else startWriting(result.id);
  revalidatePath("/admin/outreach");
  redirect(page(result.id));
}

export async function saveOutreachSettings(form: FormData) {
  await requireAdmin();
  // The logo first: a bad file stops the save, so nothing the person typed is half-applied.
  const file = form.get("logo_file");
  if (file instanceof File && file.size > 0) {
    const logo = parseLogo(Buffer.from(await file.arrayBuffer()));
    if (typeof logo === "string") redirect(`/admin/outreach?error=${encodeURIComponent(logo)}#nastavenie`);
    await writeLogo(logo);
  } else if (form.get("logo_remove") === "on") {
    await writeLogo(null);
  }
  await writeOutreachSettings(
    normalizeSettings({
      enabled: form.get("enabled") === "on",
      sender_name: String(form.get("sender_name") ?? ""),
      sender_title: String(form.get("sender_title") ?? ""),
      phone: String(form.get("phone") ?? ""),
      signature_extra: String(form.get("signature_extra") ?? ""),
      company_name: String(form.get("company_name") ?? ""),
      address: String(form.get("address") ?? ""),
      reg_no: String(form.get("reg_no") ?? ""),
      website: String(form.get("website") ?? ""),
      daily_limit: Number(form.get("daily_limit")),
      start_hour: Number(form.get("start_hour")),
      end_hour: Number(form.get("end_hour")),
    }),
  );
  revalidatePath("/admin/outreach", "layout");
  redirect("/admin/outreach?saved=1#nastavenie");
}

/** "Schváliť a spustiť": the reviewed drafts become queued; the first e-mails are due now, follow-ups after them. */
export async function approveOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const settings = await readOutreachSettings();
  const missing = missingForSending(settings, { smtp: simulateMail() || (await mailConfigured()) });
  if (missing.length) redirect(page(id, `Kampaň sa nedá spustiť: ${missing.join(" ")}`));
  const { data: campaign } = await db().from("outreach_campaigns").select("status").eq("id", id).maybeSingle();
  if (!campaign || campaign.status !== "review") redirect(page(id));
  const now = new Date().toISOString();
  check(await db().from("outreach_messages").update({ status: "queued", scheduled_at: now }).eq("campaign_id", id).eq("status", "draft").eq("step", 0));
  check(await db().from("outreach_messages").update({ status: "queued", scheduled_at: null }).eq("campaign_id", id).eq("status", "draft"));
  check(await db().from("outreach_campaigns").update({ status: "sending", approved_at: now }).eq("id", id));
  void sendDue();
  revalidatePath("/admin/outreach", "layout");
  redirect(
    page(
      id,
      settings.enabled
        ? "Kampaň je schválená. E-maily odchádzajú postupne v pracovných hodinách a v rámci denného limitu."
        : "Kampaň je schválená, ale odosielanie je vypnuté v Nastavení odosielania. E-maily počkajú, kým ho zapnete.",
    ),
  );
}

export async function pauseOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  check(await db().from("outreach_campaigns").update({ status: "paused" }).eq("id", id).eq("status", "sending"));
  revalidatePath("/admin/outreach", "layout");
  redirect(page(id, "Kampaň je pozastavená. Kým ju nespustíte znova, neodíde z nej žiadny e-mail."));
}

export async function resumeOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  check(await db().from("outreach_campaigns").update({ status: "sending" }).eq("id", id).eq("status", "paused"));
  void sendDue();
  revalidatePath("/admin/outreach", "layout");
  redirect(page(id));
}

/** Deletes the campaign and its unsent drafts; e-mails already sent stay in Pošta and the leads' history. */
export async function deleteOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  check(await db().from("outreach_campaigns").delete().eq("id", id));
  revalidatePath("/admin/outreach", "layout");
  redirect("/admin/outreach?deleted=1");
}

/** Saves one lead's edited address and e-mails; only e-mails that have not gone out change. */
export async function saveLeadDrafts(form: FormData) {
  await requireAdmin();
  const id = String(form.get("campaign_id"));
  const leadId = String(form.get("lead_id"));
  const to = normAddress(String(form.get("to_email") ?? ""));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) redirect(page(id, "Zadajte platnú e-mailovú adresu."));
  const { data: rows } = await db()
    .from("outreach_messages")
    .select("id, step, status")
    .eq("campaign_id", id)
    .eq("lead_id", leadId)
    .in("status", ["draft", "queued"]);
  for (const row of rows ?? []) {
    const subject = form.get(`subject_${row.id}`);
    const body = form.get(`body_${row.id}`);
    const patch: Record<string, string | null> = { to_email: to, to_name: String(form.get("to_name") ?? "").trim().slice(0, 150) || null };
    if (subject !== null) patch.subject = String(subject).trim().slice(0, 300);
    if (body !== null) patch.body = String(body).replace(/\r\n?/g, "\n").trim().slice(0, 10_000);
    check(await db().from("outreach_messages").update(patch).eq("id", row.id).in("status", ["draft", "queued"]));
  }
  revalidatePath(`/admin/outreach/${id}`);
  redirect(`${page(id, "Uložené.")}#lead-${leadId}`);
}

/** "Vynechať" / "Vrátiť do kampane" for one lead before it is written to. */
export async function toggleLead(form: FormData) {
  await requireAdmin();
  const id = String(form.get("campaign_id"));
  const leadId = String(form.get("lead_id"));
  const skip = form.get("skip") === "1";
  const { data: campaign } = await db().from("outreach_campaigns").select("status").eq("id", id).maybeSingle();
  const restored = campaign?.status === "review" ? "draft" : "queued";
  if (skip) {
    check(
      await db()
        .from("outreach_messages")
        .update({ status: "skipped", note: "Vynechané ručne." })
        .eq("campaign_id", id)
        .eq("lead_id", leadId)
        .in("status", ["draft", "queued"]),
    );
  } else {
    const { data: sent } = await db().from("outreach_messages").select("id").eq("campaign_id", id).eq("lead_id", leadId).eq("status", "sent").limit(1);
    // Only a lead not yet written to comes back; its first e-mail is due right away once the campaign runs.
    if (!sent?.length) {
      check(await db().from("outreach_messages").update({ status: restored, note: null, scheduled_at: restored === "queued" ? new Date().toISOString() : null }).eq("campaign_id", id).eq("lead_id", leadId).eq("status", "skipped").eq("step", 0));
      check(await db().from("outreach_messages").update({ status: restored, note: null, scheduled_at: null }).eq("campaign_id", id).eq("lead_id", leadId).eq("status", "skipped"));
    }
  }
  revalidatePath(`/admin/outreach/${id}`);
  redirect(`${page(id)}#lead-${leadId}`);
}

/** "Dopísať zvyšné firmy": writes the chosen leads that have no e-mails yet (e.g. after a restart cut the writing off). */
export async function continueOutreach(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const count = await continueWriting(id);
  revalidatePath("/admin/outreach", "layout");
  redirect(page(id, count ? undefined : "Všetky vybraté firmy už majú návrhy."));
}

/** "Napísať znova s Claude" for one lead. */
export async function rewriteOutreachLead(form: FormData) {
  await requireAdmin();
  const id = String(form.get("campaign_id"));
  const leadId = String(form.get("lead_id"));
  let notice = "E-maily pre túto firmu sú napísané znova.";
  try {
    await rewriteLead(id, leadId, String(form.get("instructions") ?? "").trim().slice(0, 1000));
  } catch (err) {
    unstable_rethrow(err);
    console.error("Outreach rewrite failed:", err);
    notice = `Claude e-maily neprepísal: ${aiErrorText(err)}`;
  }
  revalidatePath(`/admin/outreach/${id}`);
  redirect(`${page(id, notice)}#lead-${leadId}`);
}

export async function sendOutreachTest(form: FormData) {
  await requireAdmin();
  const id = String(form.get("campaign_id"));
  const notice = await sendTest(String(form.get("message_id")));
  redirect(page(id, notice));
}

/** "Odoslať teraz": one sending run now (still within the hours and the daily limit). */
export async function sendOutreachNow(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id"));
  const result = await sendDue();
  const text: Record<string, string> = {
    ok: `Odoslané: ${result.sent}. Ďalšie odídu postupne samy.`,
    idle: "Teraz nie je čo odoslať: prvé e-maily sú vonku a pripomenutia čakajú na svoj termín.",
    closed: "Mimo pracovných hodín sa neposiela. E-maily odídu v najbližších pracovných hodinách.",
    limit: "Denný limit je vyčerpaný. Ďalšie e-maily odídu, keď sa uvoľní.",
    busy: "Odosielanie práve beží.",
    off: "Odosielanie je vypnuté alebo nie je nastavené (pozrite Nastavenie odosielania).",
    error: `Odoslanie zlyhalo: ${result.error ?? ""}`,
  };
  revalidatePath("/admin/outreach", "layout");
  redirect(page(id, text[result.status]));
}

/** Adds an address to the opt-outs by hand (e.g. someone asked by phone or in a reply). */
export async function addOptOut(form: FormData) {
  await requireAdmin();
  const email = normAddress(String(form.get("email") ?? ""));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect("/admin/outreach?error=" + encodeURIComponent("Zadajte platnú e-mailovú adresu.") + "#odhlasene");
  await optOut(email, "manual");
  revalidatePath("/admin/outreach", "layout");
  redirect("/admin/outreach?optout=1#odhlasene");
}
