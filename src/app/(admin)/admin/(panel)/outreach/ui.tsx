const CAMPAIGN: Record<string, [label: string, tone: string]> = {
  generating: ["Claude píše", "chip--run-running"],
  review: ["Čaká na schválenie", "chip--warn"],
  sending: ["Odosiela sa", "chip--ok"],
  paused: ["Pozastavená", "chip--plain"],
  done: ["Dokončená", "chip--run-done"],
  failed: ["Chyba", "chip--bad"],
};

export function OutreachStatus({ status }: { status: string }) {
  const [label, tone] = CAMPAIGN[status] ?? [status, ""];
  return <span className={`chip ${tone}`}>{label}</span>;
}

const MESSAGE: Record<string, [label: string, tone: string]> = {
  draft: ["Návrh", "chip--plain"],
  queued: ["Čaká na odoslanie", "chip--info"],
  sending: ["Odosiela sa", "chip--run-running"],
  sent: ["Odoslaný", "chip--ok"],
  skipped: ["Vynechaný", "chip--plain"],
  stopped: ["Zastavený", "chip--warn"],
  failed: ["Neodoslaný", "chip--bad"],
};

export function MessageStatus({ status }: { status: string }) {
  const [label, tone] = MESSAGE[status] ?? [status, ""];
  return <span className={`chip ${tone}`}>{label}</span>;
}
