import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { Score, Status, fmtDate, percent } from "@/components/admin/ui";
import Icon from "@/components/admin/Icon";
import SubmitButton from "@/components/admin/SubmitButton";
import AutoRefresh from "@/components/admin/AutoRefresh";
import PageNotice from "@/components/admin/PageNotice";
import { marketTitle } from "@/lib/market";
import { plural } from "@/lib/plural";
import { closeStaleCampaigns, type OutreachCampaign, type OutreachMessage } from "@/lib/outreach/campaigns";
import { legalFooter, signature, unsubscribeUrl } from "@/lib/outreach/footer";
import { readOutreachSettings } from "@/lib/outreach/settings";
import { campaignStats } from "@/lib/outreach/stats";
import { MessageStatus, OutreachStatus } from "../ui";
import {
  approveOutreach, deleteOutreach, pauseOutreach, resumeOutreach, rewriteOutreachLead, saveLeadDrafts, sendOutreachNow,
  sendOutreachTest, toggleLead,
} from "../../../outreach-actions";

type Row = OutreachMessage & { leads: { company_name: string; country: string | null; status: string; score: number | null; tier: string | null } | null };

const EDITABLE = ["draft", "queued"];
const stepName = (step: number) => (step === 0 ? "Prvý e-mail" : `${step}. pripomenutie`);

export default async function OutreachCampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const { notice } = await searchParams;
  await closeStaleCampaigns();
  const { data: campaign } = await db().from("outreach_campaigns").select("*").eq("id", id).maybeSingle<OutreachCampaign>();
  if (!campaign) notFound();
  const [{ data: rows }, settings, stats, { data: report }] = await Promise.all([
    db().from("outreach_messages").select("*, leads(company_name, country, status, score, tier)").eq("campaign_id", id).order("created_at").order("step"),
    readOutreachSettings(),
    campaignStats([campaign]),
    campaign.market_report_id
      ? db().from("market_reports").select("id, country, roles").eq("id", campaign.market_report_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const messages = (rows ?? []) as Row[];
  const byLead = new Map<string, Row[]>();
  for (const m of messages) byLead.set(m.lead_id, [...(byLead.get(m.lead_id) ?? []), m]);
  for (const list of byLead.values()) list.sort((a, b) => a.step - b.step);
  const s = stats.get(id);
  const sample = messages.find((m) => m.step === 0);
  const unsubscribeSample = sample?.to_email ? unsubscribeUrl(sample.to_email, sample.language) : null;
  const live = campaign.status === "generating" || campaign.status === "sending";

  return (
    <>
      <AutoRefresh active={live} ms={campaign.status === "generating" ? 4000 : 30000} />
      <Link className="crumb" href="/admin/outreach"><Icon name="back" />E-mailové kampane</Link>
      <header className="page-head">
        <div className="page-head__text">
          <h1>{campaign.name}</h1>
          <p className="page-sub">
            <OutreachStatus status={campaign.status} /> · {byLead.size} {plural(byLead.size, "firma", "firmy", "firiem")} ·{" "}
            {campaign.follow_ups ? `${campaign.follow_ups} ${plural(campaign.follow_ups, "pripomenutie", "pripomenutia", "pripomenutí")} po ${campaign.follow_up_days} pracovných dňoch` : "bez pripomenutí"} ·{" "}
            {report ? <>analýza <Link href={`/admin/market/${report.id}`}>{marketTitle(report)}</Link></> : "analýza trhu podľa krajiny firmy"}
          </p>
        </div>
        <div className="head-actions">
          {campaign.status === "review" && (
            <form action={approveOutreach}>
              <input type="hidden" name="id" value={id} />
              <SubmitButton
                className="abtn abtn--primary"
                pending="Spúšťam…"
                confirm={`Schváliť kampaň a začať odosielať? Odíde ${messages.filter((m) => m.status === "draft" && m.step === 0).length} prvých e-mailov (postupne, v pracovných hodinách a v rámci denného limitu) a po nich pripomenutia firmám, ktoré neodpovedia.`}
              >
                <Icon name="check" />Schváliť a spustiť
              </SubmitButton>
            </form>
          )}
          {campaign.status === "sending" && (
            <>
              <form action={sendOutreachNow}><input type="hidden" name="id" value={id} /><SubmitButton pending="Odosielam…"><Icon name="mail" />Odoslať teraz</SubmitButton></form>
              <form action={pauseOutreach}><input type="hidden" name="id" value={id} /><SubmitButton pending="…">Pozastaviť</SubmitButton></form>
            </>
          )}
          {campaign.status === "paused" && (
            <form action={resumeOutreach}><input type="hidden" name="id" value={id} /><SubmitButton className="abtn abtn--primary" pending="…"><Icon name="play" />Pokračovať</SubmitButton></form>
          )}
        </div>
      </header>

      {notice && <PageNotice param="notice">{notice}</PageNotice>}
      {campaign.error && <p className="notice notice--error" role="alert">{campaign.error}</p>}
      {campaign.status === "generating" && <p className="notice notice--busy" role="status">Claude píše e-maily, firmy pribúdajú postupne. Stránka sa obnovuje sama.</p>}
      {campaign.status === "review" && (
        <p className="notice notice--info">
          Prečítajte si návrhy, upravte, čo treba, alebo firmu vynechajte. Tlačidlom „Poslať test mne“ si e-mail pozriete
          vo vlastnej schránke. Nič neodíde, kým kampaň neschválite.
        </p>
      )}

      <section className="card">
        <div className="card__body">
          <div className="stats">
            <div className="stat"><strong>{s?.reached ?? 0}</strong><span>oslovené firmy</span></div>
            <div className="stat"><strong>{s?.sent ?? 0}</strong><span>odoslané e-maily</span></div>
            <div className="stat"><strong>{s?.waiting ?? 0}</strong><span>čakajú</span></div>
            <div className="stat"><strong>{s?.replied ?? 0}</strong><span>odpovedali ({percent(s?.replied ?? 0, s?.reached ?? 0)})</span></div>
            <div className="stat"><strong>{s?.bounced ?? 0}</strong><span>nedoručené</span></div>
            <div className="stat"><strong>{s?.stopped ?? 0}</strong><span>zastavené e-maily</span></div>
          </div>
          {campaign.approved_at && <p className="muted small">Schválená {fmtDate(campaign.approved_at)}. Odpovede a nedoručené e-maily sa berú z Pošty.</p>}
          {campaign.instructions && <p className="small"><strong>Pokyny pre Claude:</strong> {campaign.instructions}</p>}
          <details className="more">
            <summary>Takto končí každý e-mail (podpis a pätička)</summary>
            <pre className="log">{`${signature(settings) || "(meno odosielateľa ešte nie je nastavené)"}\n\n${legalFooter(settings, sample?.language, unsubscribeSample ?? "(odkaz na odhlásenie – chýba NEXT_PUBLIC_SITE_URL)")}`}</pre>
          </details>
          {campaign.log && (
            <details className="more">
              <summary>Záznam</summary>
              <pre className="log">{campaign.log}</pre>
            </details>
          )}
        </div>
      </section>

      {[...byLead.entries()].map(([leadId, list]) => {
        const lead = list[0].leads;
        const editable = list.filter((m) => EDITABLE.includes(m.status));
        const anySent = list.some((m) => m.status === "sent" || m.status === "sending");
        const skipped = list.every((m) => m.status === "skipped");
        const first = list.find((m) => m.step === 0);
        return (
          <section key={leadId} id={`lead-${leadId}`} className="card" style={{ marginTop: 16 }}>
            <div className="card__head">
              <div className="stack" style={{ gap: 6 }}>
                <h2><Link href={`/admin/leads/${leadId}`}>{lead?.company_name ?? "Lead"}</Link></h2>
                <div className="actions">
                  {lead && <Status status={lead.status} />}
                  {lead && <Score score={lead.score} tier={lead.tier} />}
                  <span className="muted small">{[lead?.country, list[0].language?.toUpperCase(), list[0].to_name, list[0].to_email].filter(Boolean).join(" · ")}</span>
                </div>
              </div>
              <div className="actions">
                {!anySent && (
                  <form action={toggleLead}>
                    <input type="hidden" name="campaign_id" value={id} />
                    <input type="hidden" name="lead_id" value={leadId} />
                    <input type="hidden" name="skip" value={skipped ? "0" : "1"} />
                    <SubmitButton className="abtn abtn--ghost abtn--small" pending="…">{skipped ? "Vrátiť do kampane" : "Vynechať firmu"}</SubmitButton>
                  </form>
                )}
                {first && EDITABLE.includes(first.status) && (
                  <form action={sendOutreachTest}>
                    <input type="hidden" name="campaign_id" value={id} />
                    <input type="hidden" name="message_id" value={first.id} />
                    <SubmitButton className="abtn abtn--ghost abtn--small" pending="Posielam…"><Icon name="mail" size={14} />Poslať test mne</SubmitButton>
                  </form>
                )}
              </div>
            </div>
            {editable.length > 0 ? (
              <form action={saveLeadDrafts} className="card__body stack">
                <input type="hidden" name="campaign_id" value={id} />
                <input type="hidden" name="lead_id" value={leadId} />
                <label className="afield"><span>Príjemca</span><input name="to_email" type="email" defaultValue={list[0].to_email ?? ""} required /></label>
                {list.map((m) =>
                  EDITABLE.includes(m.status) ? (
                    <div key={m.id} className="stack" style={{ gap: 8 }}>
                      <div className="actions"><strong>{stepName(m.step)}</strong><MessageStatus status={m.status} />{m.scheduled_at && m.status === "queued" && <span className="muted small">od {fmtDate(m.scheduled_at)}</span>}</div>
                      {m.step === 0 ? (
                        <label className="afield"><span>Predmet</span><input name={`subject_${m.id}`} defaultValue={m.subject} maxLength={300} required /></label>
                      ) : (
                        <span className="muted small">Predmet: {m.subject} (odpoveď v rovnakom vlákne)</span>
                      )}
                      <label className="afield"><span className="sr-only">Text</span><textarea name={`body_${m.id}`} rows={m.step === 0 ? 10 : 6} defaultValue={m.body} required /></label>
                    </div>
                  ) : (
                    <SentMessage key={m.id} m={m} />
                  ),
                )}
                <div className="actions"><SubmitButton className="abtn abtn--primary" pending="Ukladám…">Uložiť úpravy</SubmitButton></div>
              </form>
            ) : (
              <div className="card__body stack">{list.map((m) => <SentMessage key={m.id} m={m} />)}</div>
            )}
            {!anySent && (
              <div className="card__foot">
                <details className="more" style={{ width: "100%" }}>
                  <summary>Napísať znova s Claude</summary>
                  <form action={rewriteOutreachLead} className="stack" style={{ marginTop: 8 }}>
                    <input type="hidden" name="campaign_id" value={id} />
                    <input type="hidden" name="lead_id" value={leadId} />
                    <label className="afield"><span>Čo zmeniť (nepovinné)</span><input name="instructions" maxLength={1000} placeholder="napr. kratšie, spomeň ich nový závod v Lipsku" /></label>
                    <div className="actions"><SubmitButton pending="Claude píše…"><Icon name="spark" />Napísať znova</SubmitButton></div>
                  </form>
                </details>
              </div>
            )}
          </section>
        );
      })}

      <section className="card card--danger" style={{ marginTop: 16 }}>
        <div className="card__foot">
          <form action={deleteOutreach}>
            <input type="hidden" name="id" value={id} />
            <SubmitButton
              className="abtn abtn--ghost abtn--small abtn--danger"
              pending="Mažem…"
              confirm={`Zmazať kampaň „${campaign.name}“? Neodoslané e-maily sa zahodia; odoslané ostanú v Pošte a v histórii leadov.`}
            >
              <Icon name="trash" size={14} />Zmazať kampaň
            </SubmitButton>
          </form>
        </div>
      </section>
    </>
  );
}

function SentMessage({ m }: { m: Row }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="actions">
        <strong>{stepName(m.step)}</strong>
        <MessageStatus status={m.status} />
        {m.sent_at && <span className="muted small">{fmtDate(m.sent_at)}</span>}
        {m.note && <span className="muted small">{m.note}</span>}
      </div>
      <span className="small"><strong>{m.subject}</strong></span>
      <pre className="log" style={{ whiteSpace: "pre-wrap" }}>{m.body}</pre>
    </div>
  );
}
