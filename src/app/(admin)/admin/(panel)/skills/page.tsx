import { requireAdmin } from "@/lib/auth";
import SubmitButton from "@/components/admin/SubmitButton";
import PageNotice from "@/components/admin/PageNotice";
import {
  FEATURE_KEYS,
  MAX_SKILLS_PER_FEATURE,
  SKILL_FEATURES,
  bundledSkills,
  getSkillSettings,
  listWorkspaceSkills,
  type WorkspaceSkill,
} from "@/lib/ai/skills";
import { lastSkillError } from "@/lib/ai/skill-status";
import { isDemo } from "@/lib/demo/mode";
import { removeSkill, saveSkillAssignment, syncSkills, uploadSkill } from "../../skills-actions";

export const dynamic = "force-dynamic";

const fmt = (iso: string) => new Date(iso).toLocaleString("sk-SK", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Bratislava" });

export default async function SkillsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireAdmin();
  const { ok, error } = await searchParams;
  const connected = Boolean(process.env.ANTHROPIC_API_KEY) && !isDemo();
  const [settings, bundles, lastError] = await Promise.all([getSkillSettings(), bundledSkills(), lastSkillError().catch(() => null)]);

  let skills: WorkspaceSkill[] = [];
  let listError = "";
  if (connected) {
    try {
      skills = await listWorkspaceSkills();
    } catch (err) {
      listError = err instanceof Error ? err.message : String(err);
    }
  }
  const custom = skills.filter((s) => s.source === "custom");
  const ready = skills.filter((s) => s.source === "anthropic");
  const bundleNames = new Set(bundles.map((b) => b.name));
  const uploaded = new Set(custom.map((s) => s.name));
  const missingBundles = bundles.filter((b) => !uploaded.has(b.name));
  const descriptions = new Map(bundles.map((b) => [b.name, b.description]));
  // Chosen skills that no longer exist in the workspace stay visible so they can be unticked.
  const known = new Set(skills.map((s) => s.key));
  const orphans = [...new Set(FEATURE_KEYS.flatMap((f) => settings.features[f]))].filter((k) => !known.has(k));

  return (
    <>
      <header className="page-head">
        <div className="page-head__text">
          <h1>Claude Skills</h1>
          <p className="page-sub">
            Predajné know-how KTechnology, ktoré Claude načíta pri každom kroku: koho oslovujeme, ako hodnotíme leady, ako píšeme e-maily a analýzy trhu.
          </p>
        </div>
      </header>

      {ok && <PageNotice param="ok">{ok}</PageNotice>}
      {error && <p className="notice notice--error" role="alert">{error}</p>}
      {!connected && (
        <p className="notice notice--info">Claude nie je pripojený (chýba ANTHROPIC_API_KEY). Skills sa nahrávajú do účtu, ku ktorému patrí API kľúč.</p>
      )}
      {listError && <p className="notice notice--error" role="alert">Zoznam skills sa nepodarilo načítať: {listError}</p>}
      {lastError && settings.enabled && (
        <p className="notice notice--error" role="alert">
          {fmt(lastError.at)} Claude odmietol vybrané skills a krok prebehol bez nich: {lastError.message}. Skontrolujte výber nižšie a uložte ho.
        </p>
      )}

      <div className="grid-detail">
        <form action={saveSkillAssignment} className="card">
          <div className="card__head">
            <div>
              <h2>Ktoré skills používa Claude</h2>
              <p>Pri každej funkcii adminu zaškrtnite skills, ktoré má Claude načítať (najviac {MAX_SKILLS_PER_FEATURE}). Každý skill predĺži krok o pár sekúnd.</p>
            </div>
          </div>
          <div className="card__body">
            <label className="check">
              <input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> <strong>Skills zapnuté</strong>
            </label>
            {skills.length === 0 && orphans.length === 0 ? (
              <p className="muted small">Zatiaľ nie sú nahrané žiadne skills. Začnite tlačidlom „Nahrať skills KTechnology“.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Skill</th>
                      {FEATURE_KEYS.map((f) => (
                        <th key={f} title={SKILL_FEATURES[f].hint}>{SKILL_FEATURES[f].label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...skills.map((s) => ({ key: s.key, name: s.name, sub: s.source === "anthropic" ? "od Anthropic" : descriptions.get(s.name) ?? "vlastný skill" })),
                      ...orphans.map((k) => ({ key: k, name: k.split(":")[1], sub: "už neexistuje, odškrtnite" }))].map((s) => (
                      <tr key={s.key}>
                        <td className="wrap">
                          <strong>{s.name}</strong>
                          <div className="sub">{s.sub.length > 140 ? `${s.sub.slice(0, 140)}…` : s.sub}</div>
                        </td>
                        {FEATURE_KEYS.map((f) => (
                          <td key={f}>
                            <input
                              type="checkbox"
                              name={`f_${f}`}
                              value={s.key}
                              defaultChecked={settings.features[f].includes(s.key)}
                              aria-label={`${s.name}: ${SKILL_FEATURES[f].label}`}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="card__foot">
            <SubmitButton className="abtn abtn--primary" pending="Ukladám…">Uložiť výber</SubmitButton>
          </div>
        </form>

        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <section className="card">
            <div className="card__head">
              <div>
                <h2>Skills KTechnology</h2>
                <p>Šesť predajných skills z repozitára. Po úprave textov ich tu znova nahrajte, vznikne nová verzia.</p>
              </div>
            </div>
            <ul className="list">
              {bundles.map((b) => (
                <li key={b.name} className="list__row">
                  <span className="list__main"><strong>{b.name}</strong><span>{b.description}</span></span>
                  {uploaded.has(b.name) ? <span className="chip chip--ok">Nahraný</span> : <span className="chip chip--warn">Nenahraný</span>}
                </li>
              ))}
            </ul>
            <form action={syncSkills} className="card__foot">
              <SubmitButton className="abtn abtn--primary" pending="Nahrávam…" disabled={!connected}>
                {missingBundles.length === bundles.length ? "Nahrať skills KTechnology" : "Nahrať znova (nová verzia)"}
              </SubmitButton>
            </form>
          </section>

          <section className="card">
            <div className="card__head">
              <div>
                <h2>Vlastný skill</h2>
                <p>Súbor .zip s priečinkom skillu, alebo SKILL.md (s ďalšími súbormi). SKILL.md musí mať v hlavičke name a description.</p>
              </div>
            </div>
            <form action={uploadSkill}>
              <div className="card__body">
                <input type="file" name="files" multiple accept=".zip,.md,.txt,.py,.js,.json,.csv" />
              </div>
              <div className="card__foot">
                <SubmitButton className="abtn" pending="Nahrávam…" disabled={!connected}>Nahrať skill</SubmitButton>
              </div>
            </form>
            {custom.filter((s) => !bundleNames.has(s.name)).length > 0 && (
              <ul className="list">
                {custom.filter((s) => !bundleNames.has(s.name)).map((s) => (
                  <li key={s.key} className="list__row">
                    <span className="list__main"><strong>{s.name}</strong><span>upravený {fmt(s.updated_at)}</span></span>
                    <form action={removeSkill}>
                      <input type="hidden" name="key" value={s.key} />
                      <SubmitButton className="abtn abtn--small abtn--danger" pending="Mažem…" confirm={`Zmazať skill ${s.name} z účtu Anthropic?`}>Zmazať</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {ready.length > 0 && (
            <section className="card">
              <div className="card__head">
                <div>
                  <h2>Hotové skills od Anthropic</h2>
                  <p>Napríklad práca s Excelom, Wordom či PDF. Do predajných krokov ich netreba, ale dajú sa zapnúť v tabuľke.</p>
                </div>
              </div>
              <ul className="list">
                {ready.map((s) => (
                  <li key={s.key} className="list__row"><span className="list__main"><strong>{s.name}</strong></span></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
