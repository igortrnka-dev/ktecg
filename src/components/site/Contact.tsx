import type { Dictionary } from "@/i18n";
import type { Locale } from "@/i18n/config";
import { ADDRESS, COMPANY_IDS, OFFICE_EMAIL, PEOPLE, roleIn, telHref } from "@/content/contact";
import Icon from "./Icon";
import InquiryForm from "./InquiryForm";
import Photo from "./Photo";

type Card = { name: string; role: string; phone?: string; email?: string };

/** An e-mail address that may wrap after the @, never inside the domain. */
function Address({ email }: { email: string }) {
  const [mailbox, domain] = email.split("@");
  return <>{mailbox}@<wbr />{domain}</>;
}

/** The contact page: "Contact us", the company address and contact cards on the left, a general form on the right. */
export default function Contact({ t, locale }: { t: Dictionary; locale: Locale }) {
  const c = t.contact;
  const cards: Card[] = PEOPLE.length
    ? PEOPLE.map((p) => ({ name: p.name, role: roleIn(p, locale), phone: p.phone, email: p.email }))
    : [{ name: t.footer.company, role: c.office, email: OFFICE_EMAIL }];

  return (
    <section className="contact enter enter--rise" id="contact">
      <div className="contact__bg" aria-hidden>
        <Photo slug="contact" fallback={null} />
      </div>
      <div className="contact__info">
        <span className="pill mono">{c.label}</span>
        <h1 className="contact__title">{c.title}</h1>

        {ADDRESS && (
          <address className="contact__place">
            <span className="tile__icon tile__icon--accent"><Icon name="pin" /></span>
            <span>
              <span className="mono faint">{c.addressLabel}</span>
              <span className="contact__lines">
                <strong>{t.footer.company}</strong>
                {ADDRESS.lines.map((line) => <span key={line}>{line}</span>)}
                <span>{c.country}</span>
                <span className="contact__ids mono faint">{COMPANY_IDS}</span>
              </span>
            </span>
          </address>
        )}

        <div className="contact__people">
          <span className="mono faint">{c.peopleLabel}</span>
          <ul className="vcards">
            {cards.map((p) => (
              <li key={p.name} className="vcard">
                <span className="vcard__avatar" aria-hidden><Icon name="user" /></span>
                <div className="vcard__body">
                  <strong className="vcard__name">{p.name}</strong>
                  <span className="vcard__role">{p.role}</span>
                  <dl className="vcard__links">
                    {p.phone && (
                      <div><dt>{c.phoneLabel}:</dt><dd><a href={telHref(p.phone)}>{p.phone}</a></dd></div>
                    )}
                    {p.email && (
                      <div><dt>{c.mailLabel}:</dt><dd><a href={`mailto:${p.email}`}><Address email={p.email} /></a></dd></div>
                    )}
                  </dl>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="contact__form">
        <InquiryForm t={c.form} locale={locale} />
      </div>
    </section>
  );
}
