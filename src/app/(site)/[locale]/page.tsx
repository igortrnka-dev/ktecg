import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n";
import { href } from "@/content/site";
import { siteProjects } from "@/lib/projects";
import Hero from "@/components/site/Hero";
import Icon from "@/components/site/Icon";
import Process from "@/components/site/Process";
import { HomeStats, ProjectShowcase } from "@/components/site/Projects";
import SectionHead, { Tag } from "@/components/site/SectionHead";
import { SectorCells } from "@/components/site/Sectors";
import { DivisionRows } from "@/components/site/Services";
import SiteShell from "@/components/site/SiteShell";

/** Full-width bar link under a homepage section ("Všetky služby"). */
function BarLink({ to, dark = false, children }: { to: string; dark?: boolean; children: React.ReactNode }) {
  return (
    <a href={to} className={`bar-btn${dark ? " bar-btn--dark" : ""}`}>
      {children}
      <Icon name="arrow" size={16} />
    </a>
  );
}

// The latest projects come from the database (see lib/projects.ts).
export const revalidate = 300;

/**
 * Homepage on the four-column grid, sections numbered like a technical drawing: hero, the service divisions, how
 * working with us goes, the figures, the projects (once there are any) on a dark band, the sectors and a short
 * about passage. The inquiry band closes it, as every page.
 */
export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getDictionary(locale);
  const projects = await siteProjects(locale);
  let n = 1;

  return (
    <SiteShell t={t} locale={locale} path="" current="home">
      <Hero t={t} locale={locale} />

      <section className="block band band--white" id="services">
        <SectionHead label={t.services.label} title={t.services.title} lead={t.services.lead} num={++n} split />
        <DivisionRows t={t} locale={locale} />
        <div className="band__end" data-reveal>
          <BarLink to={href(locale, "services")} dark>{t.services.more}</BarLink>
        </div>
      </section>

      <Process t={t} num={++n} />

      <section className="block band band--stone" aria-labelledby="figs-title">
        <div className="shead shead--split" data-reveal>
          <Tag label="KTechnology" num={++n} />
          <h2 className="shead__title" id="figs-title">{t.projects.stats.label}</h2>
        </div>
        <HomeStats t={t} />
      </section>

      {projects.length > 0 && (
        <section className="block band band--dark" id="projects">
          <SectionHead label={t.projects.label} title={t.projects.title} num={++n} split />
          <ProjectShowcase t={t} locale={locale} projects={projects.slice(0, 5)} />
          <div className="band__end" data-reveal>
            <BarLink to={href(locale, "projects")}>{t.projects.more}</BarLink>
          </div>
        </section>
      )}

      <section className="block band band--paper" id="sectors">
        <SectionHead label={t.sectors.label} title={t.sectors.title} lead={t.sectors.lead} num={++n} split />
        <SectorCells t={t}>
          <BarLink to={href(locale, "sectors")} dark>{t.sectors.more}</BarLink>
        </SectorCells>
      </section>

      <section className="block band band--white about--teaser" aria-labelledby="about-title">
        <div className="shead shead--split" data-reveal>
          <Tag label={t.about.label} num={++n} />
          <h2 className="shead__title" id="about-title">{t.about.title}</h2>
        </div>
        <div className="about__text" data-reveal>
          {t.about.body.map((p) => (
            <p key={p}>{p}</p>
          ))}
          <a href={href(locale, "about")} className="bar-btn">
            {t.about.more}
            <Icon name="arrow" size={16} />
          </a>
        </div>
      </section>
    </SiteShell>
  );
}
