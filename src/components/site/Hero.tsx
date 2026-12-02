import { Fragment } from "react";
import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { href } from "@/content/site";
import Icon from "./Icon";
import HeroVideo from "./HeroVideo";
import Photo from "./Photo";
import { Tag } from "./SectionHead";

/** Helmet-and-visor composition used until a hero photo is supplied. */
function HeroArt() {
  return (
    <div className="portrait" aria-hidden>
      <div className="portrait__light" />
      <div className="portrait__helmet">
        <span className="portrait__visor" />
      </div>
      <div className="grain" />
    </div>
  );
}

/** Four orange corner brackets around a framed photo or icon. */
export function Corners() {
  return (
    <span className="corners" aria-hidden>
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

/**
 * Homepage opening on the four-column grid: the numbered tag, the page's h1 word by word, the subtitle as an
 * uppercase note, the lead, the photo in a bracketed frame, a two-part button bar and the four key facts.
 */
export default function Hero({ t, locale }: { t: Dictionary; locale: Locale }) {
  const words = t.hero.title.split(" ");
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero__copy">
        <span className="enter enter--up">
          <Tag label={t.hero.eyebrow} num={1} />
        </span>
        <h1 className="hero__title" id="hero-title">
          {words.map((word, i) => (
            <Fragment key={i}>
              {i > 0 && " "}
              <span className="hero__word" style={{ animationDelay: `${0.25 + i * 0.07}s` }}>
                {word}
                {i === words.length - 1 && <span className="hero__dot">.</span>}
              </span>
            </Fragment>
          ))}
        </h1>
        <p className="hero__lead enter enter--up">{t.hero.lead}</p>
      </div>

      <div className="hero__media">
        <div className="hero__frame">
          <Photo slug="hero" alt="" fallback={<HeroArt />} eager />
          <HeroVideo />
          <span className="hero__dots" aria-hidden />
        </div>
        <Corners />
      </div>

      <div className="hero__ctas enter enter--up">
        <a href={href(locale, "contact")} className="bar-btn bar-btn--dark">
          {t.hero.primary}
          <Icon name="arrow" size={16} />
        </a>
        <a href={href(locale, "services")} className="bar-btn">
          {t.hero.secondary}
        </a>
      </div>

      <p className="hero__subtitle mono enter enter--up">{t.hero.subtitle}</p>
      <ul className="facts">
        {t.hero.features.map((f, i) => (
          <li key={f.title} className="fact enter enter--up" style={{ animationDelay: `${0.9 + i * 0.08}s` }}>
            <p className="fact__title mono">{f.title}</p>
            <p className="fact__text">{f.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
