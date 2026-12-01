/**
 * Runs once when the server starts. The e-mail campaigns send from a timer in the long-running Node server on Render
 * (see instrumentation-node.ts), so they need no paid cron job; the mail cron calls the sender too, as a backup.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startOutreachTimer } = await import("./instrumentation-node");
    startOutreachTimer();
  }
}
