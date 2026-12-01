import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { fmtDate, percent } from "@/components/admin/ui";
import Icon from "@/components/admin/Icon";
import SubmitButton from "@/components/admin/SubmitButton";
import AutoRefresh from "@/components/admin/AutoRefresh";
import PageNotice from "@/components/admin/PageNotice";
import { marketTitle } from "@/lib/market";
import { mailConfigured } from "@/lib/mail/config";
import { simulateMail } from "@/lib/demo/mode";
import { closeStaleCampaigns, MAX_LEADS, SME_MAX_EMPLOYEES, type OutreachCampaign } from "@/lib/outreach/campaigns";
import { campaignStats } from "@/lib/outreach/stats";
import { inSendingHours, readSendState, sentLastDay } from "@/lib/outreach/send";
import { missingForSending, readOutreachSettings } from "@/lib/outreach/settings";
import { signatureHtml } from "@/lib/outreach/footer";
import { logoDataUrl, readLogo, shownSize } from "@/lib/outreach/logo";
import { OutreachStatus } from "./ui";
import { addOptOut, createOutreach, saveOutreachSettings } from "../../outreach-actions";

type Search = { error?: string; saved?: string; deleted?: string; optout?: string; report?: string };

type Report = { id: string; country: string; roles: string[]; created_at: string };

export default async function Outreach({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const sp = await searchParams;
  await closeStaleCampaigns();
  const [{ data: campaignRows, error: campaignError }, { data: reportRows }, settings, { data: optouts }] = await Promise.all([
    db().from("outreach_campaigns").select("*").order("created_at", { ascending: false }).limit(100),
    db().from("market_reports").select("id, country, roles, created_at").eq("status", "done").order("created_at", { ascending: false }).limit(50),
    readOutreachSettings().catch(() => null),
    db().from("email_optouts").select("email, source, created_at").order("created_at", { ascending: false }).limit(50),
  ]);
  if (campaignError || !settings) {
    return (
      <>
        <header className="page-head"><div className="page-head__text"><h1>E-mailové kampane</h1></div></header>
        <p className="notice notice--error" role="alert">
          Tabuľky kampaní ešte neexistujú. Spustite v Supabase (SQL Editor) migráciu supabase/migrations/0009_outreach.sql.
        </p>
      </>
    );
  }
  const logo = await readLogo().catch(() => null);
  const campaigns = (campaignRows ?? []) as OutreachCampaign[];
  const reports = (reportRows ?? []) as Report[];
  const stats = await campaignStats(campaigns);
  const smtp = simulateMail() || (await mailConfigured());
  const missing = missingForSending(settings, { smtp });
  const [state, lastDay] = await Promise.all([readSendState(), sentLastDay()]);
  const generating = campaigns.some((c) => c.status === "generating");
  const preset = reports.find((r) => r.id === sp.report);

  return (
    <>
      <AutoRefresh active={generating} />
      <header className="page-head">
        <div className="page-head__text">
          <h1>E-mailové kampane</h1>
          <p className="page-sub">
            Claude napíše každej vybranej firme osobný e-mail v jej jazyku a 1 až 3 pripomenutia, z toho, čo o nej vieme,
            a z analýzy trhu jej krajiny. Vy návrhy skontrolujete a schválite; až potom ich server postupne odošle z firemnej
            schránky. Keď firma odpovie, odhlási sa alebo e-mail nedôjde, ďalšie e-maily jej už neodídu.
          </p>
        </div>
        <a className="abtn" href="#nova"><Icon name="plus" />Nová kampaň</a>
      </header>

      {sp.error ? (
        <PageNotice param="error">{sp.error}</PageNotice>
      ) : sp.saved ? (
        <PageNotice param="saved">Nastavenie odosielania je uložené.</PageNotice>
      ) : sp.deleted ? (
        <PageNotice param="deleted">Kampaň je zmazaná. Odoslané e-maily ostali v Pošte a v histórii leadov.</PageNotice>
      ) : sp.optout ? (
        <PageNotice param="optout">Adresa je medzi odhlásenými, nepôjde na ňu už žiadny e-mail z kampaní.</PageNotice>
      ) : null}

      {missing.length > 0 && (
        <div className="notice notice--error" role="alert" style={{ marginBottom: 16 }}>
          <strong>Pred odoslaním treba doplniť:</strong>
          <ul style={{ margin: "6px 0 0 18px" }}>{missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}

      <section className="card">
        <div className="card__head">
          <div>
            <h2>Kampane</h2>
            <p>
              Odosielanie {settings.enabled ? <strong>zapnuté</strong> : <strong>vypnuté</strong>} · za posledných 24 h odoslané {lastDay} z {settings.daily_limit} ·
              {" "}{inSendingHours(settings) ? "teraz sú pracovné hodiny" : `posiela sa v pracovné dni ${settings.start_hour}:00–${settings.end_hour}:00`}
              {state.last_sent_at ? ` · posledný e-mail ${fmtDate(state.last_sent_at)}` : ""}
            </p>
          </div>
        </div>
        {state.last_error && <div className="card__body" style={{ paddingTop: 0 }}><p className="notice notice--error" role="alert">Posledné odosielanie zlyhalo: {state.last_error}</p></div>}
        {campaigns.length === 0 ? (
          <p className="empty">Zatiaľ žiadna e-mailová kampaň. Vytvorte prvú nižšie.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Kampaň</th><th>Stav</th><th>Firmy</th><th>Oslovené</th><th>Odpovedali</th><th>Nedoručené</th><th>Vytvorená</th></tr></thead>
              <tbody>
                {campaigns.map((c) => {
                  const s = stats.get(c.id);
                  return (
                    <tr key={c.id}>
                      <td className="wrap"><Link className="strong" href={`/admin/outreach/${c.id}`}>{c.name}</Link></td>
                      <td><OutreachStatus status={c.status} /></td>
                      <td className="nowrap">{s?.leads ?? 0}</td>
                      <td className="nowrap">{s?.reached ?? 0}</td>
                      <td className="nowrap">{s?.replied ?? 0} <span className="muted small">({percent(s?.replied ?? 0, s?.reached ?? 0)})</span></td>
                      <td className="nowrap">{s?.bounced ?? 0}</td>
                      <td className="nowrap">{fmtDate(c.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid2" style={{ marginTop: 16 }}>
        <section className="card" id="nova">
          <div className="card__head">
            <div>
              <h2>Nová kampaň</h2>
              <p>Vyberte, ktorým leadom písať. Claude napíše návrhy, nič sa neodošle bez vášho schválenia.</p>
            </div>
          </div>
          <form action={createOutreach} className="card__body stack">
            <label className="afield"><span>Názov</span><input name="name" required maxLength={150} defaultValue={preset ? `Oslovenie · ${marketTitle(preset)}` : ""} placeholder="napr. Nemecko – zvárači, december" /></label>
            <label className="afield">
              <span>Analýza trhu</span>
              <select name="market_report_id" defaultValue={preset?.id ?? ""}>
                <option value="">Automaticky: najnovšia analýza krajiny každej firmy</option>
                {reports.map((r) => <option key={r.id} value={r.id}>{marketTitle(r)} ({fmtDate(r.created_at)})</option>)}
              </select>
            </label>
            <label className="afield">
              <span>Krajiny leadov</span>
              <input name="countries" defaultValue={preset?.country ?? ""} placeholder="Nemecko, Švédsko (prázdne = všetky)" />
              <small>oddeľte čiarkou; „Nemecko“ aj „Germany“ je to isté</small>
            </label>
            <fieldset className="afield" style={{ border: 0, padding: 0, margin: 0 }}>
              <span>Tier</span>
              <div className="actions">
                {["A", "B", "C"].map((t) => <label key={t} className="check"><input type="checkbox" name="tiers" value={t} defaultChecked={t !== "C"} /> {t}</label>)}
              </div>
            </fieldset>
            <fieldset className="afield" style={{ border: 0, padding: 0, margin: 0 }}>
              <span>Stav leadu</span>
              <div className="actions">
                <label className="check"><input type="checkbox" name="statuses" value="new" defaultChecked /> Nový</label>
                <label className="check"><input type="checkbox" name="statuses" value="qualified" defaultChecked /> Kvalifikovaný</label>
                <label className="check"><input type="checkbox" name="statuses" value="contacted" /> Oslovený, bez odpovede</label>
              </div>
            </fieldset>
            <label className="check">
              <input type="checkbox" name="sme" defaultChecked /> Len malé a stredné firmy (vynechať leady s viac ako {SME_MAX_EMPLOYEES} zamestnancami; firmy bez údaja o veľkosti ostanú)
            </label>
            <label className="check">
              <input type="checkbox" name="personal" /> Len firmy s e-mailom na konkrétnu osobu (vynechať tie, kde poznáme iba info@, office@ a pod.)
            </label>
            <div className="row3">
              <label className="afield"><span>Najviac firiem</span><input name="max" type="number" min={1} max={MAX_LEADS} defaultValue={20} /></label>
              <label className="afield">
                <span>Pripomenutia</span>
                <select name="follow_ups" defaultValue="2">
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? "žiadne" : n}</option>)}
                </select>
              </label>
              <label className="afield"><span>Pracovných dní medzi e-mailmi</span><input name="follow_up_days" type="number" min={2} max={21} defaultValue={4} /></label>
            </div>
            <label className="afield">
              <span>Pokyny pre Claude (nepovinné)</span>
              <textarea name="instructions" rows={3} maxLength={2000} placeholder="napr. zdôrazni zváračov s certifikátmi EN ISO 9606, ponúkni nástup v januári" />
            </label>
            <p className="muted small">
              Kampaň píše prednostne menovanej kontaktnej osobe s vlastným e-mailom (napr. konateľ, vedúci výroby); ak ju
              lead nemá, všeobecnej adrese firmy s prosbou o odovzdanie. Vyberú sa leady s verejnou e-mailovou adresou kontaktu, ktoré nie sú v inej otvorenej kampani a neodhlásili sa,
              od najlepšieho skóre. Claude píše jednu firmu po druhej, pri 20 firmách to trvá niekoľko minút.
            </p>
            <div className="actions"><SubmitButton className="abtn abtn--primary" pending="Vyberám leady…"><Icon name="spark" />Vytvoriť a nechať Claude napísať</SubmitButton></div>
          </form>
        </section>

        <section className="card" id="nastavenie">
          <div className="card__head">
            <div>
              <h2>Nastavenie odosielania</h2>
              <p>Platí pre všetky kampane. E-maily idú zo schránky nastavenej v Pošte.</p>
            </div>
          </div>
          <form action={saveOutreachSettings} className="card__body stack">
            <label className="check"><input key={String(settings.enabled)} type="checkbox" name="enabled" defaultChecked={settings.enabled} /> <strong>Odosielanie zapnuté</strong> (vypnutím sa zastaví všetko naraz)</label>
            <h3 className="small" style={{ margin: "8px 0 0" }}>Podpis pod e-mailom</h3>
            <div className="row2">
              <label className="afield"><span>Meno odosielateľa</span><input name="sender_name" defaultValue={settings.sender_name} placeholder="napr. Igor Trnka" maxLength={100} /></label>
              <label className="afield"><span>Funkcia (nepovinné)</span><input name="sender_title" defaultValue={settings.sender_title} placeholder="napr. konateľ" maxLength={100} /></label>
            </div>
            <div className="row2">
              <label className="afield"><span>Telefón (nepovinné)</span><input name="phone" defaultValue={settings.phone} placeholder="+421 900 000 000" maxLength={50} /></label>
              <label className="afield"><span>Web (nepovinné)</span><input name="website" defaultValue={settings.website} placeholder="www.ktechnology.sk" maxLength={200} /></label>
            </div>
            <label className="afield"><span>Ďalší riadok (nepovinné, napr. slogan alebo LinkedIn)</span><input name="signature_extra" defaultValue={settings.signature_extra} maxLength={200} /></label>
            <div className="row2">
              <label className="afield"><span>{logo ? "Vymeniť logo" : "Logo (PNG, JPG alebo GIF, do 300 kB)"}</span><input type="file" name="logo_file" accept="image/png,image/jpeg,image/gif" /></label>
              {logo && <label className="check" style={{ alignSelf: "end" }}><input type="checkbox" name="logo_remove" /> Odstrániť logo</label>}
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <span className="muted small">Náhľad podpisu (logo sa v e-maile zobrazí priamo, bez sťahovania z webu):</span>
              <div className="sigpreview" dangerouslySetInnerHTML={{ __html: signatureHtml(settings, logo ? { src: logoDataUrl(logo), ...shownSize(logo) } : null) }} />
            </div>
            <h3 className="small" style={{ margin: "8px 0 0" }}>Údaje firmy do pätičky</h3>
            <label className="afield"><span>Firma</span><input name="company_name" defaultValue={settings.company_name} maxLength={150} /></label>
            <label className="afield"><span>Adresa sídla</span><input name="address" defaultValue={settings.address} placeholder="ulica, PSČ mesto, Slovensko" maxLength={300} /></label>
            <label className="afield"><span>IČO (nepovinné)</span><input name="reg_no" defaultValue={settings.reg_no} placeholder="IČO 12 345 678" maxLength={100} /></label>
            <div className="row3">
              <label className="afield"><span>E-mailov za 24 h</span><input name="daily_limit" type="number" min={1} max={150} defaultValue={settings.daily_limit} /></label>
              <label className="afield"><span>Od (hod.)</span><input name="start_hour" type="number" min={0} max={23} defaultValue={settings.start_hour} /></label>
              <label className="afield"><span>Do (hod.)</span><input name="end_hour" type="number" min={1} max={24} defaultValue={settings.end_hour} /></label>
            </div>
            <p className="muted small">
              Posiela sa len v pracovné dni v týchto hodinách (slovenský čas), najviac 3 e-maily naraz s pauzou. Pri novej
              schránke začnite nízko (20–30 denne), veľké dávky naraz končia v spame. Pod každý e-mail sa pridá podpis,
              krátke vysvetlenie v jazyku e-mailu, prečo ho firma dostáva, odkaz na odhlásenie jedným klikom a údaje firmy.
            </p>
            <div className="actions"><SubmitButton className="abtn abtn--primary" pending="Ukladám…">Uložiť nastavenie</SubmitButton></div>
          </form>
        </section>
      </div>

      <section className="card" id="odhlasene" style={{ marginTop: 16 }}>
        <div className="card__head">
          <div>
            <h2>Odhlásené adresy <span className="count">{(optouts ?? []).length}</span></h2>
            <p>Na tieto adresy kampane nikdy nepíšu. Pridajte aj toho, kto o to požiada v odpovedi alebo telefonicky.</p>
          </div>
          <form action={addOptOut} className="actions">
            <label className="afield"><input name="email" type="email" required placeholder="adresa@firma.de" aria-label="E-mail na odhlásenie" /></label>
            <SubmitButton pending="Pridávam…">Pridať</SubmitButton>
          </form>
        </div>
        {(optouts ?? []).length === 0 ? (
          <p className="empty">Zatiaľ sa nikto neodhlásil.</p>
        ) : (
          <ul className="list">
            {(optouts ?? []).map((o) => (
              <li key={o.email} className="list__row">
                <span className="list__main"><strong>{o.email}</strong><span>{o.source === "link" ? "odkazom v e-maile" : "pridané ručne"} · {fmtDate(o.created_at)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
