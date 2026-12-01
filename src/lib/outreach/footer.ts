import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { isDemo } from "../demo/mode";
import { siteUrl, type OutreachSettings } from "./settings";

/*
 * What every campaign e-mail ends with: the signature, then a short B2B notice in the e-mail's language (why the
 * company gets it, where the address came from, how to opt out with one click) and who sends it. The unsubscribe
 * link carries the address and a signature, so nobody can opt out someone else's address.
 */

/** Languages the footer and the unsubscribe page are written in; others get English. */
export const LANGUAGES = ["en", "de", "fr", "sv", "nb", "fi", "da", "nl", "it", "sk", "cs", "pl"] as const;
export type FooterLanguage = (typeof LANGUAGES)[number];

type Texts = { notice: string; unsubscribe: string; page: { title: string; ask: string; button: string; done: string; bad: string } };

const T: Record<FooterLanguage, Texts> = {
  en: {
    notice: "You are receiving this one-off business e-mail because your company's contact details are publicly available and our services may be relevant to you.",
    unsubscribe: "If you do not wish to hear from us again, click here",
    page: { title: "Unsubscribe", ask: "Stop e-mails from us to", button: "Unsubscribe", done: "Done. We will not e-mail this address again.", bad: "This link is not valid." },
  },
  de: {
    notice: "Sie erhalten diese einmalige geschäftliche E-Mail, weil die Kontaktdaten Ihres Unternehmens öffentlich zugänglich sind und unsere Leistungen für Sie relevant sein können.",
    unsubscribe: "Wenn Sie keine weiteren E-Mails von uns wünschen, klicken Sie hier",
    page: { title: "Abmelden", ask: "Keine E-Mails mehr von uns an", button: "Abmelden", done: "Erledigt. Wir schreiben diese Adresse nicht mehr an.", bad: "Dieser Link ist ungültig." },
  },
  fr: {
    notice: "Vous recevez cet e-mail professionnel ponctuel car les coordonnées de votre entreprise sont publiques et nos services peuvent vous intéresser.",
    unsubscribe: "Si vous ne souhaitez plus recevoir d'e-mails de notre part, cliquez ici",
    page: { title: "Désinscription", ask: "Ne plus envoyer d'e-mails à", button: "Se désinscrire", done: "C'est fait. Nous n'écrirons plus à cette adresse.", bad: "Ce lien n'est pas valide." },
  },
  sv: {
    notice: "Du får detta enstaka affärsmejl eftersom ditt företags kontaktuppgifter är offentliga och våra tjänster kan vara relevanta för er.",
    unsubscribe: "Om du inte vill få fler mejl från oss, klicka här",
    page: { title: "Avregistrera", ask: "Inga fler mejl från oss till", button: "Avregistrera", done: "Klart. Vi mejlar inte den här adressen igen.", bad: "Länken är ogiltig." },
  },
  nb: {
    notice: "Du mottar denne enkeltstående forretningseposten fordi bedriftens kontaktinformasjon er offentlig tilgjengelig og tjenestene våre kan være relevante for dere.",
    unsubscribe: "Hvis du ikke ønsker flere e-poster fra oss, klikk her",
    page: { title: "Avmelding", ask: "Ingen flere e-poster fra oss til", button: "Meld av", done: "Ferdig. Vi sender ikke flere e-poster til denne adressen.", bad: "Lenken er ugyldig." },
  },
  fi: {
    notice: "Saat tämän kertaluonteisen yrityssähköpostin, koska yrityksenne yhteystiedot ovat julkisesti saatavilla ja palvelumme voivat olla teille ajankohtaisia.",
    unsubscribe: "Jos et halua enää viestejä meiltä, napsauta tästä",
    page: { title: "Peru tilaus", ask: "Ei enää sähköposteja meiltä osoitteeseen", button: "Peru", done: "Valmis. Emme kirjoita tähän osoitteeseen enää.", bad: "Linkki ei ole kelvollinen." },
  },
  da: {
    notice: "Du modtager denne enkeltstående forretningsmail, fordi din virksomheds kontaktoplysninger er offentligt tilgængelige, og vores ydelser kan være relevante for jer.",
    unsubscribe: "Hvis du ikke ønsker flere mails fra os, klik her",
    page: { title: "Afmeld", ask: "Ingen flere mails fra os til", button: "Afmeld", done: "Færdig. Vi skriver ikke til denne adresse igen.", bad: "Linket er ugyldigt." },
  },
  nl: {
    notice: "U ontvangt deze eenmalige zakelijke e-mail omdat de contactgegevens van uw bedrijf openbaar zijn en onze diensten relevant voor u kunnen zijn.",
    unsubscribe: "Wilt u geen e-mails meer van ons ontvangen, klik dan hier",
    page: { title: "Afmelden", ask: "Geen e-mails meer van ons naar", button: "Afmelden", done: "Gedaan. We mailen dit adres niet meer.", bad: "Deze link is ongeldig." },
  },
  it: {
    notice: "Ricevete questa e-mail commerciale una tantum perché i recapiti della vostra azienda sono pubblici e i nostri servizi potrebbero interessarvi.",
    unsubscribe: "Se non desiderate ricevere altre e-mail da noi, cliccate qui",
    page: { title: "Disiscrizione", ask: "Non inviare più e-mail a", button: "Disiscriviti", done: "Fatto. Non scriveremo più a questo indirizzo.", bad: "Questo link non è valido." },
  },
  sk: {
    notice: "Tento jednorazový obchodný e-mail dostávate, pretože kontaktné údaje vašej firmy sú verejne dostupné a naše služby pre vás môžu byť zaujímavé.",
    unsubscribe: "Ak si neželáte ďalšie e-maily od nás, kliknite sem",
    page: { title: "Odhlásenie", ask: "Už neposielať e-maily na", button: "Odhlásiť", done: "Hotovo. Na túto adresu už nebudeme písať.", bad: "Tento odkaz nie je platný." },
  },
  cs: {
    notice: "Tento jednorázový obchodní e-mail dostáváte, protože kontaktní údaje vaší firmy jsou veřejně dostupné a naše služby pro vás mohou být zajímavé.",
    unsubscribe: "Pokud si nepřejete další e-maily od nás, klikněte sem",
    page: { title: "Odhlášení", ask: "Už neposílat e-maily na", button: "Odhlásit", done: "Hotovo. Na tuto adresu už nebudeme psát.", bad: "Tento odkaz není platný." },
  },
  pl: {
    notice: "Otrzymują Państwo ten jednorazowy e-mail biznesowy, ponieważ dane kontaktowe Państwa firmy są publicznie dostępne, a nasze usługi mogą być dla Państwa interesujące.",
    unsubscribe: "Jeśli nie chcą Państwo otrzymywać od nas wiadomości, proszę kliknąć tutaj",
    page: { title: "Wypisanie", ask: "Nie wysyłać więcej e-maili na", button: "Wypisz", done: "Gotowe. Nie będziemy już pisać na ten adres.", bad: "Ten link jest nieprawidłowy." },
  },
};

/** "de-AT", "DE", "no" → a footer language; anything unknown → English. */
export function footerLanguage(code?: string | null): FooterLanguage {
  const c = (code ?? "").trim().toLowerCase().slice(0, 2);
  const mapped = c === "no" || c === "nn" ? "nb" : c;
  return (LANGUAGES as readonly string[]).includes(mapped) ? (mapped as FooterLanguage) : "en";
}

export const pageTexts = (lang?: string | null) => T[footerLanguage(lang)].page;

function key(): Buffer {
  const secret = process.env.MAIL_ENCRYPTION_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || (isDemo() ? "ktechnology-demo" : "");
  if (!secret) throw new Error("No key to sign unsubscribe links (MAIL_ENCRYPTION_KEY / SUPABASE_SERVICE_ROLE_KEY).");
  return Buffer.from(hkdfSync("sha256", secret, "ktechnology", "unsubscribe-link", 32));
}

const sign = (email: string) => createHmac("sha256", key()).update(email.trim().toLowerCase()).digest("base64url").slice(0, 32);

/** The one-click unsubscribe link for this address, or null when the site address is not set. */
export function unsubscribeUrl(email: string, lang?: string | null): string | null {
  const base = siteUrl();
  if (!base) return null;
  const e = Buffer.from(email.trim().toLowerCase()).toString("base64url");
  return `${base}/api/unsubscribe?e=${e}&t=${sign(email)}&l=${footerLanguage(lang)}`;
}

/** The address of a valid link, else null. */
export function verifyUnsubscribe(e: string | null, t: string | null): string | null {
  if (!e || !t) return null;
  let email: string;
  try {
    email = Buffer.from(e, "base64url").toString("utf8").trim().toLowerCase();
  } catch {
    return null;
  }
  if (!email.includes("@") || email.length > 320) return null;
  const expected = Buffer.from(sign(email));
  const given = Buffer.from(t);
  return expected.length === given.length && timingSafeEqual(expected, given) ? email : null;
}

/** The signature block under the text Claude wrote. */
/** The signature lines: name, job title, company, phone, website and the free line. */
function signatureLines(s: OutreachSettings): { name: string; rest: string[] } {
  return { name: s.sender_name, rest: [s.sender_title, s.company_name, s.phone, s.website, s.signature_extra].filter(Boolean) };
}

export function signature(s: OutreachSettings): string {
  const { name, rest } = signatureLines(s);
  return [name, ...rest].filter(Boolean).join("\n");
}

/** The B2B notice and the sender's identity, below a separator. */
export function legalFooter(s: OutreachSettings, lang: string | null | undefined, unsubscribe: string | null): string {
  const t = T[footerLanguage(lang)];
  const who = [s.company_name, s.address, s.reg_no].filter(Boolean).join(", ");
  return ["--", t.notice, unsubscribe ? `${t.unsubscribe}: ${unsubscribe}` : "", who].filter(Boolean).join("\n");
}

/** The full plain text of an e-mail as it goes out. */
export function fullText(body: string, s: OutreachSettings, lang: string | null | undefined, unsubscribe: string | null): string {
  return `${body.trim()}\n\n${signature(s)}\n\n${legalFooter(s, lang, unsubscribe)}\n`;
}

/* The HTML version: the same text, plus the logo in the signature. Kept plain (no web fonts, no remote images). */

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Escaped text with links made clickable and line breaks kept. */
function rich(text: string): string {
  return esc(text)
    .replace(/\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g, (url) => `<a href="${url}" style="color:#1a56db">${url}</a>`)
    .replace(/\n/g, "<br>");
}

const webHref = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);

export type SignatureLogo = { src: string; width: number; height: number };

/** The signature as HTML; `logo.src` is "cid:…" in an e-mail and a data URL in the admin preview. */
export function signatureHtml(s: OutreachSettings, logo: SignatureLogo | null): string {
  const { name, rest } = signatureLines(s);
  const lines = [
    name ? `<strong style="font-size:15px;color:#111">${esc(name)}</strong>` : "",
    ...rest.map((line) =>
      line === s.website
        ? `<a href="${esc(webHref(line))}" style="color:#1a56db;text-decoration:none">${esc(line)}</a>`
        : line === s.phone
          ? `<a href="tel:${esc(line.replace(/[^+\d]/g, ""))}" style="color:#444;text-decoration:none">${esc(line)}</a>`
          : esc(line),
    ),
  ].filter(Boolean);
  const text = `<td style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#444;vertical-align:middle">${lines.join("<br>")}</td>`;
  if (!logo) return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${text}</tr></table>`;
  const img = `<td style="vertical-align:middle;padding-right:14px;border-right:2px solid #e5e7eb"><img src="${esc(logo.src)}" width="${logo.width}" height="${logo.height}" alt="${esc(s.company_name || "logo")}" style="display:block;border:0;width:${logo.width}px;height:${logo.height}px"></td><td style="width:14px"></td>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${img}${text}</tr></table>`;
}

/** The small grey notice under the signature. */
export function legalFooterHtml(s: OutreachSettings, lang: string | null | undefined, unsubscribe: string | null): string {
  const t = T[footerLanguage(lang)];
  const who = [s.company_name, s.address, s.reg_no].filter(Boolean).join(", ");
  const link = unsubscribe ? `<br><a href="${esc(unsubscribe)}" style="color:#888">${esc(t.unsubscribe)}</a>` : "";
  return `<p style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.5;color:#888;margin:24px 0 0;border-top:1px solid #e5e7eb;padding-top:10px">${esc(t.notice)}${link}${who ? `<br>${esc(who)}` : ""}</p>`;
}

/** The full HTML of an e-mail as it goes out. */
export function fullHtml(body: string, s: OutreachSettings, lang: string | null | undefined, unsubscribe: string | null, logo: SignatureLogo | null): string {
  const paragraphs = body
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p style="margin:0 0 14px">${rich(p.trim())}</p>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0"><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222;max-width:640px">${paragraphs}<div style="margin-top:18px">${signatureHtml(s, logo)}</div>${legalFooterHtml(s, lang, unsubscribe)}</div></body></html>`;
}
