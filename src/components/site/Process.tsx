import type { Dictionary } from "@/i18n";
import Icon, { type IconName } from "./Icon";
import SectionHead from "./SectionHead";

/** Icons on the connector line under each step, in the order of `process.steps`. */
const stepIcons: IconName[] = ["mail", "gauge", "check", "wrench", "chart"];

/**
 * "Od dopytu k realizácii": the five steps of working with us as numbered columns joined by a dotted line that
 * draws itself when the row scrolls into view. On the homepage and the about page.
 */
export default function Process({ t, num }: { t: Dictionary; num?: number }) {
  return (
    <section className="block band band--paper" id="process">
      <SectionHead label={t.process.label} title={t.process.title} num={num} split />
      <ol className="steps" data-reveal>
        {t.process.steps.map((step, i) => (
          <li key={step} className="step" style={{ "--i": i } as React.CSSProperties}>
            <span className="step__num mono" aria-hidden>
              <span>.</span>
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="step__name mono">{step}</span>
            <span className="step__line" aria-hidden>
              <span className="step__node">
                <Icon name={stepIcons[i] ?? "check"} size={18} />
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
