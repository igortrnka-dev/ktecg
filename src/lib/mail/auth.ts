import type { MailConfig } from "./config";
import { microsoftAccessToken } from "./microsoft";

/** IMAP login: the password, or for Microsoft 365 an OAuth access token (imapflow then uses XOAUTH2). */
export async function imapAuth(config: MailConfig): Promise<{ user: string; pass: string } | { user: string; accessToken: string }> {
  if (config.provider === "microsoft") return { user: config.user, accessToken: await microsoftAccessToken() };
  return { user: config.user, pass: config.password };
}

/** SMTP login, the same way (nodemailer's OAuth2 type sends XOAUTH2 with the given token). */
export async function smtpAuth(config: MailConfig): Promise<{ user: string; pass: string } | { type: "OAuth2"; user: string; accessToken: string }> {
  if (config.provider === "microsoft") return { type: "OAuth2", user: config.user, accessToken: await microsoftAccessToken() };
  return { user: config.user, pass: config.password };
}
