import { callSp, getView } from "./http.js";
import { CHAT_TYPE, SPS, VIEWS } from "./config.js";
import { decodeChat, encodeChat, peekChat } from "@/lib/chat-codec.js";
import { hasId } from "@/lib/utils.js";

/**
 * Chat — view 1985 (read) + SP 1986 (save). Verified live 2026-12-08:
 * SP 1986 answers 201 `{"message":"Document Saved"}` with the six declared
 * keys (incl. SUCCESS_STATUS / ERROR_STATUS), and the row reads back on 1985
 * byte-for-byte.
 *
 * View 1985 has only four columns — OT_CHAT_FROM, OT_CHAT_TO,
 * OT_CHAT_CHAT_INFORMATION, OT_CHAT_TYPE — all filterable, no id and no date.
 * The message id, sent time and reply-to live inside the packed
 * CHAT_INFORMATION (lib/chat-codec.js), which starts with the fixed-width sent
 * time — so sorting on that column DESC is newest-first, and a thread is read
 * from the server one page (20 messages) at a time.
 *
 * Every message is a new row (append-only); there is no edit or delete SP.
 */

/** Messages per page in a thread — older pages load when the user scrolls up. */
export const THREAD_PAGE = 20;
/** Rows per page when building the conversation list. */
export const INBOX_PAGE = 100;

const NEWEST_FIRST = { orderBy: "OT_CHAT_CHAT_INFORMATION", sortDir: "DESC" };

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Seek id from a REQUEST:<id> type, else null. */
export function requestIdOf(type) {
  const t = String(type || "");
  if (!t.startsWith(CHAT_TYPE.REQUEST_PREFIX)) return null;
  const id = Number(t.slice(CHAT_TYPE.REQUEST_PREFIX.length));
  return Number.isFinite(id) && id > 0 ? id : null;
}

export const chatTypeFor = (seekId) =>
  hasId(seekId) && Number(seekId) > 0 ? CHAT_TYPE.forRequest(seekId) : CHAT_TYPE.NORMAL;

const typeOf = (row) => String(row.OT_CHAT_TYPE || "").trim() || CHAT_TYPE.NORMAL;

/** One view row → a full message (unpacks the body). */
async function normalizeChat(row) {
  const from = num(row.OT_CHAT_FROM);
  const d = await decodeChat(row.OT_CHAT_CHAT_INFORMATION);
  const type = typeOf(row);
  return {
    id: d.id || `${from}-${d.at ?? "x"}-${String(row.OT_CHAT_CHAT_INFORMATION).length}`,
    from,
    to: num(row.OT_CHAT_TO),
    type,
    seekId: requestIdOf(type),
    text: d.text,
    at: d.at,
    replyTo: d.replyTo,
  };
}

export const byTime = (a, b) => (a.at ?? 0) - (b.at ?? 0);

/**
 * One page of a thread, newest page first (page 1 = the latest 20).
 * Both directions in ONE query: (FROM a|b) AND (TO a|b) AND TYPE — self-chat
 * can't exist (sendChat refuses it), so that is exactly a↔b.
 * @returns {{ messages: object[] (oldest first), hasMore: boolean }}
 */
export async function listThreadPage({ me, other, type = CHAT_TYPE.NORMAL, page = 1 }) {
  if (!hasId(me) || !hasId(other)) return { messages: [], hasMore: false };
  const res = await getView(VIEWS.CHAT, {
    page,
    pagesize: THREAD_PAGE,
    ...NEWEST_FIRST,
    filters: { OT_CHAT_TYPE: type },
    orGroups: [
      [
        { column: "OT_CHAT_FROM", value: me },
        { column: "OT_CHAT_FROM", value: other },
      ],
      [
        { column: "OT_CHAT_TO", value: me },
        { column: "OT_CHAT_TO", value: other },
      ],
    ],
  });
  const messages = (await Promise.all(res.data.map(normalizeChat))).sort(byTime);
  return { messages, hasMore: page < (res.totalPages || 0) };
}

/**
 * One page of the member's conversation list, built from their newest
 * messages (FROM me OR TO me). Only the last message of each conversation is
 * unpacked; the rest are read by their time header alone.
 * @returns {{ conversations: object[], hasMore: boolean }}
 */
export async function listConversationsPage(me, page = 1) {
  if (!hasId(me)) return { conversations: [], hasMore: false };
  const res = await getView(VIEWS.CHAT, {
    page,
    pagesize: INBOX_PAGE,
    ...NEWEST_FIRST,
    orGroups: [
      [
        { column: "OT_CHAT_FROM", value: me },
        { column: "OT_CHAT_TO", value: me },
      ],
    ],
  });

  const map = new Map();
  for (const row of res.data) {
    const from = num(row.OT_CHAT_FROM);
    const to = num(row.OT_CHAT_TO);
    const otherId = from === Number(me) ? to : from;
    const type = typeOf(row);
    const key = `${otherId}|${type}`;
    const at = peekChat(row.OT_CHAT_CHAT_INFORMATION).at ?? 0;
    const cur = map.get(key);
    const theirs = from !== Number(me) ? [at] : [];
    if (!cur) {
      map.set(key, { key, otherId, type, seekId: requestIdOf(type), lastRow: row, lastAt: at, theirTimes: theirs });
    } else {
      cur.theirTimes.push(...theirs);
      if (at > cur.lastAt) Object.assign(cur, { lastRow: row, lastAt: at });
    }
  }

  const conversations = await Promise.all(
    [...map.values()].map(async (c) => ({
      key: c.key,
      otherId: c.otherId,
      type: c.type,
      seekId: c.seekId,
      theirTimes: c.theirTimes,
      last: await normalizeChat(c.lastRow),
    })),
  );
  conversations.sort((a, b) => byTime(b.last, a.last));
  return { conversations, hasMore: page < (res.totalPages || 0) };
}

/** Merge conversation pages — a conversation seen on two pages keeps its newest message. */
export function mergeConversations(lists) {
  const map = new Map();
  for (const list of lists) {
    for (const c of list) {
      const cur = map.get(c.key);
      if (!cur) map.set(c.key, { ...c, theirTimes: [...c.theirTimes] });
      else {
        cur.theirTimes.push(...c.theirTimes);
        if (byTime(c.last, cur.last) > 0) cur.last = c.last;
      }
    }
  }
  return [...map.values()].sort((a, b) => byTime(b.last, a.last));
}

/** Longest message accepted — VARCHAR(MAX) holds far more, this keeps rows sane. */
export const MAX_CHAT_LENGTH = 4000;

/**
 * SP 1986 — save one message. Returns the message as the app will read it
 * back, so the thread can show it straight away.
 */
export async function sendChat({ from, to, type = CHAT_TYPE.NORMAL, text, replyTo = null }) {
  if (!hasId(from) || !hasId(to)) throw new Error("A message needs both a sender and a recipient.");
  if (Number(from) === Number(to)) throw new Error("You can't message yourself.");
  const body = String(text ?? "").trim();
  if (!body) throw new Error("Type a message first.");
  if (body.length > MAX_CHAT_LENGTH) {
    throw new Error(`Messages can be up to ${MAX_CHAT_LENGTH} characters.`);
  }
  if (String(type).length > 50) throw new Error("Conversation type is too long.");

  const info = await encodeChat({ from: Number(from), text: body, at: Date.now(), replyTo });
  await callSp(SPS.SAVE_CHAT, {
    OT_CHAT_FROM: Number(from),
    OT_CHAT_TO: Number(to),
    OT_CHAT_CHAT_INFORMATION: info,
    OT_CHAT_TYPE: type,
    SUCCESS_STATUS: "",
    ERROR_STATUS: "",
  });
  return normalizeChat({
    OT_CHAT_FROM: from,
    OT_CHAT_TO: to,
    OT_CHAT_CHAT_INFORMATION: info,
    OT_CHAT_TYPE: type,
  });
}

/* ------------------------------------------------ read state (this device) */

// Nothing on the backend records "read", so the last-seen time per
// conversation is kept in localStorage. It only drives the unread counts.
const SEEN_KEY = "p2p.chat.seen";

function seenMap() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export const conversationKey = (me, otherId, type) => `${me}|${otherId}|${type}`;

export function markSeen(key, at = Date.now()) {
  const map = seenMap();
  if ((map[key] || 0) >= at) return;
  map[key] = at;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(map));
  } catch {
    /* storage full / private mode — unread counts just stay */
  }
}

/** Messages from the other person newer than what this device has seen. */
export function unreadCount(me, convo) {
  const seen = seenMap()[conversationKey(me, convo.otherId, convo.type)] || 0;
  return convo.theirTimes.filter((t) => t > seen).length;
}
