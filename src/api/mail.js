/**
 * Email through the tech23 mail trigger — the same endpoint and body the other
 * apps use (workshop fuel voucher, mobile ordering, website enquiry form):
 *
 *   POST https://devapi.tech23.net/mail/triggerMail
 *   { formatType: "html" | "TEXT", message, subject, to }
 *
 * Sent as HTML so the chart and table keep their layout.
 */
import { AUTH_TOKEN, SESSION_TOKEN } from "@/api/insights-api.js";

const MAIL_URL = "https://devapi.tech23.net/mail/triggerMail";

export const EMAIL_RE = /[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}/i;
export const isEmail = (s) => new RegExp(`^${EMAIL_RE.source}$`, "i").test(String(s ?? "").trim());

/**
 * Fire the mail trigger. The endpoint sends no useful response, so nothing is
 * checked: the request goes out and the caller just reports "email triggered".
 * Only a bad address is refused (before anything is sent).
 */
export function sendMail({ to, subject, html }) {
  if (!isEmail(to)) throw new Error("That email address doesn't look right.");
  fetch(MAIL_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "auth-token": AUTH_TOKEN, "session-token": SESSION_TOKEN },
    body: JSON.stringify({ formatType: "html", message: html, subject, to: to.trim() }),
  }).catch(() => {});
  return true;
}
