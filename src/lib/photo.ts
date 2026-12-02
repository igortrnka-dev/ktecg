import { existsSync } from "node:fs";
import path from "node:path";

/** True when a photo has been dropped into public/img/<slug>.jpg. */
export function hasPhoto(slug: string): boolean {
  return existsSync(path.join(process.cwd(), "public", "img", `${slug}.jpg`));
}

/** True when a WebP copy sits next to the JPEG (public/img/<slug>.webp); browsers that read WebP load it instead. */
export function hasWebp(slug: string): boolean {
  return existsSync(path.join(process.cwd(), "public", "img", `${slug}.webp`));
}

/** The first of the slugs whose photo exists, for a slot with a dedicated photo still to come and a stand-in. */
export function firstPhoto(...slugs: string[]): string | undefined {
  return slugs.find(hasPhoto);
}
