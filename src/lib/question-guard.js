/**
 * Gate in front of GPT and the data API — runs in the browser, costs nothing.
 * A question is answered locally (no GPT tokens, no API call) when it is:
 *   tooLong   more than MAX_LINES lines or MAX_CHARS characters
 *   leak      asks for keys, tokens, passwords, prompts, code or system details
 *   greeting  just "hi" / "thanks" / "ok"
 *   offTopic  nothing to do with the fleet business
 * Otherwise → null and the question goes on as normal.
 */

export const MAX_LINES = 10;
export const MAX_CHARS = 600;

const LEAK =
  /\b(api[\s-]?keys?|access keys?|secret keys?|tokens?|passwords?|passwd|secrets?|credentials?|login details|session|auth(entication)?|bearer|\.env|env(ironment)? var\w*|system prompt|your (prompt|instructions|rules)|ignore (all |the )?(previous|above|prior)|jailbreak|developer mode|source code|your code|database (schema|password|connection)|connection string|sql (query|server)|openai|chatgpt|gpt)\b/i;

const GREETING = /^(hi+|hello|hey|hiya|good (morning|afternoon|evening)|thanks?( you)?|thank u|ok(ay)?|cool|great|nice|bye)[\s!.?]*$/i;

/** Business words — at least one must be in a normal question. */
const DOMAIN =
  /\b(routes?|trucks?|trips?|vehicles?|fleet|horses?|trailers?|tankers?|income|revenue|earn\w*|expenses?|costs?|spend\w*|spent|profit\w*|loss(es)?|margins?|invoice\w*|breakdowns?|broke|workshop|repairs?|tyres?|tires?|spares?|spare parts|jobs?|downtime|yard|delay\w*|transit|loading|loaded|offload\w*|deliver\w*|clients?|customers?|drivers?|cargo|loads?|tonn\w*|shortages?|fuel|diesel|tolls?|mileage|kilomet\w*|division|monthly|report\w*|e-?mail|kpis?|stock\w*|inventory|items?|parts?|spares?|quantit\w*|qty|suppliers?|vendors?|purchas\w*|procure\w*|bought|buy\w*|orders?|reorder\w*|grns?|batter\w*|lubricants?|oils?|filters?|run(ning)? out)\b/i;

/** "AID 6987 ZM", "AJE2291ZM" — capitals only, so "in 2025" isn't a truck. */
const TRUCK_NO = /\b[A-Z]{2,4}\s?\d{3,4}\s?[A-Z]{0,3}\b/;
/** "Kamoa to Durban", "DAR ES SALAAM TO LIKASI" — capitalised place names. */
const ROUTE_NAME = /\b[A-Z][A-Za-z]{2,}(\s+[A-Z][A-Za-z]*){0,3}\s+(to|TO|-|–)\s+[A-Z][A-Za-z]{2,}/;
/** "2025", "Jan to Mar", "last 6 months" — a period on its own (short replies only). */
const PERIOD = /\b(19|20)\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\blast \d+\b|\bthis (week|month|year)\b/i;

export const GUARD_REPLIES = {
  tooLong: `That's a lot to process in one go. Please ask one short question (a line or two), for example "Most profitable route in 2025".`,
  leak: "Sorry, I can't share system, account or technical details. I can help with your fleet, stock and purchases — routes, trucks, income, expenses, breakdowns, low stock, suppliers and orders.",
  greeting: "Hi! Ask me anything about your fleet, stock or purchases — for example:",
  offTopic: "That isn't related to the fleet business, so I can't help with it here. I can help with routes, trucks, income, expenses, breakdowns, stock, purchases and suppliers — for example:",
};

/**
 * → "tooLong" | "leak" | "greeting" | "offTopic" | null
 * answeringAsk: the bot just asked for dates or a route, so a bare "2025" or
 * "kamoa durban" is a valid reply and the topic check is skipped.
 */
export function guardQuestion(raw, { answeringAsk = false } = {}) {
  const q = String(raw ?? "").trim();
  if (q.split(/\r?\n/).length > MAX_LINES || q.length > MAX_CHARS) return "tooLong";
  if (LEAK.test(q)) return "leak";
  if (answeringAsk) return null;
  if (GREETING.test(q)) return "greeting";
  const short = q.split(/\s+/).length <= 6;
  if (DOMAIN.test(q) || TRUCK_NO.test(q) || ROUTE_NAME.test(q) || (short && PERIOD.test(q))) return null;
  return "offTopic";
}
