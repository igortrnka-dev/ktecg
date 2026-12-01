import { db } from "../supabase/admin";

/*
 * The logo under the campaign e-mails, uploaded in the admin (E-mailové kampane → Nastavenie odosielania) and kept
 * in settings under 'outreach_logo' as base64. It goes out inside each e-mail as an inline image (CID), so mail
 * clients show it without loading anything from the web.
 */

export type OutreachLogo = { mime: string; data: string; width: number; height: number };

const KEY = "outreach_logo";
export const MAX_LOGO_BYTES = 300 * 1024;
/** How tall the logo is shown in the signature; the width follows, up to MAX_WIDTH. */
const SHOW_HEIGHT = 56;
const MAX_WIDTH = 220;

/** The image type from its first bytes (the browser's claim is not trusted); SVG is not allowed. */
function sniff(b: Buffer): string | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 6 && (b.subarray(0, 6).toString("ascii") === "GIF87a" || b.subarray(0, 6).toString("ascii") === "GIF89a")) return "image/gif";
  return null;
}

/** Pixel size of a PNG, GIF or JPEG, or null when it cannot be read. */
export function imageSize(b: Buffer, mime: string): { width: number; height: number } | null {
  try {
    if (mime === "image/png") return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (mime === "image/gif") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  } catch {
    // Truncated file.
  }
  return null;
}

/** Checks an uploaded file and turns it into a logo, or returns the reason (Slovak) why not. */
export function parseLogo(b: Buffer): OutreachLogo | string {
  if (!b.length) return "Súbor s logom je prázdny.";
  if (b.length > MAX_LOGO_BYTES) return "Logo je väčšie ako 300 kB. Zmenšite ho (na e-mail stačí šírka okolo 400 px).";
  const mime = sniff(b);
  if (!mime) return "Logo musí byť obrázok PNG, JPG alebo GIF.";
  const size = imageSize(b, mime);
  if (!size || !size.width || !size.height) return "Obrázok sa nepodarilo prečítať. Skúste ho uložiť znova ako PNG.";
  return { mime, data: b.toString("base64"), ...size };
}

/** The size the logo is shown at in the signature. */
export function shownSize(logo: OutreachLogo): { width: number; height: number } {
  let height = Math.min(SHOW_HEIGHT, logo.height);
  let width = Math.round((logo.width * height) / logo.height);
  if (width > MAX_WIDTH) {
    width = MAX_WIDTH;
    height = Math.max(1, Math.round((logo.height * width) / logo.width));
  }
  return { width, height };
}

export const logoDataUrl = (logo: OutreachLogo) => `data:${logo.mime};base64,${logo.data}`;

export async function readLogo(): Promise<OutreachLogo | null> {
  const { data, error } = await db().from("settings").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const v = data?.value as Partial<OutreachLogo> | null | undefined;
  return v && typeof v.data === "string" && v.data && typeof v.mime === "string" && v.width && v.height
    ? { mime: v.mime, data: v.data, width: Number(v.width), height: Number(v.height) }
    : null;
}

export async function writeLogo(logo: OutreachLogo | null) {
  const { error } = logo
    ? await db().from("settings").upsert({ key: KEY, value: logo, updated_at: new Date().toISOString() })
    : await db().from("settings").delete().eq("key", KEY);
  if (error) throw new Error(error.message);
}
