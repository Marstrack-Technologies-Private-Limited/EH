import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowUp, Bot, Download, Loader2, Mail, Maximize2, Mic, Minimize2, Package, RotateCcw, Check, Route as RouteIcon, ShoppingCart, Sparkles, SquarePen, Truck, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { cn } from "@/lib/utils.js";
import {
  INTENTS,
  detectIntent,
  findRoutes,
  getIntent,
  DATA_START,
  MAX_RANGE_MONTHS,
  parsePeriod,
  presetPeriods,
  rangeError,
  topRoutes,
  norm,
} from "@/lib/insights-engine.js";
import { recentSuppliers, searchSuppliers, supplierForOrder } from "@/lib/purchases-engine.js";
import { ORDER_DIVISIONS, PAY_MODES, createPurchaseOrder, orderTotals } from "@/api/purchase-order.js";
import { ACTIVITY_EVENT } from "@/api/insights-api.js";
import { GUARD_REPLIES, guardQuestion } from "@/lib/question-guard.js";
import { gptEnabled, keyColumns, gptNarrate, gptPeriod, gptUnderstand } from "@/api/openai-router.js";
import { EMAIL_RE, isEmail, sendMail } from "@/api/mail.js";
import { buildEmail, emailSubject } from "@/lib/insights-email.js";

/* ----------------------------------------------------------- small pieces */

/** Renders **bold** segments; everything else is plain text. */
function Rich({ text }) {
  if (!text) return null;
  return String(text)
    .split("**")
    .map((part, i) => (i % 2 ? <strong key={i} className="font-semibold text-foreground">{part}</strong> : <span key={i}>{part}</span>));
}

const INCOME_CLS = "bg-[#2a78d6] dark:bg-[#3987e5]";
const EXPENSE_CLS = "bg-[#eb6834] dark:bg-[#d95926]";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** Income vs expense, horizontal grouped bars — readable at 360px. */
const IncomeExpenseChart = memo(function IncomeExpenseChart({ chart: raw }) {
  const [hover, setHover] = useState(null);
  // Zero rows add nothing to a chart (they stay in the table).
  const chart = raw && { ...raw, items: (raw.items ?? []).filter((i) => i.a > 0 || i.b > 0) };
  if (!chart?.items?.length) return null;
  if (chart.single) return <SingleBarChart chart={chart} hover={hover} setHover={setHover} />;
  const max = Math.max(...chart.items.flatMap((i) => [i.a, i.b]), 1);
  return (
    <figure className="rounded-xl border bg-card p-3">
      <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{chart.title}</span>
        <span className="flex gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><i className={cn("size-2.5 rounded-sm", INCOME_CLS)} />Income</span>
          <span className="flex items-center gap-1"><i className={cn("size-2.5 rounded-sm", EXPENSE_CLS)} />Expense</span>
        </span>
      </figcaption>
      <ul className="space-y-2.5">
        {chart.items.map((it, idx) => (
          <li
            key={`${it.label}-${idx}`}
            tabIndex={0}
            onMouseEnter={() => setHover(idx)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(idx)}
            onBlur={() => setHover(null)}
            onClick={() => setHover(hover === idx ? null : idx)}
            className={cn("rounded-md px-1 py-0.5 outline-none", hover === idx && "bg-muted")}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-foreground">{it.label}</span>
              <span className={cn("shrink-0 tabular-nums", it.a - it.b < 0 ? "text-destructive" : "text-muted-foreground")}>
                {hover === idx
                  ? `In ${compact.format(it.a)} · Out ${compact.format(it.b)} · ${it.a - it.b < 0 ? "Loss" : "Profit"} ${compact.format(Math.abs(it.a - it.b))}`
                  : `${it.a - it.b < 0 ? "−" : ""}${compact.format(Math.abs(it.a - it.b))}`}
              </span>
            </div>
            <div className="mt-1 space-y-0.5">
              <div className={cn("h-2 rounded-r-[4px]", INCOME_CLS)} style={{ width: `${Math.max(0.5, (it.a / max) * 100)}%` }} />
              <div className={cn("h-2 rounded-r-[4px]", EXPENSE_CLS)} style={{ width: `${Math.max(0.5, (it.b / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">Number on the right = profit (ZMW). Tap a row for details.</p>
    </figure>
  );
});

/** One measure per row (days lost, breakdowns, spend). Single series → no legend; the title names it. */
function SingleBarChart({ chart, hover, setHover }) {
  const max = Math.max(...chart.items.map((i) => i.a), 1);
  const fmt = chart.fmt ?? ((n) => compact.format(n));
  return (
    <figure className="rounded-xl border bg-card p-3">
      <figcaption className="mb-2 text-sm font-semibold">{chart.title}</figcaption>
      <ul className="space-y-2">
        {chart.items.map((it, idx) => (
          <li
            key={`${it.label}-${idx}`}
            tabIndex={0}
            onMouseEnter={() => setHover(idx)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(idx)}
            onBlur={() => setHover(null)}
            className={cn("rounded-md px-1 py-0.5 outline-none", hover === idx && "bg-muted")}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-foreground">{it.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{hover === idx && it.detail ? it.detail : fmt(it.a)}</span>
            </div>
            <div className={cn("mt-1 h-2 rounded-r-[4px]", INCOME_CLS)} style={{ width: `${Math.max(0.5, (it.a / max) * 100)}%` }} />
          </li>
        ))}
      </ul>
    </figure>
  );
}

const PAGE = 5;

/** Cards on mobile, table from md up. 5 rows per page. */
const DataTable = memo(function DataTable({ table }) {
  const [page, setPage] = useState(0);
  if (!table?.rows?.length) return null;
  const pages = Math.ceil(table.rows.length / PAGE);
  const rows = table.rows.slice(page * PAGE, page * PAGE + PAGE);
  const [first, ...rest] = table.columns;
  const show = (c, r) => (c.fmt ? c.fmt(r[c.key]) : (r[c.key] ?? "—"));
  return (
    <div className="space-y-2">
      <ul className="space-y-2 md:hidden">
        {rows.map((r, i) => (
          <li key={i} className="rounded-xl border bg-card p-3">
            <p className="mb-1.5 text-sm font-semibold">{show(first, r)}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {rest.map((c) => (
                <div key={c.key} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{c.label}</dt>
                  <dd className="text-right tabular-nums">{show(c, r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden max-h-[28rem] overflow-auto rounded-xl border md:block">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {table.columns.map((c) => (
                <th key={c.key} className={cn("whitespace-nowrap px-3 py-2 font-semibold", c.align === "right" ? "text-right" : "text-left")}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                {table.columns.map((c) => (
                  <td key={c.key} className={cn("px-3 py-1.5", c.align === "right" ? "whitespace-nowrap text-right tabular-nums" : "max-w-72 truncate")}>{show(c, r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <Button variant="outline" size="sm" className="min-h-11" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="tabular-nums">{page * PAGE + 1}–{Math.min(table.rows.length, page * PAGE + PAGE)} of {table.rows.length}</span>
          <Button variant="outline" size="sm" className="min-h-11" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
});

function Chips({ items, onPick, disabled }) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((it) => (
        <button
          key={it.key ?? it.label}
          type="button"
          disabled={disabled}
          onClick={() => onPick(it)}
          className="min-h-11 rounded-full border bg-background px-4 text-left text-sm transition-colors hover:bg-accent disabled:opacity-50"
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- report file */

const strip = (s) => String(s ?? "").replaceAll("**", "");
const esc = (s) => strip(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function buildReportHtml(out, intent, period) {
  const max = Math.max(...(out.chart?.items ?? []).flatMap((i) => [i.a, i.b ?? 0]), 1);
  const bars = (out.chart?.items ?? [])
    .map((i) =>
      out.chart.single
        ? `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between;font-size:12px"><span>${esc(i.label)}</span><span>${esc(i.detail ?? compact.format(i.a))}</span></div>
<div style="height:8px;background:#2a78d6;border-radius:0 4px 4px 0;width:${(i.a / max) * 100}%;margin-top:3px"></div></div>`
        : `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between;font-size:12px"><span>${esc(i.label)}</span><span>Income ${compact.format(i.a)} · Expense ${compact.format(i.b)} · ${i.a - i.b < 0 ? "Loss" : "Profit"} ${compact.format(Math.abs(i.a - i.b))}</span></div>
<div style="height:8px;background:#2a78d6;border-radius:0 4px 4px 0;width:${(i.a / max) * 100}%;margin-top:3px"></div>
<div style="height:8px;background:#eb6834;border-radius:0 4px 4px 0;width:${(i.b / max) * 100}%;margin-top:2px"></div></div>`,
    )
    .join("");
  const cols = keyColumns(out.table.columns);
  const head = cols.map((c) => `<th style="text-align:${c.align === "right" ? "right" : "left"};padding:6px 8px;background:#f1f1ef">${esc(c.label)}</th>`).join("");
  const body = out.table.rows
    .slice(0, 5)
    .map((r) => `<tr>${cols.map((c) => `<td style="padding:5px 8px;border-top:1px solid #e5e5e2;text-align:${c.align === "right" ? "right" : "left"}">${esc(c.fmt ? c.fmt(r[c.key]) : (r[c.key] ?? "—"))}</td>`).join("")}</tr>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(intent.title)}</title></head>
<body style="font-family:system-ui,sans-serif;color:#1f1f1e;max-width:960px;margin:24px auto;padding:0 16px">
<h1 style="font-size:20px">${esc(intent.title)}</h1>
<p style="color:#666">Period: ${esc(period?.label ?? "All time")} · Generated ${new Date().toLocaleString()}</p>
${(out.warnings ?? []).map((w) => `<p style="background:#fff4e0;border:1px solid #f0c36d;border-radius:8px;padding:8px 12px">⚠ Data check: ${esc(w)}</p>`).join("")}<p>${esc(out.headline)}</p>
<div style="display:flex;flex-wrap:wrap;gap:12px">${(out.kpis ?? []).map((k) => `<div style="border:1px solid #e5e5e2;border-radius:10px;padding:8px 12px"><div style="font-size:11px;color:#666">${esc(k.label)}</div><div style="font-weight:600">${esc(k.value)}</div></div>`).join("")}</div>
<ul>${(out.bullets ?? []).filter(Boolean).map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
${out.advice ? `<p><b>Advice:</b> ${esc(out.advice)}</p>` : ""}
${bars ? `<h2 style="font-size:16px">${esc(out.chart.title)}</h2>${out.chart.single ? "" : '<p style="font-size:12px"><span style="color:#2a78d6">■</span> Income &nbsp; <span style="color:#eb6834">■</span> Expense</p>'}${bars}` : ""}
<h2 style="font-size:16px">Top 5 of ${out.table.rows.length}</h2>
<div style="overflow-x:auto"><table style="border-collapse:collapse;font-size:12px;width:100%"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
<p style="color:#666;font-size:12px">${esc(out.note ?? "")}</p></body></html>`;
}

function downloadReport(out, intent, period) {
  const blob = new Blob([buildReportHtml(out, intent, period)], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${intent.id}-${(period?.label ?? "all-time").replace(/[^\w-]+/g, "-")}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------------------------------------------------------- messages */

const STARTERS = [
  "Which route is the most profitable this year?",
  "Truck-wise income vs expenses for 2026",
  "Which routes have the most breakdowns in 2025?",
  "Items with less than 10 left",
];

/** Short greeting + 3 starters. Everything else the user just types. */
function HelpList({ onAsk, intro }) {
  return (
    <div className="space-y-3">
      <p>
        {intro ?? "Hi! Ask me anything about your fleet — routes, trucks, clients, drivers, income, expenses, breakdowns or delays."}
      </p>
      <Chips items={STARTERS.map((label) => ({ label }))} onPick={(c) => onAsk(c.label)} />
    </div>
  );
}

/** 3 quick periods; custom dates only on request. */
function PeriodAsk({ onPick, done }) {
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const presets = useMemo(() => presetPeriods().slice(0, 3), []);
  const today = new Date().toISOString().slice(0, 10);
  // Live check as soon as both dates are set — e.g. "That's 26 months — you can pick up to 12 months".
  const error = from && to ? rangeError({ from, to }) : null;
  return (
    <div className="space-y-3">
      <p>Which period should I look at?</p>
      <Chips items={presets} onPick={onPick} disabled={done} />
      {!custom ? (
        !done && (
          <button type="button" className="min-h-11 text-sm text-primary underline-offset-4 hover:underline" onClick={() => setCustom(true)}>
            Other dates…
          </button>
        )
      ) : (
        <div className="space-y-2 rounded-2xl border bg-muted/30 p-3">
          <p className="text-xs text-muted-foreground">Pick a range of up to {MAX_RANGE_MONTHS} months.</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-xs font-medium">
              From
              <Input
                type="date"
                value={from}
                min={DATA_START}
                max={to || today}
                onChange={(e) => setFrom(e.target.value)}
                disabled={done}
                className="mt-1 h-11"
              />
            </label>
            <label className="text-xs font-medium">
              To
              <Input
                type="date"
                value={to}
                min={from || DATA_START}
                max={today}
                onChange={(e) => setTo(e.target.value)}
                disabled={done}
                className="mt-1 h-11"
              />
            </label>
            <Button className="min-h-11" disabled={done || !from || !to || Boolean(error)} onClick={() => onPick({ label: `${from} to ${to}`, from, to })}>
              OK
            </Button>
          </div>
          {error && (
            <p role="alert" className="flex items-center gap-1.5 text-sm text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------- working indicator */

const PHASE_WORDS = {
  understand: ["Reading your question", "Spotting dates and names", "Choosing the right data"],
  fetch: ["Fetching", "Filtering", "Grouping", "Ranking", "Comparing with the fleet", "Crunching the numbers"],
  write: ["Writing the answer", "Summarising", "Adding advice"],
};
const INTENT_WORDS = {
  breakdowns: ["Counting breakdowns", "Matching jobs to trips"],
  delays: ["Measuring transit days", "Checking loading vs offloading"],
  shortages: ["Comparing loaded vs delivered"],
  downtime: ["Measuring time in the yard"],
  best_route: ["Ranking routes by profit"],
  route_costs: ["Adding up this route"],
  truck_pnl: ["Ranking trucks by profit"],
  truck_status: ["Finding the last trips and jobs"],
  expense_types: ["Categorising expenses"],
  workshop: ["Categorising workshop costs"],
  monthly: ["Building the monthly trend"],
  clients: ["Ranking clients"],
  drivers: ["Ranking drivers"],
  low_stock: ["Checking stock levels", "Finding the lowest items"],
  stock_runout: ["Checking stock levels"],
  item_price: ["Finding the last purchases"],
  purchase_suppliers: ["Ranking suppliers"],
  purchase_categories: ["Categorising purchases"],
  purchase_items: ["Counting items bought"],
  purchase_monthly: ["Building the monthly trend"],
  order_suppliers: ["Finding your recent suppliers"],
  order_items: ["Looking up the supplier", "Finding last prices"],
};

/** Live steps from the API layer: each request shows as running, then ✓ with its row count. */
function useActivity(active) {
  const [steps, setSteps] = useState([]);
  useEffect(() => {
    if (!active) return undefined;
    const on = (e) => {
      const d = e.detail;
      setSteps((list) => (d.state === "run" ? [...list, d] : list.map((x) => (x.id === d.id ? { ...x, ...d, label: x.label } : x))));
    };
    window.addEventListener(ACTIVITY_EVENT, on);
    return () => window.removeEventListener(ACTIVITY_EVENT, on);
  }, [active]);
  return steps;
}

/**
 * Working state: a spinning ring, a shimmering status word that changes every
 * 2 s, elapsed seconds, and (while fetching) the real requests as they run.
 * compact = one inline line (used while the reply is being written).
 */
function Working({ phase, intentId, sources, compact = false }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const steps = useActivity(phase === "fetch");
  const words = phase === "fetch" ? [...(INTENT_WORDS[intentId] ?? []), ...PHASE_WORDS.fetch] : PHASE_WORDS[phase];
  const word = words[Math.floor(tick / 2) % words.length];
  const spinner = (
    <span className={cn("relative grid shrink-0 place-items-center", compact ? "size-5" : "size-11")}>
      <span className="absolute inset-0 animate-spin rounded-full border-2 border-primary/15 border-t-primary motion-reduce:animate-none" />
      <Sparkles className={cn("text-primary motion-safe:animate-pulse", compact ? "size-2.5" : "size-4")} />
    </span>
  );
  if (compact) {
    return (
      <p role="status" className="flex items-center gap-2">
        {spinner}
        <span key={word} className="shimmer-text animate-word-in font-medium">{word}…</span>
      </p>
    );
  }
  const shown = steps.slice(-5);
  return (
    <div role="status" aria-live="polite" className="mx-auto flex w-full max-w-sm flex-col items-center gap-2 rounded-2xl border bg-card/60 px-4 py-4 text-center">
      {spinner}
      <p key={word} className="shimmer-text animate-word-in text-[15px] font-semibold">{word}…</p>
      <p className="text-xs tabular-nums text-muted-foreground">
        {tick}s{phase === "fetch" && sources?.length ? ` · ${sources.join(" · ")}` : ""}
      </p>
      {shown.length > 0 && (
        <ul className="mt-1 w-full space-y-1.5 border-t pt-2 text-left text-xs">
          {shown.map((st) => (
            <li key={st.id} className="flex items-center gap-2">
              {st.state === "run" ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              ) : st.state === "fail" ? (
                <X className="size-3.5 shrink-0 text-destructive" />
              ) : (
                <Check className="size-3.5 shrink-0 text-emerald-600" />
              )}
              <span className={cn("min-w-0 flex-1 truncate", st.state === "run" ? "text-foreground" : "text-muted-foreground")}>{st.label}</span>
              {st.state === "done" && <span className="shrink-0 tabular-nums text-muted-foreground">{st.rows} rows</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const MAIL_KEY = "fleet-insights-email";

/**
 * "Which email should I send this to?" — To + Subject, prefilled (address typed
 * in the question, else the last one used). When the address was typed in the
 * question ("email this to ali@x.com") it is sent straight away (autoSend).
 */
function EmailCompose({ msg, to: initialTo, onDone, autoSend = false }) {
  const [to, setTo] = useState(() => initialTo || localStorage.getItem(MAIL_KEY) || "");
  const [subject, setSubject] = useState(() => emailSubject(msg));
  const [state, setState] = useState("idle"); // idle | sent
  const [error, setError] = useState(null);
  const ok = isEmail(to);
  const sentRef = useRef(false);
  const send = (e) => {
    e?.preventDefault();
    if (!ok || state !== "idle" || sentRef.current) return;
    sentRef.current = true;
    setError(null);
    try {
      sendMail({ to, ...buildEmail(msg, { subject }) });
      localStorage.setItem(MAIL_KEY, to.trim());
      setState("sent");
      onDone?.(to.trim());
    } catch (err) {
      sentRef.current = false;
      setError(err.message);
    }
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    // Address typed in the question → trigger it once, no extra tap.
    if (autoSend) sendRef.current();
  }, [autoSend]);
  if (state === "sent") {
    return (
      <p role="status" className="flex items-center gap-2 rounded-xl border bg-card p-3 text-sm">
        <Check className="size-4 shrink-0 text-emerald-600" />
        <span>An email has been triggered to <strong className="font-semibold">{to.trim()}</strong> with the answer, chart and top 5 rows.</span>
      </p>
    );
  }
  return (
    <form onSubmit={send} className="space-y-2 rounded-2xl border bg-muted/30 p-3">
      <p className="text-sm font-medium">Which email should I send this to?</p>
      <label className="block text-xs font-medium">
        To
        <Input type="email" inputMode="email" autoComplete="email" placeholder="name@company.com" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 h-11 text-base sm:text-sm" />
      </label>
      <label className="block text-xs font-medium">
        Subject
        <Input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} className="mt-1 h-11 text-base sm:text-sm" />
      </label>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" />
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="min-h-11 flex-1 sm:flex-none" disabled={!ok}>
          <Mail />Send email
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => onDone?.(null)}>Cancel</Button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------- ordering */

const fmtAmt = (n, c) => `${c} ${(Number(n) || 0).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const YES = /^(y|yes|yeah|yep|sure|ok(ay)?|please|go ahead|do it|order|show|give( me)?( the)? list|list)\b/i;
const NO = /^(no|nope|not now|cancel|stop|never ?mind|leave it)\b/i;
const SELECT_CLS = "mt-1 h-11 w-full rounded-md border bg-background px-2 text-base sm:text-sm";

/** Shown under a low-stock answer. */
function OrderOffer({ onYes, onNo }) {
  return (
    <div className="space-y-2 rounded-2xl border border-primary/30 bg-primary/5 p-3">
      <p className="text-sm">Would you like to place an order for any of these? I can list the suppliers you ordered from recently.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11 rounded-full px-4" onClick={onYes}><ShoppingCart />Yes, show suppliers</Button>
        <Button size="sm" variant="ghost" className="min-h-11" onClick={onNo}>No thanks</Button>
      </div>
    </div>
  );
}

/** Step 1 — pick a supplier (recent ones, or matches for a typed name). */
function OrderSuppliers({ msg, onPick }) {
  return (
    <div className="space-y-3">
      <p>{msg.intro ?? "These are the suppliers you ordered from most recently. Tap one, or type a supplier name."}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {msg.suppliers.map((sup) => (
          <li key={sup.name}>
            <button
              type="button"
              disabled={msg.done}
              onClick={() => onPick(msg, sup)}
              className="flex min-h-11 w-full flex-col items-start rounded-xl border bg-background px-3 py-2 text-left transition-colors hover:bg-accent disabled:opacity-50"
            >
              <span className="text-sm font-medium">{sup.name}</span>
              {sup.last && <span className="text-xs text-muted-foreground">Last order {sup.last} · {sup.lines} lines</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Step 2 — tick items, set quantity + rate, currency, payment, division. */
function OrderItems({ msg, onReview, onCancel }) {
  const [lines, setLines] = useState(() =>
    msg.items.map((i) => ({ ...i, pick: Boolean(i.pick), qty: String(i.qty ?? i.suggest ?? 1), rate: i.rate ? String(i.rate) : "" })),
  );
  const [currency, setCurrency] = useState(msg.currency || "ZMW");
  const [payMode, setPayMode] = useState(msg.payMode || PAY_MODES[0]);
  const [division, setDivision] = useState(msg.division || ORDER_DIVISIONS[0]);
  const set = (code, patch) => setLines((ls) => ls.map((l) => (l.code === code ? { ...l, ...patch } : l)));
  const chosen = lines.filter((l) => l.pick).map((l) => ({ ...l, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0 }));
  const t = orderTotals(chosen);
  const missing = chosen.filter((l) => !(l.qty > 0) || !(l.rate > 0));
  const done = msg.done;
  return (
    <div className="space-y-3">
      <p>
        Ordering from <strong className="font-semibold">{msg.supplier.name}</strong>. Tick the items, set the quantity and check the rate
        {msg.ratesFound ? " — filled in from your last order with this supplier where there is one." : "."}
      </p>
      <ul className="space-y-2">
        {lines.map((l) => (
          <li key={l.code} className={cn("rounded-xl border bg-card p-3", l.pick && "border-primary/50 bg-primary/5")}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-primary"
                checked={l.pick}
                disabled={done}
                onChange={(e) => set(l.code, { pick: e.target.checked })}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{l.name}</span>
                <span className="block text-xs text-muted-foreground">
                  Code {l.code} · {l.stock} {l.uom.toLowerCase()} left{l.rateFrom ? ` · last bought ${l.rateFrom}` : ""}
                </span>
              </span>
            </label>
            {l.pick && (
              <div className="mt-2 grid grid-cols-2 gap-2 pl-8">
                <label className="text-xs font-medium">
                  Quantity
                  <Input type="number" inputMode="decimal" min="0" step="any" value={l.qty} disabled={done} onChange={(e) => set(l.code, { qty: e.target.value })} className="mt-1 h-11 text-base sm:text-sm" />
                </label>
                <label className="text-xs font-medium">
                  Rate excl VAT
                  <Input type="number" inputMode="decimal" min="0" step="any" placeholder="0.00" value={l.rate} disabled={done} onChange={(e) => set(l.code, { rate: e.target.value })} className="mt-1 h-11 text-base sm:text-sm" />
                </label>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-medium">
          Currency
          <select className={SELECT_CLS} value={currency} disabled={done} onChange={(e) => setCurrency(e.target.value)}>
            {["ZMW", "USD"].map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium">
          Payment
          <select className={SELECT_CLS} value={payMode} disabled={done} onChange={(e) => setPayMode(e.target.value)}>
            {PAY_MODES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium">
          Division
          <select className={SELECT_CLS} value={division} disabled={done} onChange={(e) => setDivision(e.target.value)}>
            {ORDER_DIVISIONS.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {!done && (
        <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
          <p className="text-sm">
            {chosen.length ? (
              <>
                {chosen.length} item{chosen.length === 1 ? "" : "s"} · <strong className="font-semibold tabular-nums">{fmtAmt(t.gross, currency)}</strong> incl VAT
              </>
            ) : (
              "Tick at least one item."
            )}
          </p>
          {missing.length > 0 && (
            <p role="alert" className="text-xs text-destructive">Set a quantity and a rate above 0 for: {missing.map((l) => l.name).join(", ")}.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              className="min-h-11 flex-1 sm:flex-none"
              disabled={!chosen.length || missing.length > 0}
              onClick={() => onReview(msg, { supplier: msg.supplier, currency, payMode, division, notes: "Raised from the assistant (low stock)", lines: chosen })}
            >
              Review order
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => onCancel(msg.id)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Step 3 — the full order, then the real write. */
function OrderReview({ msg, onPlace, onEdit, onCancel }) {
  const { order, state, result, error } = msg;
  const c = order.currency;
  const t = orderTotals(order.lines);
  const open = state === "idle" || state === "placing";
  return (
    <div className="space-y-3">
      <p>{open ? <>Please check this order. Nothing is saved until you tap <strong className="font-semibold">Place order</strong>.</> : "Purchase order:"}</p>
      <div className="rounded-xl border bg-card text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-b p-3 text-xs">
          <dt className="text-muted-foreground">Supplier</dt><dd className="font-medium">{order.supplier.name}</dd>
          <dt className="text-muted-foreground">Payment</dt><dd>{order.payMode} · {c}</dd>
          <dt className="text-muted-foreground">Division</dt><dd>{order.division}</dd>
        </dl>
        <ul className="divide-y">
          {t.lines.map((l) => (
            <li key={l.code} className="flex items-start justify-between gap-3 p-3">
              <span className="min-w-0">
                <span className="block font-medium">{l.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {l.qty} {l.uom.toLowerCase()} × {fmtAmt(l.rate, c)}{l.vatable ? " + 16% VAT" : ""}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{fmtAmt(l.gross, c)}</span>
            </li>
          ))}
        </ul>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t p-3 text-xs tabular-nums">
          <dt className="text-muted-foreground">Excl VAT</dt><dd className="text-right">{fmtAmt(t.net, c)}</dd>
          <dt className="text-muted-foreground">VAT</dt><dd className="text-right">{fmtAmt(t.vat, c)}</dd>
          <dt className="text-sm font-semibold">Total</dt><dd className="text-right text-sm font-semibold">{fmtAmt(t.gross, c)}</dd>
        </dl>
      </div>
      {state === "done" && (
        <p role="status" className="flex gap-2 rounded-xl border border-emerald-600/30 bg-emerald-600/5 p-3 text-sm">
          <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          <span>
            Purchase order <strong className="font-semibold">#{result.poNo}</strong> raised for {order.supplier.name} — {result.lines} item{result.lines === 1 ? "" : "s"}, {fmtAmt(result.total, c)} incl VAT. It is waiting for approval in the workshop module.
            {!result.confirmed && " I couldn't read it back yet — please check Purchase Orders there."}
          </span>
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{error} Part of it may have been saved — check Purchase Orders in the workshop module before trying again.</span>
        </p>
      )}
      {state === "cancelled" && <p className="text-sm text-muted-foreground">Cancelled — nothing was saved.</p>}
      {state === "edited" && <p className="text-sm text-muted-foreground">Changed below.</p>}
      {open && (
        <>
          <p role="note" className="flex gap-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>This raises a real purchase order in the workshop system. It stays unapproved until someone approves it there.</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11 flex-1 sm:flex-none" disabled={state === "placing"} onClick={() => onPlace(msg.id)}>
              {state === "placing" ? <Loader2 className="animate-spin" /> : <ShoppingCart />}
              {state === "placing" ? "Placing order…" : "Place order"}
            </Button>
            <Button variant="outline" className="min-h-11" disabled={state === "placing"} onClick={() => onEdit(msg)}>Change items</Button>
            <Button variant="ghost" className="min-h-11" disabled={state === "placing"} onClick={() => onCancel(msg.id)}>Cancel</Button>
          </div>
        </>
      )}
    </div>
  );
}

function Answer({ msg, isLast, onAsk, onChangeDates, onEmail, onOrder, onNoOrder }) {
  const { out, intent, period } = msg;
  const scope = Object.entries(period?.scope ?? {});
  return (
    <div className="space-y-3">
      {msg.narrating && <Working phase="write" compact />}
      {!msg.narrating && (
        <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
          <Rich text={msg.gptText ?? `${out.headline}${out.advice ? `

${out.advice}` : ""}`} />
        </p>
      )}
      {out.warnings?.length > 0 && (
        <p role="note" className="flex gap-2 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{out.warnings.join(" ")}</span>
        </p>
      )}
      <IncomeExpenseChart chart={out.chart} />
      <details className="group rounded-xl border bg-card text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 font-medium">
          Show details
          <span className="ml-auto truncate pl-2 text-xs font-normal text-muted-foreground">
            {period?.label ?? "All time"}{msg.route ? ` · ${msg.route.route}` : ""}{scope.map(([k, v]) => ` · ${k}: ${v}`).join("")}
          </span>
        </summary>
        <div className="space-y-3 border-t p-3">
          {out.kpis?.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {out.kpis.map((k) => (
                <div key={k.label} className="rounded-lg bg-muted/50 p-2">
                  <p className="text-[11px] text-muted-foreground">{k.label}</p>
                  <p className="text-sm font-semibold tabular-nums">{k.value}</p>
                </div>
              ))}
            </div>
          )}
          <DataTable table={out.table} />
          {out.bullets?.filter(Boolean).length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {out.bullets.filter(Boolean).map((b, i) => <li key={i}><Rich text={b} /></li>)}
            </ul>
          )}
          <p className="text-[11px] text-muted-foreground">Based on: {intent.sources.join(" · ")}. {out.note}</p>
          <div className="flex flex-wrap gap-2">
            {intent.needs.includes("period") && <Button variant="ghost" size="sm" className="min-h-11" onClick={onChangeDates}><RotateCcw />Other dates</Button>}
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => downloadReport(out, intent, period)}><Download />Download report</Button>
          </div>
        </div>
      </details>
      {out.order && !msg.orderAnswered && !msg.narrating && <OrderOffer onYes={() => onOrder(msg)} onNo={() => onNoOrder(msg)} />}
      {msg.narrating ? null : msg.email ? (
        <EmailCompose key={msg.email.n} msg={msg} to={msg.email.to} autoSend={isEmail(msg.email.to)} onDone={(sentTo) => onEmail(msg.id, sentTo)} />
      ) : (
        (
          <Button size="sm" className="min-h-11 rounded-full px-4" onClick={() => onEmail(msg.id, undefined, true)}>
            <Mail />Email this
          </Button>
        )
      )}
      {isLast && out.followups?.length > 0 && (
        <Chips items={out.followups.slice(0, 3).map((f) => ({ label: f }))} onPick={(c) => onAsk(c.label)} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------- page */

/* ------------------------------------------------------------- voice input */

/**
 * Speech → text with the browser's ON-DEVICE recognizer only (Chrome 139+).
 * Audio never leaves the laptop: if on-device recognition is missing we say so
 * and stop — there is deliberately no fallback to the cloud recognizer.
 */
function useVoiceInput({ onInterim, onFinal }) {
  const [state, setState] = useState("idle"); // idle | preparing | listening
  const [analyser, setAnalyser] = useState(null);
  const recRef = useRef(null);
  const audioRef = useRef(null); // { stream, ctx } for the wave only — never recorded or sent
  const sendRef = useRef(true);
  const cbRef = useRef({ onInterim, onFinal });
  useEffect(() => {
    cbRef.current = { onInterim, onFinal };
  }, [onInterim, onFinal]);

  const releaseAudio = useCallback(() => {
    audioRef.current?.stream.getTracks().forEach((t) => t.stop());
    audioRef.current?.ctx.close().catch(() => {});
    audioRef.current = null;
    setAnalyser(null);
  }, []);

  /** Stop listening and send what was heard. */
  const stop = useCallback(() => {
    sendRef.current = true;
    recRef.current?.stop();
  }, []);

  /** Stop listening and throw the words away. */
  const cancel = useCallback(() => {
    sendRef.current = false;
    recRef.current?.abort();
    cbRef.current.onInterim("");
  }, []);

  useEffect(() => () => {
    recRef.current?.abort();
    releaseAudio();
  }, [releaseAudio]);

  const start = useCallback(async () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast.error("Voice input needs Google Chrome on this device.");
    const opts = { langs: ["en-US"], processLocally: true };
    if (typeof SR.available !== "function") {
      return toast.error("This browser can't recognise speech on the device. Update Chrome to use the mic — typing works meanwhile.");
    }
    try {
      let status = await SR.available(opts);
      if (status === "downloadable" || status === "downloading") {
        setState("preparing");
        toast.info("Preparing on-device voice (one-time download)…");
        const ok = await SR.install(opts);
        status = ok ? "available" : "unavailable";
      }
      if (status !== "available") {
        setState("idle");
        return toast.error("On-device voice isn't available on this computer — please type your question.");
      }

      // Live wave: a local audio analyser on the mic. Audio stays in the browser.
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new AudioContext();
        const node = ctx.createAnalyser();
        node.fftSize = 128;
        ctx.createMediaStreamSource(stream).connect(node);
        audioRef.current = { stream, ctx };
        setAnalyser(node);
      } catch {
        // No wave is fine; recognition still works.
      }

      const rec = new SR();
      rec.lang = "en-US";
      rec.processLocally = true;
      rec.interimResults = true;
      rec.continuous = true; // keep listening until the user presses Stop
      let heard = "";
      rec.onresult = (e) => {
        heard = Array.from(e.results).map((r) => r[0].transcript).join(" ").replace(/\s+/g, " ").trim();
        cbRef.current.onInterim(heard);
      };
      rec.onerror = (e) => {
        if (e.error !== "aborted" && e.error !== "no-speech") toast.error(`Voice stopped (${e.error}).`);
      };
      rec.onend = () => {
        recRef.current = null;
        releaseAudio();
        setState("idle");
        if (sendRef.current && heard) cbRef.current.onFinal(heard);
      };
      sendRef.current = true;
      recRef.current = rec;
      rec.start();
      setState("listening");
    } catch (err) {
      releaseAudio();
      setState("idle");
      toast.error(`Voice input failed: ${err?.message || err}`);
    }
  }, [releaseAudio]);

  return { state, analyser, start, stop, cancel };
}

/** Live sound wave drawn from the mic analyser. */
function VoiceWave({ analyser }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const g = canvas.getContext("2d");
    const data = new Uint8Array(analyser ? analyser.frequencyBinCount : 32);
    let raf;
    const draw = () => {
      const { width, height } = canvas;
      g.clearRect(0, 0, width, height);
      if (analyser) analyser.getByteFrequencyData(data);
      const bars = 28;
      const gap = 3;
      const w = (width - gap * (bars - 1)) / bars;
      g.fillStyle = getComputedStyle(canvas).color;
      for (let i = 0; i < bars; i++) {
        const v = analyser ? data[Math.floor((i / bars) * data.length * 0.7)] / 255 : 0;
        const h = Math.max(3, v * height);
        g.beginPath();
        g.roundRect(i * (w + gap), (height - h) / 2, w, h, 2);
        g.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analyser]);
  return <canvas ref={canvasRef} width={168} height={32} className="h-8 w-28 shrink-0 text-destructive sm:w-40" aria-hidden="true" />;
}

/* ------------------------------------------------------- saved history */

// Last 5 questions + answers, in this browser only, dropped after 7 days.
const HIST_KEY = "fleet-insights-recent";
const HIST_MAX = 5;
const HIST_TTL = 7 * 24 * 60 * 60 * 1000;

function loadHistory() {
  try {
    const now = Date.now();
    const list = JSON.parse(localStorage.getItem(HIST_KEY) || "[]").filter((x) => x?.question && now - x.at < HIST_TTL);
    localStorage.setItem(HIST_KEY, JSON.stringify(list));
    return list;
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  const list = [entry, ...loadHistory().filter((x) => x.question.toLowerCase() !== entry.question.toLowerCase())].slice(0, HIST_MAX);
  try {
    localStorage.setItem(HIST_KEY, JSON.stringify(list));
  } catch {
    // storage full / blocked — history is a nice-to-have
  }
  return list;
}

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

const STARTER_CARDS = [
  { icon: RouteIcon, title: "Best route", q: "Which route is the most profitable this year?" },
  { icon: Truck, title: "Trucks", q: "Truck-wise income vs expenses for 2026" },
  { icon: Wrench, title: "Breakdowns", q: "Which routes have the most breakdowns in 2025?" },
  { icon: Package, title: "Low stock", q: "Give me items with less than 10 quantity remaining" },
];

/** Input grows to 3 lines (3 × 24px + 16px padding), then scrolls. */
const INPUT_MAX_PX = 3 * 24 + 16 + 2;

let seq = 0;
const nextId = () => ++seq;

/**
 * The fleet chat. variant="page" → full screen with sidebar (/insights).
 * variant="panel" → compact, fills its container (the floating widget).
 */
export function InsightsChat({ variant = "page", onClose, onToggleSize, toolbar }) {
  // page  = /insights full screen · panel = narrow side panel · large = big window inside another page
  const embedded = variant !== "page";
  const compact = variant === "panel";
  const [messages, setMessages] = useState([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [history, setHistory] = useState(loadHistory);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef(null); // { intentId, text, period?, route?, awaiting }
  const lastPeriodRef = useRef(null);
  const messagesRef = useRef([]);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const voice = useVoiceInput({
    onInterim: setText,
    onFinal: useCallback((t) => {
      setText(t); // dictation fills the box — the user reviews it and presses Send
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    }, []),
  });

  // Grow the box with its text: 1 → 3 lines, then it scrolls inside.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const needed = el.scrollHeight + 2; // +2: Windows rounds line height, which would show a needless scrollbar
    el.style.height = `${Math.min(needed, INPUT_MAX_PX)}px`;
    el.style.overflowY = needed > INPUT_MAX_PX ? "auto" : "hidden";
  }, [text, messages.length, voice.state]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const push = useCallback((m) => setMessages((list) => [...list, { id: nextId(), ...m }]), []);
  const replace = useCallback((id, m) => setMessages((list) => list.map((x) => (x.id === id ? { id, ...m } : x))), []);
  const closeAsks = useCallback(() => setMessages((list) => list.map((x) => (x.kind === "askPeriod" || x.kind === "askRoute" ? { ...x, done: true } : x))), []);

  /* ---------------------------------------------------------- order flow */
  // orderRef: where the order conversation is, so typed replies ("yes",
  // "choose Medrock", "confirm") are handled here — no GPT call, no guard.
  const orderRef = useRef(null); // { step: "supplier" | "items" | "review", id? }
  const placingRef = useRef(false);
  const setMsg = useCallback((id, patch) => setMessages((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x))), []);

  /** A loading card while `work` reads data; its result replaces the card. */
  const orderStep = useCallback(
    async (intentId, sources, work) => {
      const id = nextId();
      setMessages((list) => [...list, { id, role: "bot", kind: "loading", intentId, sources }]);
      setBusy(true);
      try {
        replace(id, { role: "bot", ...(await work()) });
        return true;
      } catch (e) {
        replace(id, { role: "bot", kind: "error", text: e?.message || "Something went wrong reading the data." });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [replace],
  );

  const startOrder = useCallback(
    async (answer, echo = "Yes, show suppliers") => {
      setMsg(answer.id, { orderAnswered: true });
      if (echo) push({ role: "user", kind: "text", text: echo });
      const items = answer.out.order.items;
      await orderStep("order_suppliers", ["Purchases"], async () => {
        const suppliers = await recentSuppliers();
        if (!suppliers.length) throw new Error("I couldn't find any recent suppliers.");
        orderRef.current = { step: "supplier" };
        return { kind: "orderSuppliers", items, suppliers };
      });
    },
    [push, setMsg, orderStep],
  );

  const declineOrder = useCallback(
    (answer, echo = "No thanks") => {
      setMsg(answer.id, { orderAnswered: true });
      if (echo) push({ role: "user", kind: "text", text: echo });
      push({ role: "bot", kind: "text", text: "Okay — no order. Just ask if you change your mind." });
      orderRef.current = null;
    },
    [push, setMsg],
  );

  const pickSupplier = useCallback(
    async (listMsg, sup, echo = true) => {
      if (placingRef.current) return;
      setMsg(listMsg.id, { done: true });
      if (echo) push({ role: "user", kind: "text", text: sup.name });
      const ok = await orderStep("order_items", ["Suppliers", "Purchases"], async () => {
        const info = await supplierForOrder(sup);
        if (!info.code) throw new Error(`I can't find ${sup.name} in the supplier list, so I can't raise an order for them. Pick another supplier above.`);
        const items = listMsg.items.map((i) => {
          const r = info.rates.get(i.code);
          return { ...i, pick: false, qty: i.suggest, rate: r?.rate ?? (i.cost || ""), rateFrom: r?.on ?? "" };
        });
        orderRef.current = { step: "items" };
        return { kind: "orderItems", supplier: { name: info.name, code: info.code }, currency: info.currency, items, ratesFound: info.rates.size > 0 };
      });
      if (!ok) {
        setMsg(listMsg.id, { done: false }); // let them pick another
        orderRef.current = { step: "supplier" };
      }
    },
    [push, setMsg, orderStep],
  );

  const reviewOrder = useCallback(
    (itemsMsg, order) => {
      setMsg(itemsMsg.id, { done: true });
      push({ role: "user", kind: "text", text: `Order ${order.lines.length} item${order.lines.length === 1 ? "" : "s"} from ${order.supplier.name}` });
      const id = nextId();
      setMessages((list) => [...list, { id, role: "bot", kind: "orderReview", order, state: "idle", itemsMsg }]);
      orderRef.current = { step: "review", id };
    },
    [push, setMsg],
  );

  const editOrder = useCallback(
    (reviewMsg) => {
      setMsg(reviewMsg.id, { state: "edited" });
      const { itemsMsg, order } = reviewMsg;
      const items = itemsMsg.items.map((i) => {
        const l = order.lines.find((x) => x.code === i.code);
        return l ? { ...i, pick: true, qty: l.qty, rate: l.rate } : { ...i, pick: false };
      });
      const id = nextId();
      setMessages((list) => [...list, { ...itemsMsg, id, items, currency: order.currency, payMode: order.payMode, division: order.division, done: false }]);
      orderRef.current = { step: "items" };
    },
    [setMsg],
  );

  const cancelOrder = useCallback(
    (id) => {
      setMsg(id, { done: true, state: "cancelled" });
      push({ role: "bot", kind: "text", text: "Okay — no order was placed." });
      orderRef.current = null;
    },
    [push, setMsg],
  );

  /** The real write — only from "Place order" (or a typed "confirm" on the review step). */
  const placeOrder = useCallback(
    async (id) => {
      const msg = messagesRef.current.find((x) => x.id === id);
      if (!msg || msg.state !== "idle" || placingRef.current) return;
      placingRef.current = true;
      setMsg(id, { state: "placing" });
      setBusy(true);
      try {
        setMsg(id, { state: "done", result: await createPurchaseOrder(msg.order) });
      } catch (e) {
        setMsg(id, { state: "failed", error: e?.message || "The order could not be placed." });
      } finally {
        placingRef.current = false;
        orderRef.current = null;
        setBusy(false);
      }
    },
    [setMsg],
  );

  /** Typed replies inside the order conversation. true = handled. */
  const orderReply = useCallback(
    async (q) => {
      const msgs = messagesRef.current;
      const o = orderRef.current;
      if (!o) {
        // "yes" / "please give me the list" right after a low-stock answer.
        const last = msgs.findLast((x) => x.role === "bot");
        if (last?.kind === "answer" && last.out?.order && !last.orderAnswered) {
          if (YES.test(q) || /\b(suppliers?|list)\b/i.test(q)) return startOrder(last, null).then(() => true);
          if (NO.test(q)) return (declineOrder(last, null), true);
        }
        return false;
      }
      // A new, real question leaves the order where it is.
      if (q.split(/\s+/).length >= 3 && detectIntent(q) && !/\b(choose|pick|select|from|confirm|place)\b/i.test(q)) {
        orderRef.current = null;
        return false;
      }
      if (o.step === "review") {
        if (/^(yes|yep|ok(ay)?|confirm|place|go ahead|do it)\b|\b(confirm|place (it|the order))\b/i.test(q)) return (placeOrder(o.id), true);
        if (NO.test(q)) return (cancelOrder(o.id), true);
        push({ role: "bot", kind: "text", text: "Tap Place order to raise it, Change items to edit, or Cancel." });
        return true;
      }
      const open = msgs.findLast((x) => (x.kind === "orderSuppliers" || x.kind === "orderItems") && !x.done);
      if (!open) {
        orderRef.current = null;
        return false;
      }
      if (NO.test(q)) return (cancelOrder(open.id), true);
      if (o.step === "items") {
        push({ role: "bot", kind: "text", text: "Tick the items above, set the quantities and tap Review order." });
        return true;
      }
      // step "supplier": a name from the list, else search the supplier master.
      const name = q.replace(/^(i('ll| will)? )?(choose|pick|select|use|go with|order from|take|from)\s+/i, "").replace(/^(the )?supplier\s+/i, "").trim();
      const n = norm(name);
      const hit = n.length >= 3 && open.suppliers.find((x) => norm(x.name).includes(n) || n.includes(norm(x.name)));
      if (hit) return (pickSupplier(open, hit, false), true);
      if (YES.test(q)) {
        push({ role: "bot", kind: "text", text: "Tap a supplier above, or type its name." });
        return true;
      }
      setBusy(true);
      let found = [];
      try {
        found = await searchSuppliers(name);
      } catch {
        found = [];
      } finally {
        setBusy(false);
      }
      if (found.length === 1) return (pickSupplier(open, found[0], false), true);
      if (found.length > 1) {
        setMsg(open.id, { done: true });
        push({ role: "bot", kind: "orderSuppliers", items: open.items, suppliers: found, intro: `I found ${found.length} suppliers matching “${name}”. Which one?` });
        return true;
      }
      push({ role: "bot", kind: "text", text: `I couldn't find a supplier called “${name}”. Tap one above or try another name.` });
      return true;
    },
    [push, setMsg, startOrder, declineOrder, pickSupplier, placeOrder, cancelOrder],
  );

  /** Ask for whatever is missing, otherwise run the intent. */
  const proceed = useCallback(
    async (p) => {
      const intent = getIntent(p.intentId);
      // A typed period that is too long ("2019 to 2025", "all time") → say so and ask again.
      const tooLong = intent.needs.includes("period") && p.period ? rangeError(p.period) : null;
      if (tooLong) {
        push({ role: "bot", kind: "text", text: tooLong });
        p = { ...p, period: undefined };
      }
      if (intent.needs.includes("period") && p.period === undefined) {
        pendingRef.current = { ...p, awaiting: "period" };
        push({ role: "bot", kind: "askPeriod", lastPeriod: lastPeriodRef.current });
        return;
      }
      if (intent.needs.includes("route") && !p.route) {
        // Server LIKE search on the route name (top 3 by trips) — no route list download.
        let m;
        try {
          m = (p.routeHint && (await findRoutes(p.routeHint))[0]) || (await findRoutes(p.text))[0];
          if (!m) {
            pendingRef.current = { ...p, awaiting: "route" };
            push({ role: "bot", kind: "askRoute", routes: await topRoutes() });
            return;
          }
        } catch (e) {
          push({ role: "bot", kind: "error", text: e.message });
          return;
        }
        p = { ...p, route: m };
      }
      pendingRef.current = null;
      if (p.period) lastPeriodRef.current = p.period;
      // Filters from the question go to the API. A filter on the thing being
      // ranked would leave nothing to compare against, so those are dropped.
      const scope = Object.fromEntries(
        Object.entries(p.scope ?? {}).filter(([k, v]) => v && intent.needs.includes("period") && !(intent.noScope ?? []).includes(k)),
      );
      const period = Object.keys(scope).length ? { ...(p.period ?? { label: "All time", from: "", to: "" }), scope } : p.period;
      const loadingId = nextId();
      setMessages((list) => [...list, { id: loadingId, role: "bot", kind: "loading", intentId: intent.id, sources: intent.sources }]);
      setBusy(true);
      try {
        const out = await intent.run({ period, route: p.route, text: p.text });
        const narrate = gptEnabled();
        replace(loadingId, {
          role: "bot", kind: "answer", out, intent, period, route: p.route, request: p, narrating: narrate,
          ...(p.email ? { email: { n: Date.now(), to: p.email.to } } : {}),
        });
        if (narrate) {
          // Only the headline figures + top rows go to GPT (see GPT_ROWS).
          const gptText = await gptNarrate(p.question ?? p.text, { title: intent.title, period, out });
          setMessages((list) => list.map((x) => (x.id === loadingId ? { ...x, narrating: false, gptText } : x)));
          out.gptText = gptText;
        }
        setHistory(
          saveHistory({
            question: p.question ?? p.text,
            answer: (out.gptText ?? `${out.headline ?? ""}${out.advice ? `\n\n${out.advice}` : ""}`).trim(),
            title: intent.title,
            period: period?.label ?? null,
            at: Date.now(),
          }),
        );
      } catch (e) {
        if (e?.tooMuch) {
          // Too many rows for this period — ask again for a narrower one.
          replace(loadingId, {
            role: "bot",
            kind: "text",
            text: `That's ${e.total.toLocaleString("en")} records for ${p.period?.label ?? "all time"} — too much to read at once. Pick a shorter period (one year or less works best) or ask with a filter, e.g. "for Glencore" or "on the Kamoa route".`,
          });
          pendingRef.current = { ...p, period: undefined, awaiting: "period" };
          push({ role: "bot", kind: "askPeriod", lastPeriod: null });
          return;
        }
        replace(loadingId, { role: "bot", kind: "error", text: e?.message || "Something went wrong reading the data." });
      } finally {
        setBusy(false);
      }
    },
    [push, replace],
  );

  const ask = useCallback(
    async (raw) => {
      const q = raw.trim();
      if (!q || busy) return;
      setText("");
      push({ role: "user", kind: "text", text: q });
      if (await orderReply(q)) return;
      const pending = pendingRef.current;

      // 0. Free local gate — too long, asking for secrets, small talk or off-topic
      //    questions are answered here: no GPT tokens, no data request.
      const blocked = guardQuestion(q, { answeringAsk: Boolean(pending) });
      if (blocked) {
        if (blocked === "greeting" || blocked === "offTopic") return push({ role: "bot", kind: "help", intro: GUARD_REPLIES[blocked] });
        return push({ role: "bot", kind: "text", text: GUARD_REPLIES[blocked] });
      }

      // "Send this to me" / "email it to ali@x.com" → the answer above, as it is.
      const addr = q.match(EMAIL_RE)?.[0];
      const wantsEmail = Boolean(addr) || /\b(e-?mail|mail|send|share|forward)\b/i.test(q);
      const topic = detectIntent(q.replace(EMAIL_RE, ""));
      const lastAnswer = messagesRef.current.findLast((x) => x.kind === "answer" && !x.narrating);
      if (wantsEmail && lastAnswer && (!topic || topic === "email_report" || topic === "help")) {
        closeAsks();
        pendingRef.current = null;
        return push({ role: "bot", kind: "emailAsk", ref: lastAnswer, to: addr });
      }

      // 1. GPT reads the sentence (intent, dates, route, truck). Rules are the fallback.
      let g = null;
      if (gptEnabled()) {
        const thinkingId = nextId();
        setMessages((list) => [...list, { id: thinkingId, role: "bot", kind: "thinking" }]);
        setBusy(true);
        try {
          g = await gptUnderstand(q);
        } finally {
          setBusy(false);
          setMessages((list) => list.filter((x) => x.id !== thinkingId));
        }
      }
      const gIntent = g && g.intent !== "none" ? g.intent : null;
      let newIntent = gIntent ?? detectIntent(q);
      // "DAR ES SALAAM TO COMIKIA MINING LIKASI profit" names ONE route → that route's
      // figures, not the fleet ranking. Ranking words keep the fleet answer.
      if (newIntent === "best_route" && (g?.route || !/which|best|most|top|advis|compare|rank|all routes|every route/i.test(q))) {
        newIntent = "route_costs";
      }
      // GPT's exact dates win ("January to June 2025"); rules are the fallback.
      const per = gptPeriod(g) ?? parsePeriod(q);
      const text = g?.truck ? `${q} ${g.truck}` : q;

      if (pending && (!newIntent || newIntent === pending.intentId)) {
        if (pending.awaiting === "period") {
          if (per) {
            closeAsks();
            return proceed({ ...pending, period: per });
          }
          return push({ role: "bot", kind: "text", text: 'I need the dates — tap one above, pick From/To, or type e.g. "2025" or "2025-01-01 to 2025-06-30".' });
        }
        if (pending.awaiting === "route") {
          const m = (g?.route && (await findRoutes(g.route))[0]) || (await findRoutes(q))[0];
          if (m) {
            closeAsks();
            return proceed({ ...pending, route: m });
          }
          return push({ role: "bot", kind: "text", text: "I couldn't find that route. Type part of the name, e.g. \"Kamoa Durban\"." });
        }
      }

      closeAsks();
      pendingRef.current = null;
      if (newIntent === "help") return push({ role: "bot", kind: "help" });
      if (!newIntent) {
        return push({ role: "bot", kind: "help", intro: "I didn't quite get that. I can talk about routes, trucks, clients, drivers, income, expenses, breakdowns and delays — for example:" });
      }
      const scope = g ? { client: g.client, driver: g.driver, cargo: g.cargo, division: g.division, truck: g.truck, route: g.route } : {};
      return proceed({ intentId: newIntent, text, question: q, routeHint: g?.route, scope, period: per ?? undefined, email: wantsEmail ? { to: addr } : undefined });
    },
    [busy, push, proceed, closeAsks, orderReply],
  );

  const pickPeriod = useCallback(
    (per) => {
      const pending = pendingRef.current;
      if (!pending || busy) return;
      push({ role: "user", kind: "text", text: per.label });
      closeAsks();
      proceed({ ...pending, period: { label: per.label.replace(/^Same as before \((.*)\)$/, "$1"), from: per.from, to: per.to } });
    },
    [busy, push, proceed, closeAsks],
  );

  const pickRoute = useCallback(
    (r) => {
      const pending = pendingRef.current;
      if (!pending || busy) return;
      push({ role: "user", kind: "text", text: r.route });
      closeAsks();
      proceed({ ...pending, route: r });
    },
    [busy, push, proceed, closeAsks],
  );

  const changeDates = useCallback(
    (msg) => {
      if (busy) return;
      closeAsks();
      proceed({ ...msg.request, period: undefined });
    },
    [busy, proceed, closeAsks],
  );

  /** "Email this" on an answer opens the compose box; Cancel closes it. */
  const emailAnswer = useCallback((id, sentTo, open) => {
    if (open) setMessages((list) => list.map((x) => (x.id === id ? { ...x, email: { n: Date.now(), to: "" } } : x)));
    else if (sentTo === null) setMessages((list) => list.map((x) => (x.id === id ? { ...x, email: undefined } : x)));
  }, []);

  const lastAnswerId = messages.findLast((x) => x.kind === "answer")?.id;
  const empty = messages.length === 0;
  const openSaved = useCallback(
    (h) => {
      if (busy) return;
      pendingRef.current = null;
      orderRef.current = null;
      setMessages([
        { id: nextId(), role: "user", kind: "text", text: h.question },
        { id: nextId(), role: "bot", kind: "saved", entry: h },
      ]);
    },
    [busy],
  );

  const clearHistory = useCallback(() => {
    localStorage.removeItem(HIST_KEY);
    setHistory([]);
  }, []);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const historyList = history.length > 0 && (
    <div>
      <div className="flex items-center justify-between px-2 pb-1">
        <p className="text-xs font-medium text-muted-foreground">Recent (kept 7 days)</p>
        <button type="button" onClick={clearHistory} className="min-h-8 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
          Clear
        </button>
      </div>
      {history.map((h) => (
        <button
          key={h.at}
          type="button"
          disabled={busy}
          onClick={() => openSaved(h)}
          title={h.question}
          className="flex min-h-11 w-full flex-col items-start justify-center rounded-lg px-2 py-1.5 text-left hover:bg-accent disabled:opacity-50"
        >
          <span className="w-full truncate text-sm">{h.question}</span>
          <span className="text-[11px] text-muted-foreground">{ago(h.at)}</span>
        </button>
      ))}
    </div>
  );

  const newChat = useCallback(() => {
    if (voice.state === "listening") voice.cancel();
    pendingRef.current = null;
    orderRef.current = null;
    setText("");
    setMessages([]);
  }, [voice]);

  /** Input card — centred on the empty screen, docked at the bottom afterwards. */
  const listening = voice.state === "listening";
  const composer = (
    <div className="w-full space-y-2">
      {listening && (
        <div className="flex items-center gap-2 rounded-full border border-destructive/30 bg-destructive/5 py-1 pr-1 pl-3" aria-live="polite">
          <span className="relative flex size-2.5 shrink-0">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-60" />
            <span className="relative inline-flex size-2.5 rounded-full bg-destructive" />
          </span>
          <span className="text-sm text-destructive">Listening…</span>
          <div className="flex min-w-0 flex-1 justify-center"><VoiceWave analyser={voice.analyser} /></div>
          <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0 rounded-full" onClick={voice.cancel} aria-label="Cancel" title="Cancel and clear">
            <X className="size-5" />
          </Button>
          <Button type="button" variant="destructive" className="h-10 shrink-0 rounded-full px-4" onClick={voice.stop} aria-label="Done" title="Done — keep the words in the box">
            <Check className="size-4" />
            <span className="hidden sm:inline">Done</span>
          </Button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
        className={cn(
          "flex w-full items-end gap-1 rounded-3xl border bg-background py-1.5 pr-1.5 pl-4 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-shadow",
          "focus-within:shadow-[0_2px_16px_rgba(0,0,0,0.12)]",
          listening && "border-destructive/40",
        )}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter makes a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!listening) ask(text);
            }
          }}
          placeholder={listening ? "Speak — your words appear here…" : "Ask about routes, trucks, income, breakdowns…"}
          aria-label="Your question"
          autoFocus
          disabled={busy}
          className="scrollbar-thin min-h-10 min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-2 text-base leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60"
        />
        {!listening && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-10 shrink-0 rounded-full text-muted-foreground"
            disabled={busy || voice.state === "preparing"}
            onClick={voice.start}
            aria-label="Speak your question"
            title="Speak your question"
          >
            {voice.state === "preparing" ? <Loader2 className="animate-spin" /> : <Mic className="size-5" />}
          </Button>
        )}
        <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={busy || listening || !text.trim()} aria-label="Send">
          {busy ? <Loader2 className="animate-spin" /> : <ArrowUp className="size-5" />}
        </Button>
      </form>
    </div>
  );

  return (
    <div className={cn("flex bg-background", embedded ? "h-full" : "h-dvh")}>
      {/* Sidebar — desktop only */}
      {!compact && (
      <aside className="hidden w-64 shrink-0 flex-col border-r bg-muted/30 md:flex">
        {/* Inside the widget the header already shows the name + New chat. */}
        {!embedded && (
          <div className="flex items-center gap-2 px-4 py-4">
            <span className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground"><Bot className="size-4" /></span>
            <span className="font-semibold">Fleet insights</span>
          </div>
        )}
        <div className={cn("px-2", embedded && "hidden")}>
          <button type="button" onClick={newChat} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-sm hover:bg-accent">
            <SquarePen className="size-4" />New chat
          </button>
        </div>
        {toolbar && <div className="px-3 pt-3">{toolbar}</div>}
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-2">
          {historyList || <p className="px-2 text-xs text-muted-foreground">Your recent questions (last 5, kept 7 days) will appear here.</p>}
        </div>
        <p className="mt-auto px-4 py-4 text-xs text-muted-foreground">Answers from trip income, trip expenses and workshop data.</p>
      </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar — mobile only */}
        <header
          className={cn(
            "flex items-center justify-between px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]",
            embedded ? "border-b" : "md:hidden",
          )}
        >
          <span className="flex items-center gap-2 font-semibold">
            <span className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground"><Bot className="size-4" /></span>
            Fleet insights
          </span>
          <span className="flex items-center gap-1">
            {toolbar && !embedded && <span className="md:hidden">{toolbar}</span>}
            <Button variant="ghost" size="icon" className="size-11" onClick={newChat} aria-label="New chat" title="New chat"><SquarePen className="size-5" /></Button>
            {onToggleSize && (
              <Button
                variant="ghost"
                size="icon"
                className="hidden size-11 sm:inline-flex"
                onClick={onToggleSize}
                aria-label={compact ? "Large view" : "Side panel view"}
                title={compact ? "Large view" : "Side panel view"}
              >
                {compact ? <Maximize2 className="size-5" /> : <Minimize2 className="size-5" />}
              </Button>
            )}
            {onClose && (
              <Button variant="ghost" size="icon" className="size-11" onClick={onClose} aria-label="Close" title="Close"><X className="size-5" /></Button>
            )}
          </span>
        </header>

        {empty ? (
          <main className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
            <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-primary/60 text-primary-foreground shadow-md">
              <Sparkles className="size-6" />
            </span>
            <p className="text-sm text-muted-foreground">{greeting}</p>
            <h1 className={cn("mb-6 text-center font-semibold tracking-tight", compact ? "text-xl" : "text-2xl sm:text-3xl")}>What would you like to know about your fleet or stock?</h1>
            <div className="w-full max-w-2xl">{composer}</div>
            <div className={cn("mt-5 grid w-full max-w-2xl gap-2", !compact && "sm:grid-cols-2")}>
              {STARTER_CARDS.map(({ icon: Icon, title, q }) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => ask(q)}
                  className="group flex min-h-11 items-start gap-3 rounded-2xl border bg-background p-3 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="block text-xs text-muted-foreground">{q}</span>
                  </span>
                </button>
              ))}
            </div>
            {history.length > 0 && <div className={cn("mt-6 w-full max-w-2xl", !compact && "md:hidden")}>{historyList}</div>}
          </main>
        ) : (
          <>
            <main className="flex-1 overflow-y-auto px-4 py-6">
              <div className="mx-auto max-w-3xl space-y-6">
                {messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="flex justify-end">
                      <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl bg-muted px-4 py-2.5 text-[15px]">{m.text}</p>
                    </div>
                  ) : (
                    <div key={m.id} className={cn("text-[15px] leading-relaxed", m.kind === "error" && "text-destructive")}>
                      {m.kind === "text" && <p className="whitespace-pre-wrap">{m.text}</p>}
                      {m.kind === "error" && <p>{m.text}</p>}
                      {m.kind === "emailAsk" &&
                        (m.cancelled ? (
                          <p className="text-muted-foreground">Okay — nothing was sent.</p>
                        ) : (
                          <div className="space-y-2">
                            <p>
                              I&apos;ll email <strong className="font-semibold">{m.ref.intent.title}</strong> ({m.ref.period?.label ?? "All time"}) — the answer, chart and top 5 rows.
                            </p>
                            <EmailCompose msg={m.ref} to={m.to} autoSend={isEmail(m.to)} onDone={(sentTo) => sentTo === null && setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, cancelled: true } : x)))} />
                          </div>
                        ))}
                      {m.kind === "help" && <HelpList onAsk={ask} intro={m.intro} />}
                      {m.kind === "orderSuppliers" && <OrderSuppliers msg={m} onPick={(l, sup) => !busy && pickSupplier(l, sup)} />}
                      {m.kind === "orderItems" && <OrderItems msg={m} onReview={reviewOrder} onCancel={cancelOrder} />}
                      {m.kind === "orderReview" && <OrderReview msg={m} onPlace={placeOrder} onEdit={editOrder} onCancel={cancelOrder} />}
                      {m.kind === "askPeriod" && <PeriodAsk onPick={pickPeriod} done={m.done} />}
                      {m.kind === "askRoute" && (
                        <div className="space-y-2">
                          <p>Which route? Type part of the name, or pick one:</p>
                          <Chips items={m.routes.map((r) => ({ ...r, key: r.id, label: r.route }))} onPick={pickRoute} disabled={m.done} />
                        </div>
                      )}
                      {(m.kind === "thinking" || m.kind === "loading") && (
                        <Working phase={m.kind === "thinking" ? "understand" : "fetch"} intentId={m.intentId} sources={m.sources} />
                      )}
                      {m.kind === "saved" && (
                        <div className="space-y-3">
                          <p className="whitespace-pre-wrap"><Rich text={m.entry.answer} /></p>
                          <p className="text-xs text-muted-foreground">
                            Saved answer · {m.entry.title}{m.entry.period ? ` · ${m.entry.period}` : ""} · {ago(m.entry.at)}
                          </p>
                          <Button variant="outline" size="sm" className="min-h-11 rounded-full" disabled={busy} onClick={() => ask(m.entry.question)}>
                            <RotateCcw />Get fresh numbers
                          </Button>
                        </div>
                      )}
                      {m.kind === "answer" && (
                        <Answer msg={m} isLast={m.id === lastAnswerId} onAsk={ask} onChangeDates={() => changeDates(m)} onEmail={emailAnswer} onOrder={(a) => !busy && startOrder(a)} onNoOrder={(a) => declineOrder(a)} />
                      )}
                    </div>
                  ),
                )}
                <div ref={endRef} />
              </div>
            </main>
            <div className="px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="mx-auto max-w-3xl">{composer}</div>
              <p className="mt-1.5 text-center text-[11px] text-muted-foreground">Answers are worked out from your fleet data. Check important figures.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function Insights() {
  return <InsightsChat variant="page" />;
}
