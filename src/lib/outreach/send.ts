import { randomUUID } from "node:crypto";
import { db } from "../supabase/admin";
import { simulateMail } from "../demo/mode";
import { mailConfig, ownAddress, type MailConfig } from "../mail/config";
import { isRecipientRejected, logText, smtpErrorText } from "../mail/errors";
import { capBody, snippetOf } from "../mail/parse";
import { recordEmails } from "../mail/record";
import { sendMail } from "../mail/smtp";
import { readMailState } from "../mail/state";
import { syncMail } from "../mail/sync";
import { optedOut, type OutreachCampaign, type OutreachMessage } from "./campaigns";
import { fullHtml, fullText, unsubscribeUrl } from "./footer";
import { readLogo, shownSize, type OutreachLogo } from "./logo";
import { missingForSending, readOutreachSettings, type OutreachSettings } from "./settings";

/*
 * The sender: every few minutes (instrumentation.ts, the mail cron, and the admin pages) it sends the approved
 * e-mails that are due, a few at a time with pauses between them, only Monday to Friday in the sending hours and
 * within the daily limit. Before each e-mail it checks that the company has not replied, opted out or bounced and
 * that the lead has not moved on; otherwise the lead's remaining e-mails stop. Each sent e-mail is recorded in
 * lead_emails like a synced one, so Pošta and the lead's history show it at once.
 */

const KEY = "outreach_send";
/** At most this many e-mails per run, with a random pause of 20-45 s between them. */
const PER_RUN = 3;
/** A run or an e-mail "sending" for longer than this was cut off. */
const LOCK_MS = 10 * 60 * 1000;
/** Mail older than this is synced before follow-ups go out, so a fresh reply stops them. */
const SYNC_FRESH_MS = 15 * 60 * 1000;
const DAY_MS = 864e5;
const TIME_ZONE = "Europe/Bratislava";

/** Lead statuses that stop a campaign for the lead: the company answered, or the lead was closed. */
const STOP_STATUSES: Record<string, string> = {
  replied: "firma odpovedala",
  meeting: "lead má stretnutie",
  won: "lead je získaný",
  lost: "lead je stratený",
  disqualified: "lead je vyradený",
};

export type SendState = { running_since: string | null; last_run_at: string | null; last_sent_at: string | null; last_error: string | null };
export type TickResult = { status: "off" | "closed" | "busy" | "limit" | "idle" | "ok" | "error"; sent: number; error?: string };

const EMPTY: SendState = { running_since: null, last_run_at: null, last_sent_at: null, last_error: null };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readSendState(): Promise<SendState> {
  const { data } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
  return { ...EMPTY, ...(data?.value && typeof data.value === "object" ? (data.value as Partial<SendState>) : {}) };
}

async function writeSendState(state: SendState) {
  await db().from("settings").upsert({ key: KEY, value: state, updated_at: new Date().toISOString() });
}

/** Weekday and hour in Slovakia. */
function localTime(date = new Date()): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(date);
  const day = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  return { weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(day), hour };
}

export function inSendingHours(s: OutreachSettings, date = new Date()): boolean {
  const { weekday, hour } = localTime(date);
  return weekday >= 1 && weekday <= 5 && hour >= s.start_hour && hour < s.end_hour;
}

/** `days` working days after `from`, at the same time of day. */
export function addWorkdays(days: number, from = new Date()): Date {
  const date = new Date(from);
  let left = days;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const wd = date.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return date;
}

/** E-mails sent by the campaigns in the last 24 hours. */
export async function sentLastDay(): Promise<number> {
  const { count, error } = await db()
    .from("outreach_messages")
    .select("id", { count: "exact", head: true })
    .eq("status", "sent")
    .gte("sent_at", new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw new Error(error.message);
  return count ?? 0;
}

const g = globalThis as unknown as { __ktOutreach?: Promise<TickResult> };

/** One sending run; never throws. Only one runs per process, and the stored lock keeps a second process out. */
export function sendDue(): Promise<TickResult> {
  if (g.__ktOutreach) return Promise.resolve({ status: "busy", sent: 0 });
  const run = runTick()
    .catch((err): TickResult => {
      console.error("Outreach sending failed:", logText(err));
      return { status: "error", sent: 0, error: smtpErrorText(err) };
    })
    .finally(() => {
      g.__ktOutreach = undefined;
    });
  g.__ktOutreach = run;
  return run;
}

/** Marks e-mails left "sending" by a cut-off run as failed: they may have gone out, so they are never resent. */
async function closeStaleSending() {
  await db()
    .from("outreach_messages")
    .update({ status: "failed", note: "Odosielanie sa prerušilo (reštart servera). Skontrolujte v Odoslanej pošte, či e-mail odišiel." })
    .eq("status", "sending")
    .lt("updated_at", new Date(Date.now() - LOCK_MS).toISOString());
}

/** Stops the lead's e-mails in this campaign that have not gone out yet. */
async function stopLead(campaignId: string, leadId: string, reason: string) {
  await db()
    .from("outreach_messages")
    .update({ status: "stopped", note: reason })
    .eq("campaign_id", campaignId)
    .eq("lead_id", leadId)
    .in("status", ["queued", "draft"]);
}

/** Why this e-mail must not go out, or null. */
async function stopReason(msg: OutreachMessage, campaign: OutreachCampaign): Promise<string | null> {
  if (!msg.to_email) return "chýba adresa";
  if ((await optedOut([msg.to_email])).size) return "adresa sa odhlásila";
  const { data: lead } = await db().from("leads").select("status").eq("id", msg.lead_id).maybeSingle();
  if (!lead) return "lead bol zmazaný";
  if (STOP_STATUSES[lead.status]) return STOP_STATUSES[lead.status];
  const since = campaign.approved_at ?? campaign.created_at;
  const { data: mail, error } = await db().from("lead_emails").select("direction, kind").eq("lead_id", msg.lead_id).gte("sent_at", since);
  if (error) throw new Error(error.message);
  if ((mail ?? []).some((m) => m.kind === "bounce")) return "e-mail sa nepodarilo doručiť";
  if ((mail ?? []).some((m) => m.direction === "in" && m.kind === "normal")) return "firma odpovedala";
  return null;
}

/** The Message-IDs of the lead's earlier e-mails in this campaign, oldest first, for threading. */
async function threadIds(msg: OutreachMessage): Promise<string[]> {
  if (msg.step === 0) return [];
  const { data } = await db()
    .from("outreach_messages")
    .select("message_id, step")
    .eq("campaign_id", msg.campaign_id)
    .eq("lead_id", msg.lead_id)
    .eq("status", "sent")
    .lt("step", msg.step)
    .order("step");
  return (data ?? []).map((r) => r.message_id as string).filter(Boolean);
}

const LOGO_CID = "logo@ktechnology";

/** The HTML version of an e-mail and its inline logo (none when no logo is uploaded). */
async function htmlParts(body: string, settings: OutreachSettings, lang: string | null, unsubscribe: string | null) {
  let logo: OutreachLogo | null = null;
  try {
    logo = await readLogo();
  } catch (err) {
    // Without the logo the e-mail still goes out, just without it.
    console.error("Outreach logo read failed:", err);
  }
  const ext = logo?.mime === "image/jpeg" ? "jpg" : (logo?.mime.split("/")[1] ?? "png");
  return {
    html: fullHtml(body, settings, lang, unsubscribe, logo ? { src: `cid:${LOGO_CID}`, ...shownSize(logo) } : null),
    inline: logo ? [{ cid: LOGO_CID, filename: `logo.${ext}`, contentType: logo.mime, content: Buffer.from(logo.data, "base64") }] : undefined,
  };
}

async function sendOne(msg: OutreachMessage, campaign: OutreachCampaign, settings: OutreachSettings, config: MailConfig | null) {
  const from = config ? ownAddress(config) : "office@ktechnology.sk";
  const unsubscribe = unsubscribeUrl(msg.to_email!, msg.language);
  const text = fullText(msg.body, settings, msg.language, unsubscribe);
  const html = config ? await htmlParts(msg.body, settings, msg.language, unsubscribe) : null;
  const messageId = `<${randomUUID()}@${from.split("@")[1] ?? "ktechnology.sk"}>`;
  const references = await threadIds(msg);
  const headers: Record<string, string> = {
    "List-Unsubscribe": [unsubscribe ? `<${unsubscribe}>` : "", `<mailto:${from}?subject=unsubscribe>`].filter(Boolean).join(", "),
    ...(unsubscribe ? { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}),
  };
  let folder: string | null = "Sent";
  if (config) {
    ({ folder } = await sendMail(config, {
      fromName: settings.sender_name,
      to: msg.to_email!,
      toName: msg.to_name,
      subject: msg.subject,
      text,
      ...html,
      messageId,
      inReplyTo: references.at(-1) ?? null,
      references,
      headers,
    }));
  }
  const sentAt = new Date();
  await db().from("outreach_messages").update({ status: "sent", sent_at: sentAt.toISOString(), message_id: messageId, note: null }).eq("id", msg.id);
  // The next follow-up of this lead becomes due.
  await db()
    .from("outreach_messages")
    .update({ scheduled_at: addWorkdays(campaign.follow_up_days, sentAt).toISOString() })
    .eq("campaign_id", msg.campaign_id)
    .eq("lead_id", msg.lead_id)
    .eq("step", msg.step + 1)
    .eq("status", "queued");
  try {
    await recordEmails([
      {
        lead_id: msg.lead_id,
        message_id: messageId,
        folder: folder ?? "Sent",
        direction: "out",
        kind: "normal",
        from_email: from,
        from_name: settings.sender_name || null,
        to_emails: [msg.to_email!],
        cc_emails: [],
        subject: msg.subject,
        snippet: snippetOf(msg.body),
        body: capBody(text),
        sent_at: sentAt.toISOString(),
        in_reply_to: references.at(-1) ?? null,
      },
    ]);
    await db().from("lead_events").insert({
      lead_id: msg.lead_id,
      type: "outreach",
      body: `E-mailová kampaň „${campaign.name}“: ${msg.step === 0 ? "odoslaný prvý e-mail" : `odoslané ${msg.step}. pripomenutie`} na ${msg.to_email}.`,
    });
  } catch (err) {
    // The e-mail went out; Pošta finds its copy in the sent folder on the next sync.
    console.error("Outreach: sent e-mail not recorded", msg.id, logText(err));
  }
}

async function finishCampaigns() {
  const { data } = await db().from("outreach_campaigns").select("id").eq("status", "sending");
  for (const c of data ?? []) {
    const { count } = await db()
      .from("outreach_messages")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", c.id)
      .in("status", ["queued", "sending"]);
    if (!count) await db().from("outreach_campaigns").update({ status: "done", finished_at: new Date().toISOString() }).eq("id", c.id);
  }
}

async function runTick(): Promise<TickResult> {
  const settings = await readOutreachSettings();
  if (!settings.enabled) return { status: "off", sent: 0 };
  const simulate = simulateMail();
  const config = simulate ? null : await mailConfig();
  if (missingForSending(settings, { smtp: simulate || Boolean(config) }).length) return { status: "off", sent: 0 };

  const { data: campaigns } = await db().from("outreach_campaigns").select("*").eq("status", "sending");
  const byId = new Map(((campaigns ?? []) as OutreachCampaign[]).map((c) => [c.id, c]));
  if (!byId.size) return { status: "idle", sent: 0 };
  await closeStaleSending();
  if (!inSendingHours(settings)) return { status: "closed", sent: 0 };

  const state = await readSendState();
  if (state.running_since && Date.now() - Date.parse(state.running_since) < LOCK_MS) return { status: "busy", sent: 0 };
  const startedAt = new Date().toISOString();
  await writeSendState({ ...state, running_since: startedAt });
  const next: SendState = { ...state, running_since: null, last_run_at: startedAt };

  let sent = 0;
  try {
    const room = settings.daily_limit - (await sentLastDay());
    if (room <= 0) return { status: "limit", sent: 0 };

    const { data: due, error } = await db()
      .from("outreach_messages")
      .select("*")
      .in("campaign_id", [...byId.keys()])
      .eq("status", "queued")
      .lte("scheduled_at", new Date().toISOString())
      .order("step", { ascending: false })
      .order("scheduled_at")
      .limit(30);
    if (error) throw new Error(error.message);
    const list = (due ?? []) as OutreachMessage[];
    if (!list.length) return { status: "idle", sent: 0 };

    // A reply that came in since the last sync must stop the follow-ups.
    if (config && list.some((m) => m.step > 0)) {
      const mail = await readMailState();
      if (!mail.last_ok_at || Date.now() - Date.parse(mail.last_ok_at) > SYNC_FRESH_MS) await syncMail();
    }

    for (const msg of list) {
      if (sent >= Math.min(PER_RUN, room)) break;
      const campaign = byId.get(msg.campaign_id)!;
      const reason = await stopReason(msg, campaign);
      if (reason) {
        await stopLead(msg.campaign_id, msg.lead_id, `Neodoslané: ${reason}.`);
        continue;
      }
      // Claim the e-mail, so a second run never sends it too.
      const { data: claimed } = await db()
        .from("outreach_messages")
        .update({ status: "sending" })
        .eq("id", msg.id)
        .eq("status", "queued")
        .select("id");
      if (!claimed?.length) continue;
      if (sent > 0) await wait(20_000 + Math.random() * 25_000);
      try {
        await sendOne(msg, campaign, settings, config);
        sent++;
        next.last_sent_at = new Date().toISOString();
        next.last_error = null;
      } catch (err) {
        console.error("Outreach: e-mail not sent", msg.id, logText(err));
        if (isRecipientRejected(err)) {
          await db().from("outreach_messages").update({ status: "failed", note: smtpErrorText(err, config?.provider) }).eq("id", msg.id);
          await stopLead(msg.campaign_id, msg.lead_id, "Neodoslané: adresa príjemcu bola odmietnutá.");
          continue;
        }
        // The server or the login failed: the e-mail waits for the next run.
        await db().from("outreach_messages").update({ status: "queued" }).eq("id", msg.id);
        next.last_error = smtpErrorText(err, config?.provider);
        return { status: "error", sent, error: next.last_error };
      }
    }
    return { status: sent ? "ok" : "idle", sent };
  } finally {
    await finishCampaigns().catch(() => {});
    await writeSendState(next);
  }
}

/** "Poslať test mne": the first e-mail of a lead, with signature and footer, to the company mailbox itself. */
export async function sendTest(messageId: string): Promise<string> {
  const { data: msg } = await db().from("outreach_messages").select("*").eq("id", messageId).maybeSingle<OutreachMessage>();
  if (!msg) return "E-mail sa nenašiel.";
  const settings = await readOutreachSettings();
  if (simulateMail()) return "Ukážkový režim: schránka nie je pripojená, test sa neodoslal.";
  const config = await mailConfig();
  if (!config) return "Schránka nie je nastavená (Pošta → Nastavenie schránky).";
  const to = ownAddress(config);
  try {
    await sendMail(config, {
      fromName: settings.sender_name || "KTechnology",
      to,
      subject: `[TEST] ${msg.subject}`,
      text: fullText(msg.body, settings, msg.language, unsubscribeUrl(msg.to_email ?? to, msg.language)),
      ...(await htmlParts(msg.body, settings, msg.language, unsubscribeUrl(msg.to_email ?? to, msg.language))),
      messageId: `<test-${randomUUID()}@${to.split("@")[1]}>`,
      copyToSent: false,
    });
    return `Test odoslaný na ${to}. Odkaz na odhlásenie v teste patrí adrese ${msg.to_email ?? to}, neklikajte naň.`;
  } catch (err) {
    console.error("Outreach test failed:", logText(err));
    return `Test sa neodoslal: ${smtpErrorText(err, config.provider)}`;
  }
}
