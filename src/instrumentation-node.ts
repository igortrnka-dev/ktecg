import { supabaseConfigured } from "./lib/supabase/config";
import { isDemo } from "./lib/demo/mode";
import { resumeWriting } from "./lib/outreach/campaigns";
import { sendDue } from "./lib/outreach/send";

const g = globalThis as unknown as { __ktOutreachTimer?: ReturnType<typeof setInterval> };

/** Every 3 minutes: the sender itself keeps to the switch, the daily limit and the sending hours. */
export function startOutreachTimer() {
  if (g.__ktOutreachTimer) return;
  const tick = async () => {
    try {
      if (!supabaseConfigured() && !isDemo()) return;
      await sendDue();
    } catch (err) {
      console.error("Outreach timer:", err instanceof Error ? err.message : err);
    }
  };
  g.__ktOutreachTimer = setInterval(tick, 3 * 60 * 1000);
  setTimeout(tick, 60 * 1000);
  // Campaigns whose writing a restart cut off go on; after a pause, so the old server of a deploy has stopped.
  setTimeout(() => {
    if (!supabaseConfigured() && !isDemo()) return;
    resumeWriting().catch((err) => console.error("Outreach resume:", err instanceof Error ? err.message : err));
  }, 3 * 60 * 1000);
}
