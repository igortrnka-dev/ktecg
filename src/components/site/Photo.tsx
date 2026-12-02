import { hasPhoto, hasWebp } from "@/lib/photo";
import Art from "./Art";

/**
 * Image slot: shows public/img/<slug>.jpg when it exists, otherwise the CSS art
 * composition. Drop a photo in and it appears without code changes. A <slug>.webp next to it is served
 * to browsers that support WebP, with the JPEG as fallback.
 */
export default function Photo({
  slug,
  variant = 0,
  alt = "",
  fallback,
  eager = false,
}: {
  slug: string | undefined;
  variant?: number;
  alt?: string;
  fallback?: React.ReactNode;
  eager?: boolean;
}) {
  if (slug && hasPhoto(slug)) {
    return (
      <div className="photo">
        <picture>
          {hasWebp(slug) && <source srcSet={`/img/${slug}.webp`} type="image/webp" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/img/${slug}.jpg`}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            {...(eager ? { fetchPriority: "high" as const } : {})}
          />
        </picture>
        <div className="grain" />
      </div>
    );
  }
  return fallback === undefined ? <Art variant={variant} /> : fallback;
}
