/**
 * Shared input rules for sign-up and profile edits.
 *
 * Password policy (client testing workbook FT-001 / FT-006 / FT-008): 8 to 64
 * characters with an upper-case letter, a lower-case letter, a number and a
 * symbol. Existing members with older, shorter passwords can still sign in —
 * the rules apply when a password is set or changed.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

export const PASSWORD_RULES = [
  { key: "length", label: `${PASSWORD_MIN}–${PASSWORD_MAX} characters`, test: (p) => p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX },
  { key: "upper", label: "An upper-case letter", test: (p) => /\p{Lu}/u.test(p) },
  { key: "lower", label: "A lower-case letter", test: (p) => /\p{Ll}/u.test(p) },
  { key: "digit", label: "A number", test: (p) => /\d/.test(p) },
  { key: "symbol", label: "A symbol, e.g. ! @ # $ %", test: (p) => /[^\p{L}\p{N}\s]/u.test(p) },
  { key: "spaces", label: "No spaces at the start or end", test: (p) => p === p.trim() },
];

/** Every rule with whether `password` meets it. */
export const checkPassword = (password = "") =>
  PASSWORD_RULES.map((r) => ({ ...r, ok: r.test(String(password)) }));

/** First unmet rule as a sentence, or null when the password is acceptable. */
export function passwordProblem(password = "") {
  const miss = checkPassword(password).filter((r) => !r.ok);
  if (!miss.length) return null;
  return `Password needs: ${miss.map((r) => r.label.toLowerCase()).join(", ")}`;
}

/**
 * Full name (FT-035): letters in any language, spaces, apostrophes, hyphens and
 * full stops — so "José O'Neil-Smith Jr." passes and emoji or digits do not.
 */
const PERSON_NAME = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
export const isValidPersonName = (s) => PERSON_NAME.test(String(s ?? "").trim());

/** Display name: as a full name, plus digits and underscores. No emoji. */
const DISPLAY_NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}' ._-]*$/u;
export const isValidDisplayName = (s) => DISPLAY_NAME.test(String(s ?? "").trim());

export const NAME_HINT = "Use letters, spaces, apostrophes or hyphens only — no emoji or symbols.";
export const DISPLAY_NAME_HINT = "Use letters, numbers, spaces, apostrophes, hyphens or underscores — no emoji.";

export const normalizeEmail = (s) => String(s ?? "").trim().toLowerCase();
