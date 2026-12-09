/**
 * Sign-in lockout (client testing FT-031 / FT-115): 5 wrong passwords for one
 * email within 15 minutes locks that email out of this browser for 15 minutes.
 *
 * This is a browser-side guard only. Members are matched by filtering view 1699
 * on email + password, so the server counts nothing; a real lockout needs a
 * member-login SP that records failed attempts (see PENDING-BACKEND.md § 8).
 */
const KEY = "eh_login_attempts_v1";
export const MAX_ATTEMPTS = 5;
export const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;

const keyOf = (email) => String(email ?? "").trim().toLowerCase();

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* private mode — no lockout rather than a broken sign-in */
  }
}

/** Milliseconds left on a lock for this email, or 0. */
export function lockRemaining(email, now = Date.now()) {
  const rec = readAll()[keyOf(email)];
  return rec?.lockedUntil && rec.lockedUntil > now ? rec.lockedUntil - now : 0;
}

/** Record a wrong password. Returns attempts left before the lock (0 = now locked). */
export function recordFailure(email, now = Date.now()) {
  const k = keyOf(email);
  if (!k) return MAX_ATTEMPTS;
  const all = readAll();
  const fails = (all[k]?.fails || []).filter((t) => now - t < WINDOW_MS);
  fails.push(now);
  const locked = fails.length >= MAX_ATTEMPTS;
  all[k] = locked ? { fails: [], lockedUntil: now + LOCK_MS } : { fails };
  writeAll(all);
  return locked ? 0 : MAX_ATTEMPTS - fails.length;
}

/** A successful sign-in clears the count. */
export function clearFailures(email) {
  const all = readAll();
  delete all[keyOf(email)];
  writeAll(all);
}
