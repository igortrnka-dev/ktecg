import { db } from "../supabase/admin";
import { normAddress } from "../mail/parse";

/**
 * Stops all e-mails to this address for good: records the opt-out, stops what the campaigns have not sent yet and
 * notes it in the lead's history. Running it twice is harmless.
 */
export async function optOut(raw: string, source: "link" | "manual") {
  const email = normAddress(raw);
  if (!email.includes("@")) throw new Error("Invalid address");
  // Every campaign e-mail to the address, sent or not, to find its leads.
  const { data: pending } = await db().from("outreach_messages").select("lead_id").eq("to_email", email);
  const { data: existing } = await db().from("email_optouts").select("email").eq("email", email).maybeSingle();
  const leadId = (pending ?? [])[0]?.lead_id ?? null;
  if (!existing) {
    const { error } = await db().from("email_optouts").insert({ email, lead_id: leadId, source });
    if (error && error.code !== "23505") throw new Error(error.message);
  }
  const { error: stopError } = await db()
    .from("outreach_messages")
    .update({ status: "stopped", note: "Neodoslané: adresa sa odhlásila." })
    .eq("to_email", email)
    .in("status", ["draft", "queued"]);
  if (stopError) throw new Error(stopError.message);
  if (!existing) {
    for (const id of new Set((pending ?? []).map((p) => p.lead_id as string))) {
      await db().from("lead_events").insert({
        lead_id: id,
        type: "outreach",
        body: source === "link" ? `${email} sa odhlásil z e-mailov (odkaz v e-maile). Ďalšie e-maily na túto adresu sa neposielajú.` : `${email} pridaný medzi odhlásené adresy.`,
      });
    }
  }
}
