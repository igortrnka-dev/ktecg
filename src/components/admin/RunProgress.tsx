"use client";

import { useEffect, useState } from "react";

/** "4:07" or "1:02:15" */
function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * Live progress of a running market analysis: a ticking timer since the start, a spinner, the phase and a bar
 * that fills with the web searches done so far (the page refreshes the counts every few seconds).
 */
export default function RunProgress({ startedAt, searches, maxSearches, writing }: {
  startedAt: string;
  searches: number;
  maxSearches: number;
  writing: boolean;
}) {
  // Null until mounted, so the server and the browser render the same first frame.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const elapsed = now === null ? null : (now - Date.parse(startedAt)) / 1000;
  const long = elapsed !== null && elapsed > 20 * 60;
  const pct = writing ? 100 : Math.min(95, Math.round((Math.min(searches, maxSearches) / maxSearches) * 100));

  return (
    <div className="runprog" role="status" aria-live="polite">
      <div className="runprog__top">
        <span className="spinner" aria-hidden />
        <div className="runprog__text">
          <strong>
            {writing
              ? "Krok 2 z 2: Claude píše analýzu zo zistení"
              : searches === 0
                ? "Krok 1 z 2: Claude začína prieskum na webe"
                : `Krok 1 z 2: prieskum na webe – ${searches} z max. ${maxSearches} vyhľadávaní`}
          </strong>
          <span className="muted small">
            Zvyčajne 5–15 minút. Stránka sa obnovuje sama, môžete ju aj zavrieť – analýza beží ďalej.
          </span>
        </div>
        <span className="runprog__clock mono" title="Čas od spustenia">{elapsed === null ? "–:––" : clock(elapsed)}</span>
      </div>
      <div className={`runprog__bar ${writing ? "is-writing" : ""}`} aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </div>
      {long && (
        <p className="small error">
          Beží to dlhšie ako zvyčajne. Ak sa do hodiny od spustenia nedokončí, analýza sa sama označí ako prerušená a dá sa spustiť znova.
        </p>
      )}
    </div>
  );
}
