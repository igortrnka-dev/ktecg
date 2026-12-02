"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A figure such as "8" or "200+" that counts up from zero the first time it scrolls into view. The full value is
 * rendered on the server and for screen readers; without JS, or with reduced motion, it simply stays as it is.
 */
export default function CountUp({ value }: { value: string }) {
  const match = /^(\D*)(\d+)(.*)$/.exec(value);
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);

  useEffect(() => {
    const el = ref.current;
    if (!match || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const [, pre, digits, post] = match;
    const target = Number(digits);
    let frame = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / 1400);
          const eased = 1 - Math.pow(1 - p, 4);
          setShown(`${pre}${Math.round(target * eased)}${post}`);
          if (p < 1) frame = requestAnimationFrame(tick);
        };
        setShown(`${pre}0${post}`);
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <span ref={ref} className="countup">
      <span aria-hidden>{shown}</span>
      <span className="sr-only">{value}</span>
    </span>
  );
}
