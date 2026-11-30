/**
 * Fleet insights — read-only access to the three SGC transport views.
 *
 *   1933  trip expenses   date: TRANSDATE     (cancelled lines excluded by default)
 *   1935  workshop costs  date: TRANSDATE
 *   1936  trip income     date: LOADINGDATE
 *
 * ONE function, query(), and it makes exactly ONE request: the server filters,
 * groups, totals, sorts and returns only the top `limit` rows. There is no
 * paging loop — if an answer needs more than a small page, the answer is
 * built as a funnel (rank first, then fetch details for the top keys only).
 *
 * Every column / operator / aggregate is checked against fleet-schema.js, so a
 * mistake fails here with a clear message instead of a 501 from the server.
 * Tokens are hardcoded on purpose (dev page, separate read-only account).
 */
import { SCHEMA, TYPES, colType } from "@/lib/fleet-schema.js";

const BASE = "https://devapi.tech23.net/global/globalViewHandlerPagination";

export const AUTH_TOKEN =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6IndlYkBnYnNhZnJpY2EubmV0IiwiaWF0IjoxNzg1Nzk1MDc3fQ.RxnnUmJ1Xa9o599XVnYw7H1J_Tgj6hOOUZ8bFAxkKwQ";
export const SESSION_TOKEN =
  "ODM1NDc4NjRiNzI1ZmQ3NDc4OGIxMmYxZWM3NWUyOWU6MTMyMjdiN2FkNjU1NzE1ZWRjMTY2ODYwZDYxMTExZjZhMDkyMzFlOWNiYmYzZTE4NGY3MzkzZTE2OWE3MTE2NC84MzU0Nzg2NGI3MjVmZDc0Nzg4YjEyZjFlYzc1ZTI5ZToyMGRlNmVkZWVjNDVmMGFlODNmYWM5N2IxODY2ZGQ4NS84MzU0Nzg2NGI3MjVmZDc0Nzg4YjEyZjFlYzc1ZTI5ZTplYzU1YzFmZTdhYmViZWUzNDBmOGJkYTNhMWU0ZmRmYy84MzU0Nzg2NGI3MjVmZDc0Nzg4YjEyZjFlYzc1ZTI5ZTpkYTQ2NWRjZDk0YjI4YjNkZTQ1Y2YxY2YyNDk5OTdkYg==";

export const VIEWS = {
  TRIP_EXPENSES: 1933, WORKSHOP: 1935, TRIP_INCOME: 1936,
  PURCHASES: 1946, ITEMS: 625, SUPPLIERS: 32, NEXT_PO: 402, PO_HEADERS: 645,
};

/** Largest page any single request may ask for. */
export const MAX_LIMIT = 400; // a year of daily totals fits in one page

/** Question filters → the column each view uses for them (LIKE search). */
export const SCOPE_COLS = {
  client: { 1936: "CLIENTNAME", 1933: "CLIENTNAME" },
  driver: { 1936: "DRIVER", 1933: "DRIVER", 1935: "DEFAULTDRIVER" },
  truck: { 1936: "VEHICLE", 1933: "VEHICLE", 1935: "VEHICLE" },
  route: { 1936: "ROUTENAME", 1933: "ROUTENAME" },
  cargo: { 1936: "CARGOCATEGORY", 1933: "PRODUCTNAME" },
  division: { 1933: "DIVISION", 1935: "DIVISION" },
};
const SKIP = new Set(["THE", "AND", "FOR", "FROM", "ROUTE", "TRUCK", "VIA", "LTD", "LIMITED", "PTY", "TRIP", "TRIPS", "EXPENSES", "EXPENSE", "INCOME", "COST", "COSTS", "OF", "TO", "IN", "ON", "PROFIT", "PROFITS", "PROFITABLE", "WHAT", "SHOW", "GIVE", "HOW", "MUCH", "MADE", "YEAR", "THIS", "LAST", "MONTH"]);

/** Words used for a LIKE search: trucks match on their digits (spacing varies between views). */
export function scopeTerms(dim, value) {
  const v = String(value).toUpperCase();
  if (dim === "truck") return [(v.match(/\d{3,}/g) ?? [v.replace(/\s+/g, "")]).sort((a, b) => b.length - a.length)[0]];
  if (dim === "route") return v.split(/[^A-Z0-9]+/).filter((w) => w.length > 2 && !/^\d+$/.test(w) && !SKIP.has(w)).slice(0, 4);
  return [v.trim()];
}

/**
 * Live activity for the chat's "working" indicator: every request announces
 * itself (start → done) as a window event, in plain words — no data inside.
 */
export const ACTIVITY_EVENT = "fleet-insights:activity";
const VIEW_NAMES = { 1933: "Trip expenses", 1935: "Workshop jobs", 1936: "Trip income", 1946: "Purchases", 625: "Stock", 32: "Suppliers", 402: "Next PO number", 645: "Purchase orders" };
const COL_WORDS = {
  ROUTENAME: "route", ROUTEID: "route", VEHICLE: "truck", CLIENTNAME: "client", DRIVER: "driver", DEFAULTDRIVER: "driver",
  CURRENCY: "currency", COSTTYPE: "cost type", LOADINGDATE: "day", TRANSDATE: "day", EXPENSETYPE: "expense type",
  JOBNO: "job", JOBCARDNO: "job", DIVISION: "division", CARGOCATEGORY: "cargo", PRODUCTNAME: "cargo",
  SUPPLIERNAME: "supplier", VENDNAME: "supplier", CLASSIFICATION: "class", PARTNAME: "item", ITEMCODE: "item", ITEMDESCRIPTION: "item", PERIOD: "month", PODATE: "day",
};
const word = (c) => COL_WORDS[c] ?? String(c).toLowerCase().replace(/_/g, " ");
let activitySeq = 0;
function announce(detail) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ACTIVITY_EVENT, { detail }));
}
function describe(view, o, limit) {
  const parts = [VIEW_NAMES[view] ?? "Data"];
  if (o.by?.length) parts.push(`${o.orderby && limit <= 25 ? `top ${limit} ` : "totals "}per ${o.by.map(word).join(" & ")}`);
  else parts.push(o.orderby ? `latest ${limit} rows` : `${limit} rows`);
  const inF = (o.filters ?? []).find((f) => f[1] === "in");
  if (inF) parts.push(`for ${String(inF[2]).split(",").length} ${word(inF[0])}${String(inF[2]).includes(",") ? "s" : ""}`);
  const terms = [...(o.search ?? []).map((x) => x[1]), ...Object.values(o.where ?? {}), ...Object.values(o.period?.scope ?? {})].filter(Boolean);
  if (terms.length) parts.push(`matching “${terms.slice(0, 2).join(" ")}”`);
  return parts.join(" · ");
}

class QueryError extends Error {}
const fail = (view, msg) => {
  throw new QueryError(`Query on view ${view}: ${msg}`);
};

// Same URL → same promise for the session (follow-ups don't refetch).
const cache = new Map();
function get(params, fresh = false) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== "" && v != null) qs.set(k, String(v));
  const url = `${BASE}?${qs}`;
  if (fresh) cache.delete(url);
  if (!cache.has(url)) {
    const p = fetch(url, { headers: { accept: "application/json", "auth-token": AUTH_TOKEN, "session-token": SESSION_TOKEN } }).then(async (res) => {
      if (!res.ok) throw new Error(`Could not read data (view ${params.viewname}, HTTP ${res.status})`);
      return res.json();
    });
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return cache.get(url);
}

/**
 * One request. Options:
 *   by       group-by columns                 aggs   [[FUNC, COL|*, ALIAS], …]
 *   cols     projection (ungrouped reads)     where  { COL: exactValue }
 *   filters  [[COL, op, value?], …]           search [[COL, text], …] (LIKE)
 *   period   { from, to, scope? }             dates  [[COL, from, to], …] extra date ranges
 *   amounts  [[COL, from?, to?], …]           orderby / sort ("DESC" | "ASC")
 *   limit    page size (≤ MAX_LIMIT)          noDefaults: skip the view's default filters
 *   fresh    skip the cache (next PO number, read-back after a save)
 * → { rows, total }   (total = matching rows, or number of groups when grouped)
 */
export async function query(view, o = {}) {
  const meta = SCHEMA[view] ?? fail(view, "unknown view");
  const need = (col, what) => colType(view, col) ?? fail(view, `no column ${col} (${what})`);
  const p = { viewname: view, page: 1, pagesize: Math.min(Math.max(1, o.limit ?? 10), MAX_LIMIT) };

  if (!o.noDefaults) Object.assign(p, meta.defaults);
  for (const [c, v] of Object.entries(o.where ?? {})) {
    need(c, "where");
    p[c] = v;
  }

  const dates = [];
  if (o.period?.from) {
    let from = o.period.from;
    if (o.shiftFromDays) {
      const d = new Date(`${from}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - o.shiftFromDays);
      from = d.toISOString().slice(0, 10);
    }
    dates.push([meta.date, from, o.period.to]);
  }
  dates.push(...(o.dates ?? []));
  dates.forEach(([c, from, to], i) => {
    if (need(c, "date range") !== "date") fail(view, `${c} is not a date column`);
    Object.assign(p, { [`datecolumn${i + 1}`]: c, [`fromdate${i + 1}`]: from, [`todate${i + 1}`]: to });
  });

  (o.amounts ?? []).forEach(([c, from, to], i) => {
    if (TYPES[need(c, "amount range")].range !== "amount") fail(view, `${c} is not numeric`);
    Object.assign(p, { [`amountcolumn${i + 1}`]: c, [`fromamount${i + 1}`]: from, [`toamount${i + 1}`]: to });
  });

  const search = [...(o.search ?? [])];
  for (const [dim, value] of Object.entries(o.period?.scope ?? {})) {
    const c = SCOPE_COLS[dim]?.[view];
    if (c && value) scopeTerms(dim, value).forEach((t) => t && search.push([c, t]));
  }
  search.slice(0, 10).forEach(([c, t], i) => {
    need(c, "search");
    Object.assign(p, { [`searchcolumn${i + 1}`]: c, [`searchtext${i + 1}`]: t });
  });

  (o.filters ?? []).forEach(([c, op, v], i) => {
    const t = need(c, `filter ${op}`);
    if (!TYPES[t].ops.includes(op)) fail(view, `${op} is not allowed on ${t} column ${c}`);
    Object.assign(p, { [`filtercolumn${i + 1}`]: c, [`filterop${i + 1}`]: op, [`filtervalue${i + 1}`]: v });
  });

  (o.by ?? []).forEach((c, i) => {
    need(c, "group by");
    p[`groupByColumn${i + 1}`] = c;
  });
  const aliases = new Set();
  (o.aggs ?? []).forEach(([fn, c, alias], i) => {
    if (c !== "*") {
      const t = need(c, `${fn}()`);
      if (!TYPES[t].aggs.includes(fn)) fail(view, `${fn}() is not allowed on ${t} column ${c}`);
    } else if (fn !== "COUNT") fail(view, `${fn}(*) — only COUNT(*) is allowed`);
    aliases.add(alias);
    Object.assign(p, { [`aggfunc${i + 1}`]: fn, [`aggcolumn${i + 1}`]: c, [`aggalias${i + 1}`]: alias });
  });

  (o.cols ?? []).forEach((c, i) => {
    need(c, "projection");
    p[`bringOnlyColumn${i + 1}`] = c;
  });

  if (o.orderby) {
    if (!aliases.has(o.orderby)) need(o.orderby, "orderby");
    p.orderby = o.orderby;
    p.sortby = o.sort ?? "DESC";
  }

  const id = ++activitySeq;
  announce({ id, state: "run", label: describe(view, o, p.pagesize) });
  let res;
  try {
    res = await get(p, o.fresh);
  } catch (e) {
    announce({ id, state: "fail" });
    throw e;
  }
  const rows = res.data ?? [];
  announce({ id, state: "done", rows: rows.length });
  return { rows, total: Number(res.totalRecords) || 0 };
}

/**
 * Funnel step 2: fetch the same grouped figures for a known set of keys only.
 * Keys without commas go in ONE `in` request; a key containing a comma can't
 * be inside an IN list, so each of those gets its own exact-match request.
 */
export async function byKeys(view, col, keys, o = {}) {
  const uniq = [...new Set(keys.map((k) => String(k)).filter(Boolean))];
  if (!uniq.length) return [];
  const plain = uniq.filter((k) => !k.includes(","));
  const comma = uniq.filter((k) => k.includes(","));
  const jobs = [];
  for (let i = 0; i < plain.length; i += 60) {
    const chunk = plain.slice(i, i + 60);
    jobs.push(query(view, { ...o, filters: [...(o.filters ?? []), [col, "in", chunk.join(",")]], limit: Math.min(MAX_LIMIT, (o.perKey ?? 1) * chunk.length) }));
  }
  comma.forEach((k) => jobs.push(query(view, { ...o, where: { ...(o.where ?? {}), [col]: k }, limit: o.perKey ?? 1 })));
  return (await Promise.all(jobs)).flatMap((r) => r.rows);
}

/** Spellings of a truck number used across the views: 'AID 6987 ZM', 'AID 6987ZM', 'AID6987ZM'. */
export function truckVariants(name) {
  const n = String(name).toUpperCase().replace(/\s+/g, "");
  const m = n.match(/^([A-Z]+)(\d+)([A-Z]*)$/);
  if (!m) return [String(name).trim()];
  const [, a, d, s] = m;
  return [...new Set([String(name).trim(), n, `${a} ${d}${s}`, s ? `${a} ${d} ${s}` : `${a} ${d}`])];
}
