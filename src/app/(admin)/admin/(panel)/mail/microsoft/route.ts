import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getAdmin } from "@/lib/auth";
import { mailConfig, mailSetup } from "@/lib/mail/config";
import { MailStepError, logText } from "@/lib/mail/errors";
import { MS_STATE_COOKIE, completeSignIn } from "@/lib/mail/microsoft";
import { microsoftRedirectUri, requestOrigin } from "@/lib/mail/origin";
import { testSmtp } from "@/lib/mail/smtp";
import { isRunning, readMailState, writeMailState } from "@/lib/mail/state";
import { syncMail, testMailbox } from "@/lib/mail/sync";

/*
 * Microsoft sends the browser back here after "Prihlásiť sa cez Microsoft". The code is traded for tokens, the
 * mailbox is tested over IMAP and SMTP, and the admin returns to Pošta with ?ms=<outcome>. Error texts are stored in
 * the mail state (shown on the Schránka card), so only a short key travels in the URL.
 */
export async function GET(request: Request) {
  const origin = await requestOrigin();
  const back = (outcome: string) => NextResponse.redirect(`${origin}/admin/mail?ms=${outcome}#mail-ms`, 303);
  if (!(await getAdmin())) return NextResponse.redirect(`${origin}/admin/login`, 303);

  const url = new URL(request.url);
  const jar = await cookies();
  const expected = jar.get(MS_STATE_COOKIE)?.value;
  jar.delete(MS_STATE_COOKIE);
  if (!expected || url.searchParams.get("state") !== expected) return back("state");

  const error = url.searchParams.get("error");
  if (error) {
    console.error("Microsoft sign-in returned:", error, url.searchParams.get("error_description")?.split("\r\n")[0]);
    return back(error === "access_denied" ? "denied" : "failed");
  }
  const code = url.searchParams.get("code");
  if (!code) return back("failed");

  const before = await mailSetup();
  const state = await readMailState();
  try {
    await completeSignIn(code, await microsoftRedirectUri());
  } catch (err) {
    console.error("Microsoft sign-in failed:", logText(err));
    if (!isRunning(state)) await writeMailState({ ...state, last_error: err instanceof MailStepError ? err.message : "Prihlásenie do Microsoft 365 zlyhalo." });
    return back("failed");
  }

  const config = await mailConfig();
  if (!config) return back("failed");
  const imap = await testMailbox(config);
  // Cursors of another server or mailbox do not fit this one; reading again skips what is already stored.
  const sameBox = before.source === "microsoft" && before.config?.user.toLowerCase() === config.user.toLowerCase();
  if (!isRunning(state)) await writeMailState({ ...state, last_error: imap.ok ? null : imap.error, folders: sameBox ? state.folders : {} });
  revalidatePath("/admin", "layout");
  if (!imap.ok) return back("imap");
  void syncMail();
  const smtp = await testSmtp(config);
  return back(smtp.ok ? "ok" : "nosmtp");
}
