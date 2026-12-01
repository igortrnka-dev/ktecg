import { supabaseConfigured } from "./lib/supabase/config";
import { isDemo } from "./lib/demo/mode";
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
}
