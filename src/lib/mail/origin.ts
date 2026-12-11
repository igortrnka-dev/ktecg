import { headers } from "next/headers";
import { MS_CALLBACK_PATH } from "./microsoft";

/** The address the admin is opened at (Render sits behind a proxy, so the forwarded headers win). */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host")?.split(",")[0].trim() || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** The redirect URI to register in Microsoft Entra; the same one is sent with the sign-in and the code exchange. */
export async function microsoftRedirectUri(): Promise<string> {
  return `${await requestOrigin()}${MS_CALLBACK_PATH}`;
}
