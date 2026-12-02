/**
 * Section tag: an orange square with the section's number (or a plain marker) beside the label in a grey box,
 * as on the homepage's numbered sections.
 */
export function Tag({ label, num }: { label: string; num?: number }) {
  return (
    <span className="tag mono">
      <span className="tag__n" aria-hidden>{num !== undefined ? String(num).padStart(2, "0") : ""}</span>
      <span className="tag__l">{label}</span>
    </span>
  );
}

export default function SectionHead({
  label,
  title,
  lead,
  id,
  num,
  split = false,
}: {
  label: string;
  title: string;
  lead?: string;
  /** id of the h2, for a section labelled by its heading. */
  id?: string;
  /** Section number shown in the tag (homepage). */
  num?: number;
  /** Title on the left, the lead as a short uppercase note on the right (homepage rows). */
  split?: boolean;
}) {
  return (
    <div className={`shead${split ? " shead--split" : ""}`} data-reveal>
      <Tag label={label} num={num} />
      <h2 className="shead__title" id={id}>{title}</h2>
      {lead && <p className="shead__lead">{lead}</p>}
    </div>
  );
}
