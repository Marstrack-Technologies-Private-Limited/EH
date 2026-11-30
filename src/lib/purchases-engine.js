/**
 * Purchases + stock answers for the assistant (views 1946, 625, 32).
 *
 *   1946  purchases (GRN lines)   money in CURRENCY — ZMW and USD are shown
 *                                 side by side, never added together
 *   625   item master             QTY = stock on hand
 *   32    supplier master         VENDORCODE for the purchase order
 *
 * Same rules as the fleet answers: the server filters, groups, sorts and cuts
 * to a small page; ITEMCODE is exact-match only (in / OR groups 500 live).
 */
import { VIEWS, query } from "@/api/insights-api.js";

const { PURCHASES, ITEMS, SUPPLIERS } = VIEWS;

/**
 * Days-to-zero view — the backend has one but its number isn't known yet.
 * Fill this in (and the column names) when it arrives; until then the
 * "run out" question answers with the lowest-stock items.
 */
export const STOCK_RUNOUT = { view: null, item: "ITEMCODE", name: "ITEMDESCRIPTION", stock: "QTY", days: "DAYSTOZERO" };

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const int = (n) => Math.round(num(n)).toLocaleString("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const cur = (n, c = "ZMW") => (num(n) ? `${c} ${compact.format(num(n))}` : "—");
const rate = (n, c) => (num(n) ? `${c} ${num(n).toLocaleString("en", { maximumFractionDigits: 2 })}` : "—");
const day = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d) && d.getUTCFullYear() > 1900 ? d.toISOString().slice(0, 10) : "—";
};

const CLASSES = [
  [/tyre|tire/, "TYRES"],
  [/batter/, "BATTERIES"],
  [/lubric|oil|grease/, "LUBCRICANTS"], // sic — spelt this way in the data
  [/tool/, "TOOLS"],
  [/ppe|safety|glove|boot|overall/, "PPE"],
  [/consumab/, "CONSUMABLES"],
  [/spare|part/, "SPARE PARTS"],
  [/lashing|strap|chain/, "LASHING EQUIPMENT"],
];
const classIn = (t) => CLASSES.find(([re]) => re.test(t))?.[1] ?? null;
const titleCase = (s) => clean(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** "less than 10", "under 5", "below 20" → the number; default 10. */
export function stockThreshold(text) {
  const m = String(text).match(/(?:less than|fewer than|under|below|lower than|<)\s*(\d{1,4})/i);
  return m ? Math.min(Math.max(Number(m[1]), 1), 1000) : 10;
}

/** Spend grouped by `col` with ZMW and USD kept apart (one request). */
async function spendBy(period, col, limit = 400) {
  const r = await query(PURCHASES, {
    by: [col, "CURRENCY"],
    aggs: [["SUM", "AMTINCVAT", "AMT"], ["COUNT", "*", "LINES"], ["MAX", "PODATE", "LAST"]],
    period,
    orderby: "AMT",
    limit,
  });
  const map = new Map();
  for (const x of r.rows) {
    const key = clean(x[col]) || "Unclassified";
    const g = map.get(key) ?? { key, zmw: 0, usd: 0, lines: 0, last: "" };
    if (x.CURRENCY === "USD") g.usd += num(x.AMT);
    else g.zmw += num(x.AMT);
    g.lines += num(x.LINES);
    if (String(x.LAST) > g.last) g.last = String(x.LAST);
    map.set(key, g);
  }
  return { rows: [...map.values()].sort((a, b) => b.zmw - a.zmw || b.usd - a.usd), capped: r.total > limit };
}

async function totalsByCurrency(period) {
  const r = await query(PURCHASES, { by: ["CURRENCY"], aggs: [["SUM", "AMTINCVAT", "AMT"], ["COUNT", "*", "LINES"]], period, limit: 5 });
  const get = (c) => r.rows.filter((x) => (c === "USD" ? x.CURRENCY === "USD" : x.CURRENCY !== "USD"));
  return {
    zmw: get("ZMW").reduce((s, x) => s + num(x.AMT), 0),
    usd: get("USD").reduce((s, x) => s + num(x.AMT), 0),
    lines: r.rows.reduce((s, x) => s + num(x.LINES), 0),
  };
}

const SPEND_COLS = (label) => [
  { key: "key", label },
  { key: "zmw", label: "ZMW", fmt: (n) => cur(n, "ZMW"), align: "right" },
  { key: "usd", label: "USD", fmt: (n) => cur(n, "USD"), align: "right" },
  { key: "lines", label: "Lines", fmt: int, align: "right" },
];
const EMPTY = "No purchases recorded in this period. Purchases run from Dec 2018 to Aug 2026 — 2025 has the most.";
const MIXED = "Amounts incl VAT. ZMW and USD purchases are shown separately, never added together.";

/* --------------------------------------------------------------- recent suppliers + items */

/** Suppliers ordered from most recently (one grouped request). */
export async function recentSuppliers(limit = 8) {
  const r = await query(PURCHASES, {
    by: ["SUPPLIERNAME"],
    aggs: [["MAX", "PODATE", "LAST"], ["COUNT", "*", "LINES"]],
    orderby: "LAST",
    limit,
  });
  return r.rows.map((x) => ({ name: clean(x.SUPPLIERNAME), last: day(x.LAST), lines: num(x.LINES) })).filter((s) => s.name);
}

/** Typed supplier name → up to 6 matches from the supplier master (LIKE search). */
export async function searchSuppliers(text) {
  const words = clean(text).toUpperCase().split(/[^A-Z0-9&]+/).filter((w) => w.length > 2 && !["THE", "LTD", "LIMITED", "AND", "SUPPLIER", "FROM", "CHOOSE", "PICK", "SELECT", "WITH", "USE"].includes(w));
  if (!words.length) return [];
  const r = await query(SUPPLIERS, { search: words.slice(0, 3).map((w) => ["VENDNAME", w]), cols: ["VENDORCODE", "VENDNAME"], limit: 6 });
  return r.rows.map((x) => ({ name: clean(x.VENDNAME), code: clean(x.VENDORCODE) }));
}

/**
 * Everything the order card needs for one supplier, in 2 requests:
 * its code (view 32) and its latest 400 purchase lines (→ last rate per item,
 * usual currency and division).
 */
export async function supplierForOrder(supplier) {
  const [codeRes, recent] = await Promise.all([
    supplier.code ? Promise.resolve({ rows: [{ VENDORCODE: supplier.code }] }) : query(SUPPLIERS, { where: { VENDNAME: supplier.name }, cols: ["VENDORCODE", "VENDNAME"], limit: 1 }),
    query(PURCHASES, { where: { SUPPLIERNAME: supplier.name }, cols: ["ITEMCODE", "RATEEXCVAT", "CURRENCY", "PODATE"], orderby: "PODATE", limit: 400 }),
  ]);
  const code = clean(codeRes.rows[0]?.VENDORCODE);
  const rates = new Map();
  for (const x of recent.rows) {
    const k = clean(x.ITEMCODE);
    if (k && !rates.has(k) && num(x.RATEEXCVAT) > 0) rates.set(k, { rate: num(x.RATEEXCVAT), currency: x.CURRENCY || "ZMW", on: day(x.PODATE) });
  }
  return { name: supplier.name, code, currency: recent.rows[0]?.CURRENCY || "ZMW", rates };
}

/* ------------------------------------------------------------------ intents */

const lowStock = {
  id: "low_stock",
  title: "Items running low",
  examples: ["Give me items with less than 10 quantity remaining", "Which tyres are low in stock?"],
  match: (t) =>
    !/\b(route|truck|trip|client|driver|breakdown)s?\b/.test(t) &&
    (/(less than|fewer than|under|below|lower than)\s*\d+.{0,30}(left|remaining|in stock|stock|qty|quantit)|(items?|parts?|spares?|stock|tyres?|batter\w*|tools?).{0,40}(less than|fewer than|under|below)\s*\d+|low (in )?(stock|on)|(items?|parts?|spares?|tyres?|batter\w*|tools?|oils?|filters?|lubricants?).{0,30}\b(low|short)\b|running low|stock (is |are )?low|reorder|(items?|parts?|stock).{0,30}(left|remaining)|place (an |a )?order|raise (a )?(po|purchase order)|order (stock|items|parts|spares)/.test(t)),
  needs: [],
  sources: ["Stock"],
  async run({ text }) {
    const t = String(text).toLowerCase();
    const n = stockThreshold(t);
    const cls = classIn(t);
    const filters = cls ? [["CLASSIFICATION", "eq", cls]] : [];
    const clsTxt = cls ? ` (${titleCase(cls === "LUBCRICANTS" ? "LUBRICANTS" : cls)})` : "";
    const [low, zero, byClass] = await Promise.all([
      query(ITEMS, {
        cols: ["ITEMCODE", "ITEMDESCRIPTION", "CLASSIFICATION", "QTY", "BASEUOM", "COSTPRICE", "VATABLE"],
        filters: [["QTY", "lt", n], ["QTY", "gt", 0], ...filters],
        orderby: "QTY",
        sort: "ASC",
        limit: 25,
      }),
      query(ITEMS, { cols: ["ITEMCODE"], filters: [["QTY", "lte", 0], ...filters], limit: 1 }),
      query(ITEMS, { by: ["CLASSIFICATION"], aggs: [["COUNT", "*", "N"]], filters: [["QTY", "lt", n], ["QTY", "gt", 0], ...filters], orderby: "N", limit: 8 }),
    ]);
    const rows = low.rows.map((r) => ({
      code: clean(r.ITEMCODE),
      name: clean(r.ITEMDESCRIPTION) || clean(r.ITEMCODE),
      cls: titleCase(r.CLASSIFICATION === "LUBCRICANTS" ? "LUBRICANTS" : r.CLASSIFICATION) || "—",
      stock: num(r.QTY),
      uom: clean(r.BASEUOM),
      cost: num(r.COSTPRICE),
      vatable: num(r.VATABLE) === 1,
      suggest: Math.max(n - num(r.QTY), 1),
    }));
    if (!rows.length) {
      return {
        headline: `No items${clsTxt} have between 1 and ${n - 1} left.${zero.total ? ` **${int(zero.total)}** item(s) are at zero.` : ""}`,
        kpis: [{ label: "Out of stock", value: int(zero.total) }],
        followups: ["Items with less than 20 left"],
        note: "Stock on hand from the item master.",
      };
    }
    const first = rows[0];
    return {
      headline: `**${int(low.total)} items**${clsTxt} have fewer than ${n} left. Lowest: **${first.name}** — ${int(first.stock)} ${first.uom.toLowerCase()} left.${zero.total ? ` Another **${int(zero.total)}** are already at zero.` : ""}`,
      kpis: [
        { label: `In stock, under ${n}`, value: int(low.total) },
        { label: "At zero", value: int(zero.total) },
        { label: "Shown", value: int(rows.length) },
      ],
      bullets: [
        byClass.rows.length > 1 && `By class: ${byClass.rows.slice(0, 5).map((r) => `${titleCase(r.CLASSIFICATION === "LUBCRICANTS" ? "LUBRICANTS" : r.CLASSIFICATION) || "Unclassified"} ${int(r.N)}`).join(", ")}.`,
        "Reorder levels are not set on most items, so this uses a plain quantity limit.",
      ],
      table: {
        columns: [
          { key: "name", label: "Item" },
          { key: "code", label: "Code" },
          { key: "cls", label: "Class" },
          { key: "stock", label: "Left", fmt: int, align: "right" },
          { key: "uom", label: "Unit" },
        ],
        rows,
      },
      chart: byClass.rows.length > 1 ? {
        single: true,
        title: `Items under ${n} by class`,
        fmt: int,
        items: byClass.rows.map((r) => ({ label: titleCase(r.CLASSIFICATION === "LUBCRICANTS" ? "LUBRICANTS" : r.CLASSIFICATION) || "Unclassified", a: num(r.N), detail: `${int(r.N)} items` })),
      } : undefined,
      order: { items: rows, threshold: n },
      followups: ["Which items will run out soon?", "Top suppliers this year"],
      note: `Stock on hand from the item master. Shows the ${rows.length} lowest of ${int(low.total)}.`,
    };
  },
};

const stockRunout = {
  id: "stock_runout",
  title: "Items about to run out",
  examples: ["Which items will run out in the next 7 days?"],
  match: (t) => /run(ning)? (out|into (0|zero))|days? (left|to (zero|finish|run out))|go(ing)? to (0|zero)|finish soon|out of stock soon|exhaust|stock.?out/.test(t),
  needs: [],
  sources: ["Stock"],
  async run(ctx) {
    // The days-to-zero view isn't connected yet (STOCK_RUNOUT.view) — answer with
    // the lowest stock instead and say so plainly.
    const out = await lowStock.run(ctx);
    return {
      ...out,
      headline: `I can't count the days left yet — the stock run-out data isn't connected to the assistant. Until it is, here are the items lowest in stock: ${out.headline}`,
    };
  },
};

const itemPrice = {
  id: "item_price",
  title: "Last purchases of an item",
  examples: ["What was the last price of air filter Volvo?", "Who supplied tyre 315/80?"],
  match: (t) => /\b(price|rate)s? (of|for)\b|last (price|rate|bought|purchased|purchase|order(ed)?)|when did we (last )?(buy|purchase|order)|who (sells|supplies|supplied|sold)|(bought|purchased) .{0,30}from whom/.test(t),
  needs: [],
  sources: ["Purchases"],
  async run({ text }) {
    const STOP = new Set(["WHAT", "WAS", "THE", "LAST", "PRICE", "PRICES", "RATE", "RATES", "OF", "FOR", "WHO", "SUPPLIED", "SUPPLIES", "SELLS", "SOLD", "WHEN", "DID", "WE", "BUY", "BOUGHT", "PURCHASE", "PURCHASED", "ORDER", "ORDERED", "FROM", "WHOM", "AND", "IS", "OUR", "US", "A", "AN", "ITEM", "PART", "SHOW", "ME", "GIVE", "TELL"]);
    const words = String(text).toUpperCase().split(/[^A-Z0-9/.-]+/).filter((w) => w.length > 2 && !STOP.has(w));
    if (!words.length) return { headline: 'Which item? For example: "Last price of air filter Volvo".', note: "" };
    const r = await query(PURCHASES, {
      search: words.slice(0, 3).map((w) => ["PARTNAME", w]),
      cols: ["PODATE", "SUPPLIERNAME", "ITEMCODE", "PARTNAME", "QTY", "UOM", "RATEEXCVAT", "CURRENCY"],
      orderby: "PODATE",
      limit: 10,
    });
    const rows = r.rows.map((x) => ({ date: day(x.PODATE), supplier: clean(x.SUPPLIERNAME), item: clean(x.PARTNAME), code: clean(x.ITEMCODE), qty: num(x.QTY), uom: clean(x.UOM), rate: num(x.RATEEXCVAT), currency: x.CURRENCY || "ZMW" }));
    if (!rows.length) return { headline: `I found no purchases matching “${words.slice(0, 3).join(" ")}”. Try fewer or different words from the item name.`, note: "" };
    const last = rows[0];
    const suppliers = [...new Set(rows.map((x) => x.supplier))];
    return {
      headline: `Last bought on **${last.date}** from **${last.supplier}** at **${rate(last.rate, last.currency)}** per ${last.uom.toLowerCase() || "unit"} (${last.item}).`,
      kpis: [
        { label: "Purchases found", value: int(r.total) },
        { label: "Suppliers (latest 10)", value: int(suppliers.length) },
      ],
      bullets: [suppliers.length > 1 && `Bought from: ${suppliers.slice(0, 4).join(", ")}.`],
      table: {
        columns: [
          { key: "item", label: "Item" },
          { key: "date", label: "Date" },
          { key: "supplier", label: "Supplier" },
          { key: "qty", label: "Qty", fmt: int, align: "right" },
          { key: "rateTxt", label: "Rate excl VAT", align: "right" },
        ],
        rows: rows.map((x) => ({ ...x, rateTxt: rate(x.rate, x.currency) })),
      },
      followups: ["Items with less than 10 left"],
      note: "Latest 10 purchase lines whose item name contains those words.",
    };
  },
};

const purchaseSuppliers = {
  id: "purchase_suppliers",
  title: "Purchases by supplier",
  examples: ["Which suppliers did we buy from most in 2025?", "Total purchases this year"],
  match: (t) => /supplier|vendor|purchas|procure|bought|buying|\bgrns?\b/.test(t),
  needs: ["period"],
  sources: ["Purchases"],
  async run({ period }) {
    const [by, tot] = await Promise.all([spendBy(period, "SUPPLIERNAME"), totalsByCurrency(period)]);
    const rows = by.rows;
    if (!rows.length) return { headline: EMPTY, note: "" };
    const topUsd = [...rows].sort((a, b) => b.usd - a.usd)[0];
    return {
      headline: `Top supplier: **${rows[0].key}** — ${cur(rows[0].zmw, "ZMW")}${rows[0].usd ? ` + ${cur(rows[0].usd, "USD")}` : ""} over ${int(rows[0].lines)} lines.`,
      kpis: [
        { label: "Purchases ZMW", value: cur(tot.zmw, "ZMW") },
        { label: "Purchases USD", value: cur(tot.usd, "USD") },
        { label: "Lines", value: int(tot.lines) },
        { label: "Suppliers", value: int(rows.length) },
      ],
      bullets: [
        topUsd?.usd > 0 && topUsd.key !== rows[0].key && `Biggest in USD: ${topUsd.key} (${cur(topUsd.usd, "USD")}).`,
        `Top 5 suppliers take ${Math.round((rows.slice(0, 5).reduce((s, r) => s + r.zmw, 0) / (tot.zmw || 1)) * 100)}% of ZMW spend.`,
      ],
      table: { columns: [...SPEND_COLS("Supplier"), { key: "lastTxt", label: "Last PO" }], rows: rows.slice(0, 25).map((r) => ({ ...r, lastTxt: day(r.last) })) },
      chart: { single: true, title: "Top suppliers — ZMW spend", fmt: (n) => cur(n, "ZMW"), items: rows.slice(0, 10).map((r) => ({ label: r.key, a: r.zmw, detail: `${cur(r.zmw, "ZMW")}${r.usd ? ` · ${cur(r.usd, "USD")}` : ""}` })) },
      followups: ["Purchases by category", "Monthly purchases trend", "Items with less than 10 left"],
      note: MIXED,
    };
  },
};

const purchaseCategories = {
  id: "purchase_categories",
  title: "Purchases by category",
  examples: ["Purchases by category for 2025"],
  match: (t) => /(categor|classif|type|kind)/.test(t) && /purchas|bought|buy|procure/.test(t),
  needs: ["period"],
  sources: ["Purchases"],
  async run({ period }) {
    const [by, tot] = await Promise.all([spendBy(period, "CLASSIFICATION"), totalsByCurrency(period)]);
    const rows = by.rows.map((r) => ({ ...r, key: r.key === "LUBCRICANTS" ? "LUBRICANTS" : r.key }));
    if (!rows.length) return { headline: EMPTY, note: "" };
    return {
      headline: `Most spent on **${titleCase(rows[0].key)}** — ${cur(rows[0].zmw, "ZMW")}${rows[0].usd ? ` + ${cur(rows[0].usd, "USD")}` : ""} (${Math.round((rows[0].zmw / (tot.zmw || 1)) * 100)}% of ZMW spend).`,
      kpis: [
        { label: "Purchases ZMW", value: cur(tot.zmw, "ZMW") },
        { label: "Purchases USD", value: cur(tot.usd, "USD") },
        { label: "Categories", value: int(rows.length) },
      ],
      table: { columns: SPEND_COLS("Category"), rows: rows.map((r) => ({ ...r, key: titleCase(r.key) })) },
      chart: { single: true, title: "Purchases by category — ZMW", fmt: (n) => cur(n, "ZMW"), items: rows.slice(0, 10).map((r) => ({ label: titleCase(r.key), a: r.zmw, detail: cur(r.zmw, "ZMW") })) },
      followups: ["Which suppliers did we buy from most?", "Most bought items"],
      note: MIXED,
    };
  },
};

const purchaseItems = {
  id: "purchase_items",
  title: "Most bought items",
  examples: ["Which items did we buy most in 2025?"],
  match: (t) => /(most|top|which|what).{0,25}(items?|parts?|spares?|products?).{0,30}(bought|purchas|order|buy)|(bought|purchas\w*|buy).{0,25}(most|top|often)|most bought/.test(t),
  needs: ["period"],
  sources: ["Purchases"],
  async run({ period }) {
    const [often, spend] = await Promise.all([
      query(PURCHASES, { by: ["PARTNAME", "UOM"], aggs: [["COUNT", "*", "LINES"], ["SUM", "QTY", "QTY"]], period, orderby: "LINES", limit: 15 }),
      query(PURCHASES, { by: ["PARTNAME"], aggs: [["SUM", "AMTINCVAT", "AMT"]], where: { CURRENCY: "ZMW" }, period, orderby: "AMT", limit: 10 }),
    ]);
    const rows = often.rows.map((x) => ({ item: clean(x.PARTNAME) || "Unnamed", lines: num(x.LINES), qty: num(x.QTY), uom: clean(x.UOM) }));
    if (!rows.length) return { headline: EMPTY, note: "" };
    const top = spend.rows.map((x) => ({ item: clean(x.PARTNAME) || "Unnamed", amt: num(x.AMT) }));
    return {
      headline: `Bought most often: **${rows[0].item}** — ${int(rows[0].lines)} times (${int(rows[0].qty)} ${rows[0].uom.toLowerCase()}).${top[0] ? ` Biggest ZMW spend: **${top[0].item}** (${cur(top[0].amt, "ZMW")}).` : ""}`,
      kpis: [{ label: "Different items", value: int(often.total) }],
      bullets: [top.length > 1 && `Top ZMW spend: ${top.slice(0, 5).map((x) => `${x.item} (${cur(x.amt, "ZMW")})`).join("; ")}.`],
      table: {
        columns: [
          { key: "item", label: "Item" },
          { key: "lines", label: "Times bought", fmt: int, align: "right" },
          { key: "qty", label: "Qty", fmt: int, align: "right" },
          { key: "uom", label: "Unit" },
        ],
        rows,
      },
      chart: top.length ? { single: true, title: "Biggest items by ZMW spend", fmt: (n) => cur(n, "ZMW"), items: top.map((x) => ({ label: x.item, a: x.amt, detail: cur(x.amt, "ZMW") })) } : undefined,
      followups: ["Items with less than 10 left", "Purchases by category"],
      note: "“Times bought” counts purchase lines. Spend is ZMW lines only, incl VAT.",
    };
  },
};

const purchaseMonthly = {
  id: "purchase_monthly",
  title: "Purchases month by month",
  examples: ["Monthly purchases for 2025"],
  match: (t) => /(purchas|bought|procure\w*|buying).{0,40}(month|trend|over time)|(month\w*|trend).{0,40}(purchas|bought|procure)/.test(t),
  needs: ["period"],
  sources: ["Purchases"],
  async run({ period }) {
    const by = await spendBy(period, "PERIOD", 30);
    const rows = by.rows.sort((a, b) => a.key.localeCompare(b.key));
    if (!rows.length) return { headline: EMPTY, note: "" };
    const peak = [...rows].sort((a, b) => b.zmw - a.zmw)[0];
    const avg = rows.reduce((s, r) => s + r.zmw, 0) / rows.length;
    return {
      headline: `Busiest month: **${peak.key}** — ${cur(peak.zmw, "ZMW")}${peak.usd ? ` + ${cur(peak.usd, "USD")}` : ""}. Average month: ${cur(avg, "ZMW")}.`,
      kpis: [
        { label: "Months", value: int(rows.length) },
        { label: "Average month ZMW", value: cur(avg, "ZMW") },
      ],
      table: { columns: SPEND_COLS("Month"), rows },
      chart: { single: true, title: "Purchases by month — ZMW", fmt: (n) => cur(n, "ZMW"), items: rows.map((r) => ({ label: r.key, a: r.zmw, detail: `${cur(r.zmw, "ZMW")}${r.usd ? ` · ${cur(r.usd, "USD")}` : ""}` })) },
      followups: ["Which suppliers did we buy from most?", "Purchases by category"],
      note: MIXED,
    };
  },
};

/** Detection order: specific first, the general "purchases" last. */
export const PURCHASE_INTENTS = [stockRunout, lowStock, itemPrice, purchaseMonthly, purchaseCategories, purchaseItems, purchaseSuppliers];
