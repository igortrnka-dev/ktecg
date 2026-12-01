import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { isDemo } from "../demo/mode";

/*
 * Encrypts the mailbox password before it is stored in Supabase (AES-256-GCM). The key comes from MAIL_ENCRYPTION_KEY
 * when it is set, otherwise it is derived from SUPABASE_SERVICE_ROLE_KEY, so a copy of the database alone (backup,
 * export) never reveals the password. Changing that key makes the stored password unreadable: the admin then asks for
 * it again.
 */

const VERSION = "v1";

function key(): Buffer {
  const secret = process.env.MAIL_ENCRYPTION_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || (isDemo() ? "ktechnology-demo" : "");
  if (!secret) throw new Error("No key to encrypt the mailbox password (MAIL_ENCRYPTION_KEY / SUPABASE_SERVICE_ROLE_KEY).");
  return Buffer.from(hkdfSync("sha256", secret, "ktechnology", "mailbox-password", 32));
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** The plain text, or null when the value is damaged or was encrypted with another key. */
export function decryptSecret(stored: string): string | null {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== VERSION || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
