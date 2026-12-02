"use client";

import { Children, useState } from "react";

/**
 * Shows one of its children at a time with previous / next buttons and a counter ("01 / 03"). The slides are
 * rendered on the server; the others stay in the page, hidden, so the first one works without JS.
 */
export default function Slider({
  prev,
  next,
  label,
  children,
}: {
  prev: string;
  next: string;
  label: string;
  children: React.ReactNode;
}) {
  const slides = Children.toArray(children);
  const [i, setI] = useState(0);
  const count = slides.length;
  const go = (d: number) => setI((n) => (n + d + count) % count);
  const pad = (n: number) => String(n).padStart(2, "0");

  return (
    <div className="slider" role="region" aria-roledescription="carousel" aria-label={label}>
      {count > 1 && (
        <div className="slider__nav">
          <span className="slider__count mono" aria-live="polite">
            {pad(i + 1)} / {pad(count)}
          </span>
          <button type="button" className="slider__btn" aria-label={prev} onClick={() => go(-1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
          </button>
          <button type="button" className="slider__btn slider__btn--next" aria-label={next} onClick={() => go(1)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      )}
      {slides.map((slide, n) => (
        <div
          key={n}
          className={`slider__slide${n === i ? " is-on" : ""}`}
          role="group"
          aria-roledescription="slide"
          aria-label={`${pad(n + 1)} / ${pad(count)}`}
          hidden={n !== i}
        >
          {slide}
        </div>
      ))}
    </div>
  );
}
