import { NextResponse } from "next/server";
import { optOut } from "@/lib/outreach/optout";
import { pageTexts, verifyUnsubscribe } from "@/lib/outreach/footer";

/*
 * The unsubscribe link in campaign e-mails. GET shows a page with one button (so a mail scanner that opens links does
 * not unsubscribe anyone); POST unsubscribes: the button, and mail clients' one-click unsubscribe (RFC 8058).
 */

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(lang: string | null, body: string, status = 200) {
  const t = pageTexts(lang);
  const html = `<!doctype html><html lang="${escape(lang ?? "en")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(t.title)} · KTechnology</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0A0A0B;color:#f2f2f2;font:16px/1.5 system-ui,sans-serif}main{max-width:440px;margin:24px;padding:32px;border-radius:20px;background:#141415}h1{font-size:22px;margin:0 0 12px}button{margin-top:16px;padding:12px 22px;border:0;border-radius:999px;background:#FF4D2E;color:#fff;font:inherit;cursor:pointer}</style></head>
<body><main><h1>${escape(t.title)}</h1>${body}</main></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const lang = url.searchParams.get("l");
  const t = pageTexts(lang);
  const email = verifyUnsubscribe(url.searchParams.get("e"), url.searchParams.get("t"));
  if (!email) return page(lang, `<p>${escape(t.bad)}</p>`, 400);
  return page(lang, `<p>${escape(t.ask)} <strong>${escape(email)}</strong>?</p><form method="post"><button type="submit">${escape(t.button)}</button></form>`);
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const lang = url.searchParams.get("l");
  const t = pageTexts(lang);
  const email = verifyUnsubscribe(url.searchParams.get("e"), url.searchParams.get("t"));
  if (!email) return page(lang, `<p>${escape(t.bad)}</p>`, 400);
  try {
    await optOut(email, "link");
  } catch (err) {
    console.error("Unsubscribe failed:", err instanceof Error ? err.message : err);
    return page(lang, `<p>Error. Please reply to our e-mail with "unsubscribe".</p>`, 500);
  }
  return page(lang, `<p>${escape(t.done)}</p>`);
}
