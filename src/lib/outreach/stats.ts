import { db } from "../supabase/admin";
import type { OutreachCampaign } from "./campaigns";

export type CampaignStats = {
  leads: number;
  /** Leads that got at least the first e-mail. */
  reached: number;
  sent: number;
  waiting: number;
  stopped: number;
  failed: number;
  replied: number;
  bounced: number;
};

const CHUNK = 100;

/** Per campaign: how far it got, and how many of the companies it wrote to replied (Pošta's recorded mail). */
export async function campaignStats(campaigns: Pick<OutreachCampaign, "id" | "approved_at">[]): Promise<Map<string, CampaignStats>> {
  const out = new Map<string, CampaignStats>();
  if (!campaigns.length) return out;
  const { data: rows, error } = await db()
    .from("outreach_messages")
    .select("campaign_id, lead_id, step, status, sent_at")
    .in("campaign_id", campaigns.map((c) => c.id));
  if (error) throw new Error(error.message);
  const messages = (rows ?? []) as { campaign_id: string; lead_id: string; step: number; status: string; sent_at: string | null }[];

  const reachedLeads = [...new Set(messages.filter((m) => m.status === "sent").map((m) => m.lead_id))];
  const mail: { lead_id: string; direction: string; kind: string; sent_at: string }[] = [];
  for (let i = 0; i < reachedLeads.length; i += CHUNK) {
    const { data, error: mailError } = await db()
      .from("lead_emails")
      .select("lead_id, direction, kind, sent_at")
      .in("lead_id", reachedLeads.slice(i, i + CHUNK))
      .in("kind", ["normal", "bounce"]);
    if (mailError) throw new Error(mailError.message);
    mail.push(...(data ?? []));
  }

  for (const c of campaigns) {
    const own = messages.filter((m) => m.campaign_id === c.id);
    const firstSent = new Map<string, number>();
    for (const m of own) {
      if (m.status !== "sent" || !m.sent_at) continue;
      const t = Date.parse(m.sent_at);
      firstSent.set(m.lead_id, Math.min(firstSent.get(m.lead_id) ?? t, t));
    }
    const after = (kind: (e: (typeof mail)[number]) => boolean) =>
      [...firstSent].filter(([lead, t]) => mail.some((e) => e.lead_id === lead && kind(e) && Date.parse(e.sent_at) > t)).length;
    out.set(c.id, {
      leads: new Set(own.map((m) => m.lead_id)).size,
      reached: firstSent.size,
      sent: own.filter((m) => m.status === "sent").length,
      waiting: own.filter((m) => m.status === "queued" || m.status === "draft" || m.status === "sending").length,
      stopped: own.filter((m) => m.status === "stopped").length,
      failed: own.filter((m) => m.status === "failed").length,
      replied: after((e) => e.direction === "in" && e.kind === "normal"),
      bounced: after((e) => e.kind === "bounce"),
    });
  }
  return out;
}
