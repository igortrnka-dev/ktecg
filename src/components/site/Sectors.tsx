import type { Dictionary } from "@/i18n";
import { sectorSlugs } from "@/content/site";
import { sectorIcons, sectorPhoto } from "./catalog";
import Icon from "./Icon";
import Photo from "./Photo";
import { Corners } from "./Hero";

/**
 * The nine sector cards: photo, icon and name. They are not links: what we do is on the services pages, the projects
 * on their own page.
 */
export default function Sectors({ t, heading: Heading = "h3" }: { t: Dictionary; heading?: "h2" | "h3" }) {
  return (
    <ul className="sectors">
      {t.sectors.items.map((name, i) => {
        const slug = sectorSlugs[i];
        return (
          <li key={slug} className="card sector" data-reveal style={{ transitionDelay: `${(i % 3) * 70}ms` }}>
            <div className="card__media">
              <Photo slug={sectorPhoto(slug)} variant={i} />
            </div>
            <div className="sector__body">
              <span className="tile__icon tile__icon--accent"><Icon name={sectorIcons[slug]} /></span>
              <Heading className="card__title">{name}</Heading>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Homepage sector cells on the grid: icon box and uppercase name, four to a row; `children` (the link to the sectors
 * page) fills the rest of the last row.
 */
export function SectorCells({ t, children }: { t: Dictionary; children?: React.ReactNode }) {
  return (
    <ul className="scells">
      {t.sectors.items.map((name, i) => {
        const slug = sectorSlugs[i];
        return (
          <li key={slug} className="scell" data-reveal style={{ transitionDelay: `${(i % 4) * 60}ms` }}>
            <span className="ibox ibox--sm">
              <Icon name={sectorIcons[slug]} size={20} />
              <Corners />
            </span>
            <h3 className="scell__name mono">{name}</h3>
          </li>
        );
      })}
      {children && <li className="scells__more" data-reveal>{children}</li>}
    </ul>
  );
}
