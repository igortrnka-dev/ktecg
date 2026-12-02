"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Silent looping clip laid over the hero photo. The photo underneath stays the poster and fallback:
 * the video is only attached after hydration, and never for visitors who ask for reduced motion or
 * data saving, so they keep the still photo and download nothing extra. It fades in once it plays.
 */
export default function HeroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const update = () => setEnabled(!motion.matches && !conn?.saveData);
    update();
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (!enabled || !v) return;
    v.muted = true;
    v.play().catch(() => {});
  }, [enabled]);

  if (!enabled) return null;
  return (
    <video
      ref={ref}
      className={`hero__video${playing ? " is-on" : ""}`}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      poster="/img/hero.jpg"
      aria-hidden
      tabIndex={-1}
      onPlaying={() => setPlaying(true)}
    >
      <source src="/video/hero.webm" type="video/webm" />
      <source src="/video/hero.mp4" type="video/mp4" />
    </video>
  );
}
