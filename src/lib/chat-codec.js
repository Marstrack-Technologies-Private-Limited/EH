/**
 * Chat message packing for @OT_CHAT_CHAT_INFORMATION (VARCHAR(MAX)).
 *
 * View 1985 has no id and no date column, so each message carries its own id,
 * sent time and reply-to. Stored layout:
 *
 *   "<sent ms, 13 digits>|z1|<base64 of deflate-raw(JSON)>"  compressed
 *   "<sent ms, 13 digits>|j1|<JSON>"                         plain JSON
 *
 * The plain form is used whenever compression + base64 would be longer (short
 * messages). The time comes FIRST, in fixed width, so that
 * `orderby=OT_CHAT_CHAT_INFORMATION&sortby=DESC` on view 1985 returns newest
 * first — which is what lets a thread page 20 messages at a time on the server
 * (verified live 2026-12-08: the view sorts on this column). It also lets the
 * app read a message's time without decompressing it (`peekChat`).
 *
 * JSON shape (short keys keep the stored text small):
 *   {
 *     v:  1,
 *     id: "9-1796741152005",   message id = "<sender regNo>-<sent ms>"
 *     m:  "text",
 *     r:  { id, f, m }         optional reply-to: quoted message id, its
 *                              sender regNo and a short snippet of its text
 *   }
 *
 * Older layouts still read: "j1:<JSON with at>" (the first row saved on
 * 2026-12-08) and any plain text without a prefix.
 */

/** Longest snippet of the quoted message kept inside a reply. */
export const REPLY_SNIPPET = 120;

export const messageId = (from, at) => `${from}-${at}`;

const HEADER = /^(\d{13})\|(z1|j1)\|/;
const LEGACY_J = "j1:";

const hasStreams =
  typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";

function bytesToBase64(bytes) {
  let bin = "";
  const CHUNK = 0x8000; // stay under the argument limit of fromCharCode
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** Pack one message for SP 1986. Always resolves; falls back to plain JSON. */
export async function encodeChat({ from, text, at = Date.now(), replyTo = null }) {
  const sent = Math.trunc(Number(at)) || Date.now();
  const o = { v: 1, id: messageId(from, sent), m: String(text ?? "") };
  if (replyTo?.id) {
    o.r = {
      id: String(replyTo.id),
      f: Number(replyTo.from) || 0,
      m: String(replyTo.text ?? "").slice(0, REPLY_SNIPPET),
    };
  }
  const head = String(sent).padStart(13, "0");
  const json = JSON.stringify(o);
  const plain = `${head}|j1|${json}`;
  if (!hasStreams) return plain;
  try {
    const packed = await pipe(new TextEncoder().encode(json), new CompressionStream("deflate-raw"));
    const z = `${head}|z1|${bytesToBase64(packed)}`;
    return z.length < plain.length ? z : plain;
  } catch {
    return plain;
  }
}

/** Sent time without unpacking the body — cheap enough for every row. */
export function peekChat(stored) {
  const raw = String(stored ?? "");
  const h = HEADER.exec(raw);
  if (h) return { at: Number(h[1]) };
  if (raw.startsWith(LEGACY_J)) {
    const m = /"at":(\d+)/.exec(raw);
    return { at: m ? Number(m[1]) : null };
  }
  return { at: null };
}

const shape = (o, at) => ({
  id: o.id ? String(o.id) : null,
  text: String(o.m ?? ""),
  at: at ?? (Number(o.at) || null),
  replyTo:
    o.r && o.r.id
      ? { id: String(o.r.id), from: Number(o.r.f) || 0, text: String(o.r.m ?? "") }
      : null,
});

/**
 * Unpack a stored value. Never throws — a value that can't be read comes back
 * as its raw text so nothing silently disappears from a thread.
 * @returns {Promise<{ id: string|null, text: string, at: number|null,
 *   replyTo: { id: string, from: number, text: string } | null }>}
 */
export async function decodeChat(stored) {
  const raw = String(stored ?? "");
  try {
    const h = HEADER.exec(raw);
    if (h) {
      const at = Number(h[1]);
      const body = raw.slice(h[0].length);
      if (h[2] === "j1") return shape(JSON.parse(body), at);
      if (hasStreams) {
        const bytes = await pipe(base64ToBytes(body), new DecompressionStream("deflate-raw"));
        return shape(JSON.parse(new TextDecoder().decode(bytes)), at);
      }
      return { id: null, text: "(This message can't be shown on this device.)", at, replyTo: null };
    }
    if (raw.startsWith(LEGACY_J)) return shape(JSON.parse(raw.slice(LEGACY_J.length)));
  } catch {
    /* fall through to raw text */
  }
  return { id: null, text: raw, at: null, replyTo: null };
}
