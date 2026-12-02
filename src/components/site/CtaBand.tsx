import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { href } from "@/content/site";
import { EMAIL } from "./email";
import Icon from "./Icon";
import { Tag } from "./SectionHead";

export type CtaText = { title: string; body: string };

/**
 * Inquiry band, the last section of every page but the contact page: the contact tag with the e-mail address, a
 * large question, a short line and the inquiry button as a full-width bar. A division or project page passes its
 * own, more specific question; the button is always the same.
 */
export default function CtaBand({ t, locale, text }: { t: Dictionary; locale: Locale; text?: CtaText }) {
  const { title, body } = text ?? t.cta;
  return (
    <section className="ctaband band band--paper" aria-labelledby="ctaband-title" data-reveal>
      <div className="ctaband__top">
        <Tag label={t.nav.contact} />
        <a href={`mailto:${EMAIL}`} className="ctaband__mail mono">{EMAIL}</a>
      </div>
      <span className="ctaband__dots" aria-hidden />
      <div className="ctaband__copy">
        <h2 className="ctaband__title" id="ctaband-title">{title}</h2>
        <p className="ctaband__text">{body}</p>
      </div>
      <a href={href(locale, "contact")} className="bar-btn bar-btn--dark ctaband__btn">
        {t.cta.button}
        <Icon name="arrow" size={16} />
      </a>
    </section>
  );
}
