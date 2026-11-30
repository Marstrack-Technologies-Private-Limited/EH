/**
 * Fleet insights "assistant" — rule-based, runs in the browser.
 *
 * FUNNEL rule: every answer asks the server for the top 10–20 only.
 *   1. rank on the server (GROUP BY + SUM/COUNT + ORDER BY + small page)
 *   2. fetch the other view ONLY for those keys (`in` filter)
 *   3. fleet totals come from tiny grouped calls (2–6 rows)
 * No paging loops, no raw-row downloads of a whole period.
 * Columns/operators are validated against fleet-schema.js by query().
 */
import { SCOPE_COLS, VIEWS, byKeys, query, scopeTerms, truckVariants } from "@/api/insights-api.js";
import { PURCHASE_INTENTS } from "@/lib/purchases-engine.js";

const { TRIP_EXPENSES, WORKSHOP, TRIP_INCOME } = VIEWS;
const EXP = "FINALAMTINLOCALCURRENCY"; // 1933, ZMW
const INC = "INVAMTLOCALCURRENCY"; // 1936, ZMW
const WS = "TOTALCOST"; // 1935, ZMW

/* ------------------------------------------------------------------ helpers */

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const norm = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase();
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const money = (n) => `${n < 0 ? "−" : ""}ZMW ${compact.format(Math.abs(num(n)))}`;
export const pct = (n) => (Number.isFinite(n) ? `${Math.round(n * 100)}%` : "—");
const days = (n) => (Number.isFinite(n) ? `${n.toFixed(1)} d` : "—");
const int = (n) => Math.round(num(n)).toLocaleString("en");

export function median(list) {
  const a = list.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** "above/below standard" tag for a value vs the fleet figure. */
function vsStandard(value, standard, higherIsBetter = true) {
  if (!Number.isFinite(value) || !Number.isFinite(standard) || standard === 0) return "—";
  const diff = (value - standard) / Math.abs(standard);
  if (Math.abs(diff) < 0.1) return "On standard";
  const good = higherIsBetter ? diff > 0 : diff < 0;
  if (Math.abs(diff) >= 3) return good ? "▲ Far better" : "▼ Far worse";
  return `${good ? "▲ Better" : "▼ Worse"} ${Math.round(Math.abs(diff) * 100)}%`;
}

const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d;
};
const DAY = 86400000;
const fmtDate = (d) => (d ? d.toISOString().slice(0, 10) : "—");
const daysAgo = (d) => (d ? Math.floor((Date.now() - d.getTime()) / DAY) : NaN);

/* ------------------------------------------------------------------ periods */

const ymd = (d) => d.toISOString().slice(0, 10);

/** Longest period one question may cover. */
export const MAX_RANGE_MONTHS = 12;
const MAX_RANGE_DAYS = 366;
/** Earliest date in the fleet data (trip income starts 2018-12). */
export const DATA_START = "2018-12-01";

const monthsBetween = (from, to) => Math.max(1, Math.ceil((new Date(to) - new Date(from)) / DAY / 30.44));

/** null when the period is fine, otherwise a short message for the user. */
export function rangeError(period) {
  if (!period) return null;
  if (!period.from || !period.to) return `All time is too much data at once — please pick up to ${MAX_RANGE_MONTHS} months.`;
  if (period.from > period.to) return "The From date must be before the To date.";
  const daysLong = (new Date(period.to) - new Date(period.from)) / DAY;
  if (daysLong > MAX_RANGE_DAYS) {
    return `That's ${monthsBetween(period.from, period.to)} months — you can pick up to ${MAX_RANGE_MONTHS} months at a time.`;
  }
  return null;
}

export function presetPeriods(now = new Date()) {
  const y = now.getFullYear();
  const yearAgo = new Date(now);
  yearAgo.setFullYear(y - 1);
  return [
    { label: `This year (${y})`, from: `${y}-01-01`, to: `${y}-12-31` },
    { label: `Last year (${y - 1})`, from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { label: "Last 12 months", from: ymd(yearAgo), to: ymd(now) },
    { label: "All time", from: "", to: "" },
  ];
}

/** Pull a period out of free text: "2025", "2024 to 2025", "2025-01-01 to 2025-06-30", "last 6 months". */
export function parsePeriod(text, now = new Date()) {
  const t = String(text).toLowerCase();
  const iso = t.match(/\d{4}-\d{2}-\d{2}/g);
  if (iso?.length >= 2) {
    const [a, b] = [iso[0], iso[1]].sort();
    return { label: `${a} to ${b}`, from: a, to: b };
  }
  if (iso?.length === 1) return { label: `${iso[0]} to today`, from: iso[0], to: ymd(now) };
  if (/all\s*time|overall|ever|all data|since start/.test(t)) return presetPeriods(now)[3];
  if (/this year|current year|ytd|year to date/.test(t)) return presetPeriods(now)[0];
  if (/last year|previous year/.test(t)) return presetPeriods(now)[1];
  const lastN = t.match(/last\s+(\d{1,2})\s+months?/);
  if (lastN) {
    const d = new Date(now);
    d.setMonth(d.getMonth() - Number(lastN[1]));
    return { label: `Last ${lastN[1]} months`, from: ymd(d), to: ymd(now) };
  }
  if (/last 12 months|past year/.test(t)) return presetPeriods(now)[2];
  const years = t.match(/\b(19|20)\d{2}\b/g);
  if (years?.length >= 2) {
    const [a, b] = [years[0], years[1]].sort();
    return { label: `${a} to ${b}`, from: `${a}-01-01`, to: `${b}-12-31` };
  }
  if (years?.length === 1) return { label: years[0], from: `${years[0]}-01-01`, to: `${years[0]}-12-31` };
  return null;
}

/* ------------------------------------------------------------ fleet totals */

/**
 * Whole-fleet totals for the period from three tiny grouped requests
 * (the API has no ungrouped aggregate, so they group by a 2–6 value column).
 */
async function fleetTotals(period, { withIncome = true, withExpense = true, withWorkshop = false } = {}) {
  const none = Promise.resolve({ rows: [] });
  const [inc, exp, ws] = await Promise.all([
    withIncome ? query(TRIP_INCOME, { by: ["CURRENCY"], aggs: [["COUNT", "*", "TRIPS"], ["SUM", INC, "INC"]], period, limit: 5 }) : none,
    withExpense ? query(TRIP_EXPENSES, { by: ["COSTTYPE"], aggs: [["SUM", EXP, "EXP"]], period, limit: 5 }) : none,
    withWorkshop ? query(WORKSHOP, { by: ["COSTTYPE"], aggs: [["SUM", WS, "COST"], ["COUNT", "*", "LINES"]], period, limit: 5 }) : none,
  ]);
  const trips = inc.rows.reduce((s, r) => s + num(r.TRIPS), 0);
  const income = inc.rows.reduce((s, r) => s + num(r.INC), 0);
  const notInvoiced = inc.rows.filter((r) => num(r.INC) <= 0).reduce((s, r) => s + num(r.TRIPS), 0);
  const tripExp = exp.rows.reduce((s, r) => s + num(r.EXP), 0);
  const bd = ws.rows.filter((r) => /BREAKDOWN/.test(r.COSTTYPE)).reduce((s, r) => s + num(r.COST), 0);
  const workshop = ws.rows.reduce((s, r) => s + num(r.COST), 0) - bd;
  const wsLines = ws.rows.reduce((s, r) => s + num(r.LINES), 0);
  const profit = income - tripExp;
  return {
    trips, income, notInvoiced, tripExp, workshop, breakdown: bd, wsLines, profit,
    perTrip: trips ? profit / trips : NaN,
    incPerTrip: trips ? income / trips : NaN,
    expPerTrip: trips ? tripExp / trips : NaN,
    margin: income ? profit / income : NaN,
  };
}

/** Data-quality notes shown above money answers. */
function warningsFrom(t, { workshop } = {}) {
  const out = [];
  if (t.trips && t.notInvoiced / t.trips >= 0.05) {
    out.push(`${int(t.notInvoiced)} of ${int(t.trips)} trips in this period (${pct(t.notInvoiced / t.trips)}) are not invoiced yet, so their income counts as zero — profit is understated until they are billed.`);
  }
  if (workshop && t.wsLines < 100) out.push("Very little workshop data is recorded for this period, so workshop and breakdown costs look lower than they really are.");
  return out;
}

/* ------------------------------------------------------ income-vs-expense funnel */

/**
 * Profit by route / client / driver / truck in TWO requests:
 *  1) top `limit` by income (trip income, server-sorted)
 *  2) trip expenses for exactly those keys (`in` filter)
 */
async function pnlFunnel(period, { incBy, expBy, key, label, limit = 15, variants = (v) => [v] }) {
  const A = await query(TRIP_INCOME, { by: incBy, aggs: [["SUM", INC, "INC"], ["COUNT", "*", "TRIPS"]], period, orderby: "INC", limit });
  const rows = new Map();
  A.rows.forEach((r) => rows.set(key(r), { key: key(r), name: label(r), raw: r[incBy[0]], trips: num(r.TRIPS), income: num(r.INC), expense: 0 }));
  const C = await byKeys(TRIP_EXPENSES, expBy[0], [...rows.values()].flatMap((x) => variants(x.raw)), { by: expBy, aggs: [["SUM", EXP, "EXP"]], period, perKey: 2 });
  C.forEach((r) => {
    const x = rows.get(key(r));
    if (x) x.expense += num(r.EXP);
  });
  return [...rows.values()].map((x) => {
    const profit = x.income - x.expense;
    return { ...x, profit, margin: x.income ? profit / x.income : NaN, perTrip: x.trips ? profit / x.trips : NaN };
  });
}

/* --------------------------------------------------------- lookups for UI */

const ROUTE_STOP = new Set(["ROUTE", "TRIP", "EXPENSES", "EXPENSE", "INCOME", "COST", "COSTS", "SHOW", "WHAT", "GIVE", "THAT", "SAME", "WITH", "YEAR", "THIS", "LAST", "FROM", "THE", "AND", "FOR"]);

/** Routes whose name contains the words in `text` — server LIKE search, top 3 by trips. */
export async function findRoutes(text) {
  const words = scopeTerms("route", text).filter((w) => !ROUTE_STOP.has(w));
  if (!words.length) return [];
  const search = (ws) => query(TRIP_INCOME, { by: ["ROUTEID", "ROUTENAME"], aggs: [["COUNT", "*", "TRIPS"]], search: ws.map((w) => ["ROUTENAME", w]), orderby: "TRIPS", limit: 3 });
  let { rows } = await search(words);
  // Loosen one word at a time (never down to a single generic word like DAR).
  for (let n = words.length - 1; !rows.length && n >= 2; n--) ({ rows } = await search(words.slice(0, n)));
  return rows.map((r) => ({ id: String(r.ROUTEID), route: clean(r.ROUTENAME), trips: num(r.TRIPS) }));
}

/** The 3 busiest routes (shown as quick picks when no route was named). */
export async function topRoutes() {
  const { rows } = await query(TRIP_INCOME, { by: ["ROUTEID", "ROUTENAME"], aggs: [["COUNT", "*", "TRIPS"]], orderby: "TRIPS", limit: 3 });
  return rows.map((r) => ({ id: String(r.ROUTEID), route: clean(r.ROUTENAME), trips: num(r.TRIPS) }));
}

/** "BCB 3147ZM" / "aje2291zm" style truck numbers in text. */
export function matchTruck(text) {
  // A bare year after a word ("for 2026") is a period, not a truck.
  const all = String(text).toUpperCase().match(/\b[A-Z]{3}\s?\d{3,4}\s?[A-Z]{0,2}\b/g) ?? [];
  const m = all.find((x) => !/^[A-Z]{3}\s?(19|20)\d{2}$/.test(x.trim()));
  return m ? norm(m) : null;
}

/* ------------------------------------------------------------------ columns */

const T = {
  route: { key: "name", label: "Route" },
  trips: { key: "trips", label: "Trips", fmt: int, align: "right" },
  income: { key: "income", label: "Income", fmt: money, align: "right" },
  expense: { key: "expense", label: "Expense", fmt: money, align: "right" },
  profit: { key: "profit", label: "Profit", fmt: money, align: "right" },
  margin: { key: "margin", label: "Margin", fmt: pct, align: "right" },
  perTrip: { key: "perTrip", label: "Profit / trip", fmt: money, align: "right" },
  vs: { key: "vs", label: "vs standard" },
};

/** Shared shape for client / driver profit answers. */
async function pnlAnswer(period, { col, label }) {
  const [t, rowsAll] = await Promise.all([
    fleetTotals(period),
    pnlFunnel(period, { incBy: [col], expBy: [col], key: (r) => norm(r[col]), label: (r) => clean(r[col]), limit: 12 }),
  ]);
  const rows = rowsAll.filter((r) => r.name);
  rows.forEach((r) => (r.vs = vsStandard(r.perTrip, t.perTrip)));
  rows.sort((a, b) => b.profit - a.profit);
  const top = rows[0];
  const weak = [...rows].reverse().find((r) => r.trips >= 3);
  const Label = label[0].toUpperCase() + label.slice(1);
  return {
    warnings: warningsFrom(t),
    headline: top ? `Most profitable ${label}: **${top.name}** — ${money(top.profit)} profit on ${int(top.trips)} trips.` : "No trips found for this period.",
    kpis: [
      { label: "Fleet income", value: money(t.income) },
      { label: "Trip expenses", value: money(t.tripExp) },
      { label: "Standard profit / trip", value: money(t.perTrip) },
    ],
    bullets: [
      top && `Best: **${top.name}** — ${money(top.perTrip)} per trip, ${top.vs} vs the fleet standard of ${money(t.perTrip)}.`,
      weak && weak !== top && `Weakest of these: **${weak.name}** — ${money(weak.perTrip)} per trip.`,
    ],
    table: { columns: [{ key: "name", label: Label }, T.trips, T.income, T.expense, T.profit, T.perTrip, T.vs], rows: rows.slice(0, 10) },
    chart: { title: `Income vs trip expense — top ${label}s`, items: rows.slice(0, 10).map((r) => ({ label: r.name, a: r.income, b: r.expense })) },
    note: `The 12 ${label}s with the most income, with their trip expenses. Amounts in ZMW.`,
  };
}

/* ------------------------------------------------------------------ intents */

export const INTENTS = [
  {
    id: "truck_status",
    noScope: ["truck", "client", "driver", "route", "cargo", "division"],
    title: "Status of one truck",
    examples: ["What is the status of vehicle AID 5641ZM?"],
    match: (t) => Boolean(matchTruck(t)) && /status|where|last|current|now|history|activity|detail|info|doing/.test(t),
    needs: [],
    sources: ["Trip income", "Workshop costs"],
    async run({ text }) {
      const asked = matchTruck(text);
      if (!asked) return { headline: "Which truck? Please type its number, e.g. AID 5641ZM.", note: "" };
      const period = { scope: { truck: asked } };
      const same = (v) => norm(v) === asked || asked.startsWith(norm(v));
      // ≤5 latest trips, ≤5 latest jobs, one-line trip count — nothing else.
      const [trips, jobs, totals] = await Promise.all([
        query(TRIP_INCOME, { cols: ["VEHICLE", "JOURNEYNO", "ROUTENAME", "CLIENTNAME", "DRIVER", "LOADINGDATE", "OFFLOADINGDATE"], period, orderby: "LOADINGDATE", limit: 5 }),
        query(WORKSHOP, {
          by: ["VEHICLE", "JOBNO", "JOBSTATUS", "JOBDESCRIPTION"],
          aggs: [["SUM", WS, "COST"], ["MAX", "JOBSTARTDATE", "START"], ["MAX", "JOBCLOSEDATE", "CLOSE"], ["MAX", "HRSINYARD", "HRS"]],
          period,
          orderby: "START",
          limit: 5,
        }),
        query(TRIP_INCOME, { by: ["VEHICLE"], aggs: [["COUNT", "*", "TRIPS"]], period, limit: 3 }),
      ]);
      const myTrips = trips.rows.filter((r) => same(r.VEHICLE)).map((r) => {
        const load = toDate(r.LOADINGDATE);
        const off = toDate(r.OFFLOADINGDATE);
        return { journey: r.JOURNEYNO, route: clean(r.ROUTENAME), client: clean(r.CLIENTNAME), driver: clean(r.DRIVER), load, off, loadTxt: fmtDate(load), offTxt: off ? fmtDate(off) : "Not offloaded", days: load && off ? Math.round((off - load) / DAY) : NaN };
      });
      const myJobs = jobs.rows.filter((r) => same(r.VEHICLE)).map((r) => ({ job: r.JOBNO, status: clean(r.JOBSTATUS) || "—", desc: clean(r.JOBDESCRIPTION) || "—", cost: num(r.COST), hrs: num(r.HRS), start: toDate(r.START), close: toDate(r.CLOSE) }));
      const lifetime = totals.rows.filter((r) => same(r.VEHICLE)).reduce((s, r) => s + num(r.TRIPS), 0);
      const truck = clean((trips.rows.find((r) => same(r.VEHICLE)) ?? jobs.rows.find((r) => same(r.VEHICLE)))?.VEHICLE) || asked;
      if (!myTrips.length && !myJobs.length) return { headline: `I can't find any trips or workshop jobs for **${asked}**. Please check the truck number.`, note: "" };
      const last = myTrips[0];
      const openJob = myJobs.find((j) => /OPEN|WIP/i.test(j.status));
      const lastActivity = [last?.off, last?.load, myJobs[0]?.close, myJobs[0]?.start].filter(Boolean).sort((a, b) => b - a)[0];
      let status;
      if (openJob) status = `In the workshop — job ${openJob.job} (${openJob.desc}) opened ${fmtDate(openJob.start)}`;
      else if (last && !last.off && daysAgo(last.load) < 60) status = `On a trip — loaded ${last.loadTxt} on ${last.route}`;
      else if (daysAgo(lastActivity) > 180) status = `Not active — nothing recorded since ${fmtDate(lastActivity)} (${int(daysAgo(lastActivity))} days ago)`;
      else status = `Available — last activity ${fmtDate(lastActivity)}`;
      return {
        headline: `**${truck}**: ${status}.`,
        kpis: [
          { label: "Last trip", value: last ? last.loadTxt : "—" },
          { label: "Last workshop job", value: myJobs[0] ? fmtDate(myJobs[0].start) : "—" },
          { label: "Trips recorded", value: int(lifetime) },
        ],
        bullets: [
          last && `Last trip: journey ${last.journey}, ${last.route} for ${last.client}, driver ${last.driver}, loaded ${last.loadTxt}, offloaded ${last.offTxt}.`,
          myJobs[0] && `Last workshop job: ${myJobs[0].job} — ${myJobs[0].desc} (${myJobs[0].status}, ${money(myJobs[0].cost)}${myJobs[0].hrs ? `, ${Math.round(myJobs[0].hrs)} h in the yard` : ""}).`,
        ],
        table: {
          columns: [{ key: "loadTxt", label: "Loaded" }, { key: "offTxt", label: "Offloaded" }, { key: "route", label: "Route" }, { key: "client", label: "Client" }, { key: "driver", label: "Driver" }, { key: "days", label: "Days", fmt: (n) => (Number.isFinite(n) ? String(n) : "—"), align: "right" }],
          rows: myTrips,
        },
        followups: [`How did ${truck} do this year?`],
        note: "Shows the latest 5 trips and workshop jobs only.",
      };
    },
  },
  {
    id: "best_route",
    noScope: ["route"],
    title: "Most profitable routes + advice",
    examples: ["Which is the most profitable route?", "Advise which route is best in 2025"],
    match: (t) => /profit|best route|which route|advis|most (income|money)|loss/.test(t) && !/truck|vehicle|client|driver/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses"],
    async run({ period }) {
      const [t, rows] = await Promise.all([
        fleetTotals(period),
        pnlFunnel(period, {
          incBy: ["ROUTEID", "ROUTENAME"],
          expBy: ["ROUTEID", "ROUTENAME"],
          key: (r) => String(r.ROUTEID),
          label: (r) => clean(r.ROUTENAME),
          limit: 15,
        }),
      ]);
      rows.forEach((r) => (r.vs = vsStandard(r.perTrip, t.perTrip)));
      rows.sort((a, b) => b.profit - a.profit);
      const best = rows[0];
      const bestPerTrip = rows.filter((r) => r.trips >= 3).sort((a, b) => b.perTrip - a.perTrip)[0];
      const losers = rows.filter((r) => r.profit < 0).sort((a, b) => a.profit - b.profit);
      return {
        warnings: warningsFrom(t),
        headline: best ? `Best route: **${best.name}** — ${money(best.profit)} profit on ${int(best.trips)} trips (${money(best.perTrip)} per trip, ${pct(best.margin)} margin).` : "No trips found for this period.",
        kpis: [
          { label: "Fleet income", value: money(t.income) },
          { label: "Trip expenses", value: money(t.tripExp) },
          { label: "Fleet profit", value: money(t.profit) },
          { label: "Standard profit / trip", value: money(t.perTrip) },
        ],
        bullets: [
          `Fleet standard: **${money(t.perTrip)} profit per trip**, **${pct(t.margin)} margin** (${int(t.trips)} trips).`,
          bestPerTrip && bestPerTrip !== best && `Best per trip: **${bestPerTrip.name}** — ${money(bestPerTrip.perTrip)} per trip, ${bestPerTrip.vs} vs standard.`,
          losers.length ? `**Losing money:** ${losers.slice(0, 3).map((r) => `${r.name} (${money(r.profit)})`).join("; ")}.` : "None of the leading routes made a loss.",
        ],
        advice: best ? `Prioritise **${best.name}**${bestPerTrip && bestPerTrip !== best ? ` and **${bestPerTrip.name}**` : ""} when allocating trucks.${losers.length ? ` Review rates or costs on ${losers[0].name} first.` : ""}` : null,
        table: { columns: [T.route, T.trips, T.income, T.expense, T.profit, T.margin, T.perTrip, T.vs], rows: rows.slice(0, 10) },
        chart: { title: "Income vs trip expense — top 10 routes by profit", items: rows.slice(0, 10).map((r) => ({ label: r.name, a: r.income, b: r.expense })) },
        followups: best ? [`Trip expenses of route ${best.name}`, "Which routes have the most breakdowns?", "Which routes have the most delays?"] : [],
        note: "The 15 routes with the most income, with their trip expenses. Income by loading date, expenses by transaction date (cancelled lines excluded). Amounts in ZMW.",
      };
    },
  },
  {
    id: "route_costs",
    noScope: ["route"],
    title: "Trip expenses + income of one route",
    examples: ["Trip expenses of route Kamoa to Durban", "Expense breakdown for Beira to Lubumbashi"],
    match: (t) => /route/.test(t) && /expens|cost|income|spend|breakdown of/.test(t),
    needs: ["period", "route"],
    sources: ["Trip income", "Trip expenses"],
    async run({ period, route }) {
      const where = { ROUTEID: route.id };
      const [t, inc, exp, types] = await Promise.all([
        fleetTotals(period),
        query(TRIP_INCOME, { by: ["ROUTEID"], aggs: [["SUM", INC, "INC"], ["COUNT", "*", "TRIPS"], ["AVG", "DISTANCE", "KM"]], where, period, limit: 1 }),
        query(TRIP_EXPENSES, { by: ["ROUTEID"], aggs: [["SUM", EXP, "EXP"]], where, period, limit: 1 }),
        query(TRIP_EXPENSES, { by: ["EXPENSETYPE"], aggs: [["SUM", EXP, "EXP"]], where, period, orderby: "EXP", limit: 10 }),
      ]);
      const trips = num(inc.rows[0]?.TRIPS);
      const income = num(inc.rows[0]?.INC);
      const expense = num(exp.rows[0]?.EXP);
      const km = num(inc.rows[0]?.KM);
      const profit = income - expense;
      const typeRows = types.rows.map((x) => ({ type: clean(x.EXPENSETYPE) || "Unspecified", expense: num(x.EXP), share: expense ? num(x.EXP) / expense : NaN, perTrip: trips ? num(x.EXP) / trips : NaN }));
      const incTrip = trips ? income / trips : NaN;
      const expTrip = trips ? expense / trips : NaN;
      return {
        warnings: warningsFrom(t),
        headline: trips
          ? `**${route.route}** — ${int(trips)} trips, income ${money(income)}, trip expenses ${money(expense)}, profit **${money(profit)}** (${pct(income ? profit / income : NaN)}).`
          : `**${route.route}** had no loaded trips in this period${expense ? `, but ${money(expense)} of trip expenses were booked` : ""}.`,
        kpis: [
          { label: "Income / trip", value: money(incTrip) },
          { label: "Expense / trip", value: money(expTrip) },
          { label: "Profit / trip", value: money(trips ? profit / trips : NaN) },
          { label: "Distance", value: km ? `${int(km)} km` : "—" },
        ],
        bullets: [
          `Income per trip ${money(incTrip)} — ${vsStandard(incTrip, t.incPerTrip)} vs fleet standard ${money(t.incPerTrip)}.`,
          `Expense per trip ${money(expTrip)} — ${vsStandard(expTrip, t.expPerTrip, false)} vs fleet standard ${money(t.expPerTrip)}.`,
          typeRows[0] && `Biggest cost: **${typeRows[0].type}** — ${money(typeRows[0].expense)} (${pct(typeRows[0].share)} of route expenses).`,
        ],
        table: {
          columns: [{ key: "type", label: "Expense type" }, { key: "expense", label: "Amount", fmt: money, align: "right" }, { key: "share", label: "Share", fmt: pct, align: "right" }, { key: "perTrip", label: "Per trip", fmt: money, align: "right" }],
          rows: typeRows,
        },
        chart: typeRows.length ? { single: true, title: "Where this route's money goes — top 10 expense types (ZMW)", items: typeRows.map((x) => ({ label: x.type, a: x.expense, detail: `${money(x.expense)} · ${money(x.perTrip)} per trip` })) } : null,
        followups: ["Which is the most profitable route?", "Which routes have the most delays?"],
        note: "Top 10 expense types. Cancelled expense lines excluded. Amounts in ZMW.",
      };
    },
  },
  {
    id: "truck_pnl",
    noScope: ["truck"],
    title: "Truck-wise income vs expenses (trip + workshop)",
    examples: ["Truck wise income and expense for 2026", "How did truck BCB 3147ZM do in 2025?"],
    match: (t) => /truck|vehicle|fleet\s?no|horse|per unit/.test(t) && !/breakdown/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses", "Workshop costs"],
    async run({ period, text }) {
      const asked = matchTruck(text);
      const t = await fleetTotals(period, { withWorkshop: !asked });
      const fleetStd = t.perTrip;

      // One truck → three one-line requests filtered to that truck.
      if (asked) {
        const p1 = { ...period, scope: { ...(period?.scope ?? {}), truck: asked } };
        const same = (v) => norm(v) === asked || asked.startsWith(norm(v));
        const [inc, exp, ws] = await Promise.all([
          query(TRIP_INCOME, { by: ["VEHICLE"], aggs: [["SUM", INC, "INC"], ["COUNT", "*", "TRIPS"]], period: p1, limit: 5 }),
          query(TRIP_EXPENSES, { by: ["VEHICLE"], aggs: [["SUM", EXP, "EXP"]], period: p1, limit: 5 }),
          query(WORKSHOP, { by: ["VEHICLE", "COSTTYPE"], aggs: [["SUM", WS, "COST"]], period: p1, limit: 10 }),
        ]);
        const pick = (rows) => rows.filter((r) => same(r.VEHICLE));
        const trips = pick(inc.rows).reduce((s, r) => s + num(r.TRIPS), 0);
        if (!trips) return { headline: `No trips found for **${asked}** in this period.`, advice: `Ask "status of ${asked}" to see when it was last used.`, followups: [`Status of ${asked}`], note: "" };
        const one = {
          truck: clean(pick(inc.rows)[0].VEHICLE),
          trips,
          income: pick(inc.rows).reduce((s, r) => s + num(r.INC), 0),
          trip: pick(exp.rows).reduce((s, r) => s + num(r.EXP), 0),
          workshop: pick(ws.rows).filter((r) => !/BREAKDOWN/.test(r.COSTTYPE)).reduce((s, r) => s + num(r.COST), 0),
          breakdown: pick(ws.rows).filter((r) => /BREAKDOWN/.test(r.COSTTYPE)).reduce((s, r) => s + num(r.COST), 0),
        };
        one.expense = one.trip + one.workshop + one.breakdown;
        one.profit = one.income - one.expense;
        one.perTrip = one.profit / one.trips;
        one.vs = vsStandard(one.perTrip, fleetStd);
        return {
          warnings: one.income <= 0 ? [`${one.truck}'s trips in this period are not invoiced yet, so its income shows as zero.`] : [],
          headline: `**${one.truck}** — ${int(one.trips)} trips, income ${money(one.income)}, total expense ${money(one.expense)}, profit **${money(one.profit)}**.`,
          kpis: [{ label: "Trips", value: int(one.trips) }, { label: "Income", value: money(one.income) }, { label: "Total expense", value: money(one.expense) }, { label: "Profit", value: money(one.profit) }],
          bullets: [
            `Trip expenses ${money(one.trip)}, workshop ${money(one.workshop)}, breakdowns ${money(one.breakdown)}.`,
            `Profit per trip ${money(one.perTrip)} — ${one.vs} vs the fleet standard of ${money(fleetStd)}.`,
          ],
          table: { columns: [{ key: "truck", label: "Truck" }, T.trips, T.income, { key: "trip", label: "Trip exp.", fmt: money, align: "right" }, { key: "workshop", label: "Workshop", fmt: money, align: "right" }, { key: "breakdown", label: "Breakdown", fmt: money, align: "right" }, T.profit, T.perTrip, T.vs], rows: [one] },
          chart: { title: `${one.truck} — income vs expense`, items: [{ label: one.truck, a: one.income, b: one.expense }] },
          followups: [`Status of ${one.truck}`],
          note: "Amounts in ZMW. Cancelled expense lines excluded.",
        };
      }

      // Fleet → funnel on the top 12 earners + top 12 spenders, then their workshop cost.
      const rows = await pnlFunnel(period, {
        incBy: ["VEHICLE"],
        expBy: ["VEHICLE"],
        key: (r) => norm(r.VEHICLE),
        label: (r) => clean(r.VEHICLE),
        limit: 12,
        variants: truckVariants,
      });
      const ws = await byKeys(WORKSHOP, "VEHICLE", rows.flatMap((r) => truckVariants(r.name)), { by: ["VEHICLE", "COSTTYPE"], aggs: [["SUM", WS, "COST"]], period, perKey: 2 });
      const wsBy = new Map();
      ws.forEach((r) => {
        const k = norm(r.VEHICLE);
        const x = wsBy.get(k) ?? { workshop: 0, breakdown: 0 };
        if (/BREAKDOWN/.test(r.COSTTYPE)) x.breakdown += num(r.COST);
        else x.workshop += num(r.COST);
        wsBy.set(k, x);
      });
      rows.forEach((x) => {
        const w = wsBy.get(x.key) ?? { workshop: 0, breakdown: 0 };
        x.truck = x.name;
        x.trip = x.expense;
        x.workshop = w.workshop;
        x.breakdown = w.breakdown;
        x.expense = x.trip + w.workshop + w.breakdown;
        x.profit = x.income - x.expense;
        x.perTrip = x.trips ? x.profit / x.trips : NaN;
        x.vs = vsStandard(x.perTrip, fleetStd);
      });
      rows.sort((a, b) => b.profit - a.profit);
      const losers = rows.filter((x) => x.profit < 0).sort((a, b) => a.profit - b.profit);
      return {
        warnings: warningsFrom(t, { workshop: true }),
        headline: rows[0] ? `Most profitable truck: **${rows[0].truck}** — ${money(rows[0].profit)} on ${int(rows[0].trips)} trips. Fleet profit before workshop ${money(t.profit)}.` : "No trips found for this period.",
        kpis: [
          { label: "Fleet income", value: money(t.income) },
          { label: "Trip expenses", value: money(t.tripExp) },
          { label: "Workshop + breakdown", value: money(t.workshop + t.breakdown) },
          { label: "Standard profit / trip", value: money(fleetStd) },
        ],
        bullets: [
          losers.length ? `**Losing money:** ${losers.slice(0, 3).map((x) => `${x.truck} (${money(x.profit)})`).join("; ")}.` : "None of the leading trucks made a loss.",
        ],
        advice: losers.length ? `Inspect ${losers[0].truck} first: compare its workshop history with the fleet before giving it more long-haul loads.` : null,
        table: {
          columns: [{ key: "truck", label: "Truck" }, T.trips, T.income, { key: "trip", label: "Trip exp.", fmt: money, align: "right" }, { key: "workshop", label: "Workshop", fmt: money, align: "right" }, { key: "breakdown", label: "Breakdown", fmt: money, align: "right" }, T.profit, T.perTrip, T.vs],
          rows: rows.slice(0, 10),
        },
        chart: { title: "Income vs total expense — top trucks", items: [...rows].sort((a, b) => b.income - a.income).slice(0, 10).map((x) => ({ label: x.truck, a: x.income, b: x.expense })) },
        followups: ["Email me this report with charts", "Which routes have the most breakdowns?"],
        note: "The 12 trucks with the most income. Total expense = trip + workshop + breakdown. Amounts in ZMW.",
        report: true,
      };
    },
  },
  {
    id: "delays",
    title: "Delays — loading vs offloading dates",
    examples: ["Which routes have the most delays?", "Show late trips in 2025"],
    match: (t) => /delay|late|transit|turnaround|offload|loading date|slow|days/.test(t),
    needs: ["period"],
    sources: ["Trip income (loading & offloading dates)"],
    async run({ period }) {
      // ONE request: the latest 200 offloaded trips of the period, 6 columns.
      // (The API can't subtract dates, so days are worked out here.)
      const { rows: sample } = await query(TRIP_INCOME, {
        cols: ["JOURNEYNO", "VEHICLE", "ROUTENAME", "DISTANCE", "LOADINGDATE", "OFFLOADINGDATE"],
        filters: [["OFFLOADINGDATE", "isnotnull"]],
        period,
        orderby: "LOADINGDATE",
        limit: 200,
      });
      const all = [];
      const byName = new Map();
      sample.forEach((x) => {
        const load = toDate(x.LOADINGDATE);
        const off = toDate(x.OFFLOADINGDATE);
        const d = load && off ? (off - load) / DAY : NaN;
        if (!(d >= 0 && d <= 180)) return;
        const name = clean(x.ROUTENAME) || "Unknown route";
        const trip = { journey: x.JOURNEYNO, vehicle: clean(x.VEHICLE), transit: d, km: num(x.DISTANCE) };
        all.push(trip);
        if (!byName.has(name)) byName.set(name, { name, km: trip.km, list: [] });
        byName.get(name).list.push(trip);
      });
      const perRoute = [...byName.values()].map((r) => ({ ...r, trips: r.list.length }));
      // Standard: median days per 1,000 km over the sample, so long and short routes compare fairly.
      const std = median(all.filter((x) => x.km > 0).map((x) => (x.transit / x.km) * 1000));
      const late = [];
      const rows = perRoute.map((r) => {
        const expected = r.km > 0 && Number.isFinite(std) ? (r.km / 1000) * std : median(r.list.map((x) => x.transit));
        const delayed = r.list.filter((x) => x.transit > Math.max(expected * 1.5, expected + 3));
        delayed.forEach((x) => late.push({ ...x, route: r.name, over: x.transit - expected }));
        return {
          name: r.name,
          trips: r.trips,
          sample: r.list.length,
          avg: r.list.reduce((s, x) => s + x.transit, 0) / (r.list.length || NaN),
          expected,
          delayed: delayed.length,
          share: r.list.length ? delayed.length / r.list.length : NaN,
          lostDays: delayed.reduce((s, x) => s + x.transit - expected, 0),
        };
      });
      rows.sort((a, b) => b.lostDays - a.lostDays);
      late.sort((a, b) => b.over - a.over);
      return {
        headline: rows[0] ? `Most delays: **${rows[0].name}** — ${rows[0].delayed} of its last ${rows[0].sample} trips were late, ${int(rows[0].lostDays)} days lost against the standard.` : "No offloaded trips in this period.",
        kpis: [
          { label: "Trips checked", value: int(all.length) },
          { label: "Late trips", value: int(late.length) },
          { label: "Standard", value: `${days(std)} / 1000 km` },
        ],
        bullets: [
          `A trip is late when it takes 1.5× the standard time for its distance and at least 3 days more.`,
          late[0] && `Worst trip: journey ${late[0].journey}, ${late[0].vehicle} on ${late[0].route} — ${days(late[0].transit)}, ${days(late[0].over)} over.`,
        ],
        advice: rows[0] ? `Check border and queue time and breakdowns on ${rows[0].name}.` : null,
        table: {
          columns: [
            T.route,
            { key: "sample", label: "Checked", fmt: int, align: "right" },
            { key: "avg", label: "Avg days", fmt: days, align: "right" },
            { key: "expected", label: "Standard", fmt: days, align: "right" },
            { key: "delayed", label: "Late", fmt: int, align: "right" },
            { key: "lostDays", label: "Days lost", fmt: int, align: "right" },
          ],
          rows: rows.slice(0, 10),
        },
        chart: { single: true, title: "Days lost to delays", fmt: (n) => `${int(n)} d`, items: rows.filter((r) => r.lostDays > 0).slice(0, 10).map((r) => ({ label: r.name, a: r.lostDays, detail: `${r.delayed} of ${r.sample} late · avg ${days(r.avg)} vs ${days(r.expected)}` })) },
        followups: ["Which routes have the most breakdowns?", "Which is the most profitable route?"],
        note: `Based on the latest ${all.length} offloaded trips in the period (one request).`,
      };
    },
  },
  {
    id: "breakdowns",
    title: "Breakdowns by route and truck",
    examples: ["Which route has the most breakdowns?", "Breakdowns in 2025"],
    match: (t) => /breakdown|broke|break down|failure/.test(t),
    needs: ["period"],
    sources: ["Workshop costs (breakdown expenses)", "Trip income (to place each breakdown on a route)"],
    async run({ period }) {
      const BD = { COSTTYPE: "BREAKDOWN EXPENSES" };
      // 1) the 20 trucks with the most breakdown lines  2) total jobs + cost (tiny)
      const [topTrucks, costTotal] = await Promise.all([
        query(WORKSHOP, { by: ["VEHICLE"], aggs: [["COUNT", "*", "LINES"], ["SUM", WS, "COST"]], where: BD, period, orderby: "LINES", limit: 20 }),
        query(WORKSHOP, { by: ["COSTTYPE"], aggs: [["SUM", WS, "COST"], ["COUNT", "*", "LINES"]], where: BD, period, limit: 1 }),
      ]);
      const names = topTrucks.rows.map((r) => r.VEHICLE);
      if (!names.length) return { headline: "No breakdown jobs found in this period.", note: "" };
      // 3) their breakdown jobs (date + cost)  4) their routes with trip windows
      const tripOnly = Object.keys(period?.scope ?? {}).some((k) => !SCOPE_COLS[k]?.[WORKSHOP]);
      const [jobs, windows] = await Promise.all([
        byKeys(WORKSHOP, "VEHICLE", names, { by: ["VEHICLE", "JOBNO"], aggs: [["MIN", "TRANSDATE", "AT"], ["SUM", WS, "COST"]], where: BD, period, perKey: 8 }),
        byKeys(TRIP_INCOME, "VEHICLE", names.flatMap(truckVariants), {
          by: ["VEHICLE", "ROUTEID", "ROUTENAME"],
          aggs: [["COUNT", "*", "N"], ["MIN", "LOADINGDATE", "FIRST"], ["MAX", "OFFLOADINGDATE", "LAST"]],
          period,
          shiftFromDays: 90,
          perKey: 3,
        }),
      ]);
      const winBy = new Map();
      windows.forEach((w) => {
        const k = norm(w.VEHICLE);
        const first = toDate(w.FIRST);
        const last = toDate(w.LAST) ?? (first && new Date(first.getTime() + 45 * DAY));
        if (!winBy.has(k)) winBy.set(k, []);
        winBy.get(k).push({ id: String(w.ROUTEID), route: clean(w.ROUTENAME), first, last });
      });
      const byRoute = new Map();
      const byTruck = new Map();
      let counted = 0;
      for (const j of jobs) {
        const at = toDate(j.AT);
        const k = norm(j.VEHICLE);
        // The route whose trip window (first load → last offload) contains the breakdown; tightest window wins.
        const win = at && (winBy.get(k) ?? []).filter((w) => w.first && w.last && at >= w.first && at <= w.last).sort((a, b) => a.last - a.first - (b.last - b.first))[0];
        if (tripOnly && !win) continue;
        counted += 1;
        const route = win ? win.route : "Not on a trip (yard / between trips)";
        const r = byRoute.get(route) ?? { name: route, id: win?.id, breakdowns: 0, cost: 0 };
        r.breakdowns += 1;
        r.cost += num(j.COST);
        byRoute.set(route, r);
        const tk = byTruck.get(clean(j.VEHICLE)) ?? { truck: clean(j.VEHICLE), n: 0, cost: 0 };
        tk.n += 1;
        tk.cost += num(j.COST);
        byTruck.set(clean(j.VEHICLE), tk);
      }
      const rows = [...byRoute.values()].sort((a, b) => b.breakdowns - a.breakdowns).slice(0, 10);
      // 5) trips on those routes in the period (one `in` request) → breakdowns per 100 trips
      const tripsOn = await byKeys(TRIP_INCOME, "ROUTEID", rows.map((r) => r.id).filter(Boolean), { by: ["ROUTEID"], aggs: [["COUNT", "*", "TRIPS"]], period });
      const tripsBy = new Map(tripsOn.map((r) => [String(r.ROUTEID), num(r.TRIPS)]));
      rows.forEach((r) => {
        r.trips = r.id ? tripsBy.get(r.id) ?? 0 : NaN;
        r.per100 = r.trips ? (r.breakdowns / r.trips) * 100 : NaN;
      });
      const trucks = [...byTruck.values()].sort((a, b) => b.n - a.n);
      const allLines = num(costTotal.rows[0]?.LINES);
      const coveredLines = topTrucks.rows.reduce((s2, r) => s2 + num(r.LINES), 0);
      const coverage = allLines ? coveredLines / allLines : NaN;
      const top = rows.find((r) => r.id) ?? rows[0];
      return {
        headline: top ? `Most breakdowns: **${top.name}** — ${top.breakdowns} breakdowns costing ${money(top.cost)}${top.trips ? ` (${top.per100.toFixed(1)} per 100 trips)` : ""}.` : "No breakdown jobs found in this period.",
        kpis: [
          { label: "Breakdowns counted", value: int(counted) },
          { label: "Breakdown cost (all)", value: money(costTotal.rows[0]?.COST) },
          { label: "Covered here", value: pct(coverage) },
        ],
        bullets: [
          trucks[0] && `Trucks breaking down most: ${trucks.slice(0, 3).map((x) => `${x.truck} (${x.n}×, ${money(x.cost)})`).join("; ")}.`,
        ],
        advice: trucks[0] ? `Schedule a full inspection for ${trucks[0].truck} and review service intervals for trucks on ${top?.name ?? "the worst route"}.` : null,
        table: {
          columns: [T.route, { key: "breakdowns", label: "Breakdowns", fmt: int, align: "right" }, { key: "cost", label: "Cost", fmt: money, align: "right" }, T.trips, { key: "per100", label: "Per 100 trips", fmt: (n) => (Number.isFinite(n) ? n.toFixed(1) : "—"), align: "right" }],
          rows,
        },
        chart: { single: true, title: "Breakdowns per route — top 10", fmt: int, items: rows.map((r) => ({ label: r.name, a: r.breakdowns, detail: `${r.breakdowns} breakdowns · ${money(r.cost)}` })) },
        followups: ["Which routes have the most delays?", "Truck wise income and expense"],
        note: `Based on the 20 trucks with the most breakdowns (${pct(coverage)} of all breakdown cost lines). A breakdown is placed on the route whose trip window contains its date. (One request would do it if the workshop view had a route column.)`,
      };
    },
  },
  {
    id: "shortages",
    title: "Cargo shortages — loaded vs delivered",
    examples: ["Which routes lose the most cargo?", "Shortages in 2025"],
    match: (t) => /shortage|short|cargo loss|lost cargo|delivered less|qty|quantity|tonnage/.test(t),
    needs: ["period"],
    sources: ["Trip income (quantity loaded / offloaded / billed)"],
    async run({ period }) {
      // Busiest 15 route+unit groups by quantity loaded; the server sums loaded / delivered / billed.
      const { rows: g } = await query(TRIP_INCOME, {
        by: ["ROUTENAME", "UOM"],
        aggs: [["SUM", "QTYLOADED", "LOADED"], ["SUM", "QTYOFFLOADED", "DELIVERED"], ["SUM", "QTYBILLED", "BILLED"], ["COUNT", "*", "TRIPS"]],
        filters: [["OFFLOADINGDATE", "isnotnull"]],
        period,
        orderby: "LOADED",
        limit: 15,
      });
      const rows = g
        .map((r) => {
          const loaded = num(r.LOADED);
          const short = loaded - num(r.DELIVERED);
          return { name: clean(r.ROUTENAME), uom: clean(r.UOM), trips: num(r.TRIPS), loaded, delivered: num(r.DELIVERED), billed: num(r.BILLED), short, rate: loaded ? short / loaded : NaN };
        })
        .sort((a, b) => b.rate - a.rate);
      const worst = rows[0];
      const q = (n, u) => `${int(n)} ${u.toLowerCase()}`;
      return {
        headline: worst && worst.short > 0 ? `Biggest shortage: **${worst.name}** — ${q(worst.short, worst.uom)} short of ${q(worst.loaded, worst.uom)} loaded (${(worst.rate * 100).toFixed(2)}%).` : "No shortages on the busiest routes in this period.",
        bullets: rows.filter((r) => r.short > 0).slice(1, 3).map((r) => `${r.name}: ${q(r.short, r.uom)} short (${(r.rate * 100).toFixed(2)}%).`),
        table: {
          columns: [T.route, { key: "uom", label: "Unit" }, T.trips, { key: "loaded", label: "Loaded", fmt: int, align: "right" }, { key: "delivered", label: "Delivered", fmt: int, align: "right" }, { key: "short", label: "Short", fmt: int, align: "right" }, { key: "rate", label: "Short %", fmt: (n) => (Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : "—"), align: "right" }],
          rows: rows.slice(0, 10),
        },
        chart: { single: true, title: "Shortage % — busiest routes", fmt: (n) => `${(n * 100).toFixed(2)}%`, items: rows.slice(0, 10).map((r) => ({ label: `${r.name} (${r.uom})`, a: Math.max(0, r.rate), detail: `${q(r.short, r.uom)} short of ${q(r.loaded, r.uom)}` })) },
        followups: ["Which is the most profitable route?"],
        note: "The 15 busiest route + unit groups by quantity loaded, offloaded trips only.",
      };
    },
  },
  {
    id: "downtime",
    title: "Workshop downtime — longest jobs",
    examples: ["Which trucks spent longest in the workshop?", "Downtime in 2025"],
    match: (t) => /downtime|in the yard|hours in|longest.*workshop|off the road|idle in workshop/.test(t),
    needs: ["period"],
    sources: ["Workshop costs (hours in yard per job)"],
    async run({ period }) {
      // One request: jobs ranked by hours in the yard (HRSINYARD repeats per line, so MAX per job).
      const { rows: g } = await query(WORKSHOP, {
        by: ["VEHICLE", "JOBNO", "JOBDESCRIPTION", "JOBSTATUS"],
        aggs: [["MAX", "HRSINYARD", "HRS"], ["SUM", WS, "COST"], ["MIN", "JOBSTARTDATE", "START"]],
        filters: [["TRUCKTYPE", "eq", "PRIME MOVER"]],
        period,
        orderby: "HRS",
        limit: 10,
      });
      const rows = g.map((r) => ({ truck: clean(r.VEHICLE), job: r.JOBNO, desc: clean(r.JOBDESCRIPTION) || "—", status: clean(r.JOBSTATUS), hrs: num(r.HRS), daysOff: num(r.HRS) / 24, cost: num(r.COST), start: fmtDate(toDate(r.START)) }));
      const top = rows[0];
      return {
        headline: top ? `Longest in the workshop: **${top.truck}** — ${days(top.daysOff)} on job ${top.job} (${top.desc}).` : "No workshop jobs in this period.",
        bullets: rows.slice(1, 3).map((r) => `${r.truck}: ${days(r.daysOff)} — ${r.desc}.`),
        table: {
          columns: [{ key: "truck", label: "Truck" }, { key: "job", label: "Job" }, { key: "desc", label: "Work" }, { key: "start", label: "Started" }, { key: "daysOff", label: "Days in yard", fmt: days, align: "right" }, { key: "cost", label: "Cost", fmt: money, align: "right" }, { key: "status", label: "Status" }],
          rows,
        },
        chart: { single: true, title: "Days in the workshop — longest 10 jobs", fmt: days, items: rows.map((r) => ({ label: `${r.truck} · job ${r.job}`, a: r.daysOff, detail: `${days(r.daysOff)} · ${r.desc}` })) },
        followups: ["Which routes have the most breakdowns?"],
        note: "Trucks only (trailers excluded). Hours in yard as recorded on the workshop job.",
      };
    },
  },
  {
    id: "clients",
    noScope: ["client"],
    title: "Client profitability",
    examples: ["Which client is most profitable?", "Top customers last year"],
    match: (t) => /client|customer/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses"],
    run: async ({ period }) => ({ ...(await pnlAnswer(period, { col: "CLIENTNAME", label: "client" })), followups: ["Which is the most profitable route?"] }),
  },
  {
    id: "drivers",
    noScope: ["driver"],
    title: "Driver performance",
    examples: ["Which driver brings the most profit?"],
    match: (t) => /driver/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses"],
    run: async ({ period }) => ({ ...(await pnlAnswer(period, { col: "DRIVER", label: "driver" })), followups: ["Which routes have the most delays?"] }),
  },
  {
    id: "expense_types",
    title: "Where trip money is spent",
    examples: ["What are the biggest trip expenses?", "Expense types in 2025"],
    match: (t) => /expense type|biggest expense|where.*(money|spen)|trip expense|tolls?|peage|mileage|fuel/.test(t),
    needs: ["period"],
    sources: ["Trip expenses"],
    async run({ period }) {
      const [t, top] = await Promise.all([
        fleetTotals(period, { withIncome: false }),
        query(TRIP_EXPENSES, { by: ["EXPENSETYPE"], aggs: [["SUM", EXP, "EXP"], ["COUNT", "*", "LINES"]], period, orderby: "EXP", limit: 10 }),
      ]);
      const rows = top.rows.map((r) => ({ type: clean(r.EXPENSETYPE) || "Unspecified", expense: num(r.EXP), lines: num(r.LINES), share: t.tripExp ? num(r.EXP) / t.tripExp : NaN }));
      const top10 = rows.reduce((s, r) => s + r.expense, 0);
      return {
        headline: rows[0] ? `Biggest trip expense: **${rows[0].type}** — ${money(rows[0].expense)} (${pct(rows[0].share)} of ${money(t.tripExp)}).` : "No trip expenses in this period.",
        kpis: [{ label: "Trip expenses", value: money(t.tripExp) }, { label: "Expense types", value: int(top.total) }, { label: "Top 10 share", value: pct(t.tripExp ? top10 / t.tripExp : NaN) }],
        bullets: [`Top 5: ${rows.slice(0, 5).map((r) => `${r.type} (${pct(r.share)})`).join("; ")}.`],
        table: { columns: [{ key: "type", label: "Expense type" }, { key: "expense", label: "Amount", fmt: money, align: "right" }, { key: "share", label: "Share", fmt: pct, align: "right" }, { key: "lines", label: "Entries", fmt: int, align: "right" }], rows },
        chart: { single: true, title: "Trip expenses by type — top 10 (ZMW)", items: rows.map((r) => ({ label: r.type, a: r.expense, detail: `${money(r.expense)} · ${pct(r.share)}` })) },
        followups: ["Which is the most profitable route?"],
        note: "Cancelled expense lines excluded. Amounts in ZMW.",
      };
    },
  },
  {
    id: "workshop",
    title: "Workshop spend — parts and items",
    examples: ["Which spare parts cost the most?", "Workshop spend in 2025"],
    match: (t) => /workshop|spare|part|item|tyre|stock|maintenance|repair/.test(t),
    needs: ["period"],
    sources: ["Workshop costs"],
    async run({ period }) {
      const [t, top] = await Promise.all([
        fleetTotals(period, { withIncome: false, withExpense: false, withWorkshop: true }),
        query(WORKSHOP, { by: ["ITEMNAME"], aggs: [["SUM", WS, "COST"], ["SUM", "QTYISSUED", "QTY"]], period, orderby: "COST", limit: 10 }),
      ]);
      const total = t.workshop + t.breakdown;
      const rows = top.rows.map((r) => ({ item: clean(r.ITEMNAME) || "Unspecified", cost: num(r.COST), qty: num(r.QTY), share: total ? num(r.COST) / total : NaN }));
      return {
        warnings: warningsFrom(t, { workshop: true }).slice(1),
        headline: rows[0] ? `Biggest workshop cost: **${rows[0].item}** — ${money(rows[0].cost)} (${pct(rows[0].share)} of ${money(total)}).` : "No workshop costs in this period.",
        kpis: [{ label: "Workshop spend", value: money(total) }, { label: "Different items", value: int(top.total) }],
        bullets: [`Top 5: ${rows.slice(0, 5).map((r) => `${r.item} (${money(r.cost)})`).join("; ")}.`],
        table: { columns: [{ key: "item", label: "Item" }, { key: "cost", label: "Cost", fmt: money, align: "right" }, { key: "share", label: "Share", fmt: pct, align: "right" }, { key: "qty", label: "Qty", fmt: int, align: "right" }], rows },
        chart: { single: true, title: "Workshop spend by item — top 10 (ZMW)", items: rows.map((r) => ({ label: r.item, a: r.cost, detail: `${money(r.cost)} · ${pct(r.share)}` })) },
        followups: ["Truck wise income and expense", "Which routes have the most breakdowns?"],
        note: "Amounts in ZMW.",
      };
    },
  },
  {
    id: "monthly",
    title: "Month-by-month income vs expenses",
    examples: ["Monthly income vs expense for 2025", "Show the trend this year"],
    match: (t) => /month|trend|over time|season/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses", "Workshop costs"],
    async run({ period }) {
      // 3 requests: expenses by PERIOD (2), income totalled per DAY (1 — trip income has no month column).
      const [exp, ws, inc] = await Promise.all([
        query(TRIP_EXPENSES, { by: ["PERIOD"], aggs: [["SUM", EXP, "EXP"]], period, limit: 13 }),
        query(WORKSHOP, { by: ["PERIOD"], aggs: [["SUM", WS, "COST"]], period, limit: 13 }),
        query(TRIP_INCOME, { by: ["LOADINGDATE"], aggs: [["SUM", INC, "INC"]], period, limit: 400 }),
      ]);
      const incBy = new Map();
      inc.rows.forEach((r) => {
        const d = toDate(r.LOADINGDATE);
        if (d) incBy.set(d.toISOString().slice(0, 7), (incBy.get(d.toISOString().slice(0, 7)) ?? 0) + num(r.INC));
      });
      const expBy = new Map(exp.rows.map((r) => [r.PERIOD, num(r.EXP)]));
      const wsBy = new Map(ws.rows.map((r) => [r.PERIOD, num(r.COST)]));
      const months = [];
      const from = new Date(`${period.from}T00:00:00Z`);
      const to = new Date(`${period.to}T00:00:00Z`);
      for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= to && months.length < 13; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
      const rows = months.map((m) => {
        const income = incBy.get(m) ?? 0;
        const trip = expBy.get(m) ?? 0;
        const workshop = wsBy.get(m) ?? 0;
        return { month: m, income, trip, workshop, expense: trip + workshop, profit: income - trip - workshop };
      });
      const avg = rows.reduce((s, r) => s + r.profit, 0) / (rows.length || NaN);
      rows.forEach((r) => (r.vs = vsStandard(r.profit, avg)));
      const best = [...rows].sort((a, b) => b.profit - a.profit)[0];
      const worst = [...rows].sort((a, b) => a.profit - b.profit)[0];
      return {
        headline: best ? `Best month: **${best.month}** (${money(best.profit)} profit). Weakest: **${worst.month}** (${money(worst.profit)}).` : "No data in this period.",
        kpis: [{ label: "Months", value: int(rows.length) }, { label: "Average month profit", value: money(avg) }],
        bullets: [`${rows.filter((r) => r.profit < 0).length} month(s) made a loss.`],
        table: { columns: [{ key: "month", label: "Month" }, T.income, { key: "trip", label: "Trip exp.", fmt: money, align: "right" }, { key: "workshop", label: "Workshop", fmt: money, align: "right" }, T.profit, T.vs], rows },
        chart: { title: "Income vs expense by month", items: rows.map((r) => ({ label: r.month, a: r.income, b: r.expense })) },
        followups: ["Which is the most profitable route?"],
        note: "Expense = trip expenses (cancelled excluded) + workshop costs. Amounts in ZMW.",
      };
    },
  },
  {
    id: "email_report",
    noScope: ["truck"],
    title: "Report with charts (truck-wise income vs expenses)",
    examples: ["Email me a report with charts on expenses vs income truck wise for 2026"],
    match: (t) => /email|e-mail|mail|send.*report|report/.test(t),
    needs: ["period"],
    sources: ["Trip income", "Trip expenses", "Workshop costs"],
    async run(ctx) {
      const out = await INTENTS.find((i) => i.id === "truck_pnl").run(ctx);
      return { ...out, report: true };
    },
  },
  ...PURCHASE_INTENTS,
];

export const getIntent = (id) => INTENTS.find((i) => i.id === id);

export function detectIntent(text) {
  const t = String(text).toLowerCase();
  if (/what can|help|which questions|what.*ask|options|menu/.test(t)) return "help";
  if (getIntent("truck_status").match(t)) return "truck_status";
  // The topic decides the answer ("email me the breakdowns" → breakdowns); email_report only when no topic is named.
  // Stock and purchase questions first — their words ("stock", "supplier",
  // "bought") never appear in fleet questions, while "month"/"cost" do.
  for (const p of PURCHASE_INTENTS) if (p.match(t)) return p.id;
  const order = ["breakdowns", "downtime", "shortages", "delays", "best_route", "route_costs", "truck_pnl", "clients", "drivers", "monthly", "expense_types", "workshop", "email_report"];
  for (const id of order) if (getIntent(id).match(t)) return id;
  return null;
}
