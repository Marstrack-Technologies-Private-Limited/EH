/**
 * Turns one chat answer into an email: subject, HTML body and a plain-text
 * fallback. Email clients (Gmail, Outlook) ignore scripts, SVG and most CSS,
 * so everything is tables + inline styles, and the charts are table-cell bars.
 */
import { keyColumns } from "@/api/openai-router.js";

const INCOME = "#2a78d6";
const EXPENSE = "#eb6834";
const INK = "#1f1f1e";
const MUTED = "#6b6b68";
const LINE = "#e5e5e2";
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

const strip = (s) => String(s ?? "").replaceAll("**", "");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** Escapes, keeps **bold** and line breaks. */
const rich = (s) =>
  esc(s)
    .split("**")
    .map((p, i) => (i % 2 ? `<b>${p}</b>` : p))
    .join("")
    .replace(/\n/g, "<br>");

const cell = (v, c) => (c.fmt ? c.fmt(v) : (v ?? "—"));
const scopeText = (period, route) =>
  [route?.route, ...Object.entries(period?.scope ?? {}).map(([k, v]) => `${k} ${v}`)].filter(Boolean).join(" · ");

/** Default subject: "AI Fleet Assistant – Most profitable routes – 2026". */
export function emailSubject(msg) {
  const parts = ["AI Fleet Assistant", msg.intent.title, msg.period?.label ?? "All time", scopeText(msg.period, msg.route)];
  return parts.filter(Boolean).join(" – ").slice(0, 150);
}

function chartHtml(chart) {
  const items = (chart?.items ?? []).filter((i) => i.a > 0 || i.b > 0).slice(0, 10);
  if (!items.length) return "";
  const max = Math.max(...items.flatMap((i) => [i.a, i.b ?? 0]), 1);
  const bar = (v, color) => {
    const w = Math.max(1, Math.round((v / max) * 100));
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:3px"><tr>
<td width="${w}%" style="background:${color};height:8px;line-height:8px;font-size:0;border-radius:0 4px 4px 0">&nbsp;</td>${w < 100 ? `<td style="font-size:0">&nbsp;</td>` : ""}</tr></table>`;
  };
  const rows = items
    .map((i) => {
      const right = chart.single
        ? esc(i.detail ?? (chart.fmt ? chart.fmt(i.a) : compact.format(i.a)))
        : `${i.a - i.b < 0 ? `<span style="color:#c0392b">Loss ${compact.format(i.b - i.a)}</span>` : `Profit ${compact.format(i.a - i.b)}`}`;
      return `<tr><td style="padding:8px 0 4px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:12px;color:${INK}">${esc(i.label)}</td>
<td align="right" style="font-size:12px;color:${MUTED};white-space:nowrap">${right}</td></tr></table>
${bar(i.a, INCOME)}${chart.single ? "" : bar(i.b, EXPENSE)}
${chart.single ? "" : `<div style="font-size:11px;color:${MUTED};margin-top:2px">Income ${compact.format(i.a)} · Expense ${compact.format(i.b)}</div>`}
</td></tr>`;
    })
    .join("");
  const legend = chart.single
    ? ""
    : `<div style="font-size:12px;color:${MUTED};margin:2px 0 4px"><span style="color:${INCOME}">■</span> Income &nbsp;&nbsp; <span style="color:${EXPENSE}">■</span> Expense</div>`;
  return `<h2 style="font-size:15px;margin:24px 0 4px;color:${INK}">${esc(chart.title)}</h2>${legend}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`;
}

function tableHtml(table) {
  const rows = (table?.rows ?? []).slice(0, 5);
  if (!rows.length) return "";
  const cols = keyColumns(table.columns);
  const th = cols
    .map((c) => `<th align="${c.align === "right" ? "right" : "left"}" style="padding:7px 8px;background:#f3f3f1;font-size:12px;color:${INK};border-bottom:1px solid ${LINE}">${esc(c.label)}</th>`)
    .join("");
  const body = rows
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => `<td align="${c.align === "right" ? "right" : "left"}" style="padding:6px 8px;font-size:12px;color:${INK};border-bottom:1px solid ${LINE};${c.align === "right" ? "white-space:nowrap" : ""}">${esc(cell(r[c.key], c))}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<h2 style="font-size:15px;margin:24px 0 8px;color:${INK}">Top ${rows.length} of ${table.rows.length}</h2>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-collapse:collapse">
<thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

/** → { subject, html, text } for one answer message. */
export function buildEmail(msg, { subject, note } = {}) {
  const { out, intent, period, route } = msg;
  const question = msg.request?.question ?? msg.request?.text ?? "";
  const answer = msg.gptText ?? out.gptText ?? `${out.headline ?? ""}${out.advice ? `\n\n${out.advice}` : ""}`;
  const when = new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const scope = scopeText(period, route);
  subject = subject?.trim() || emailSubject(msg);

  const kpis = (out.kpis ?? []).slice(0, 6);
  const kpiHtml = kpis.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px"><tr>${kpis
        .map(
          (k, i) =>
            `${i && i % 3 === 0 ? "</tr><tr>" : ""}<td width="33%" valign="top" style="padding:4px">
<div style="border:1px solid ${LINE};border-radius:10px;padding:8px 10px"><div style="font-size:11px;color:${MUTED}">${esc(k.label)}</div>
<div style="font-size:14px;font-weight:600;color:${INK}">${esc(k.value)}</div></div></td>`,
        )
        .join("")}</tr></table>`
    : "";
  const warnings = (out.warnings ?? [])
    .map((w) => `<div style="background:#fff6e5;border:1px solid #f0c36d;border-radius:8px;padding:8px 12px;font-size:13px;margin-top:12px">⚠ ${esc(strip(w))}</div>`)
    .join("");
  const bullets = (out.bullets ?? []).filter(Boolean);

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f2">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:14px;font-family:Segoe UI,Arial,sans-serif;color:${INK}">
<tr><td style="background:${INCOME};border-radius:14px 14px 0 0;padding:18px 20px;color:#ffffff">
<div style="font-size:12px;opacity:.85">AI Fleet Assistant</div>
<div style="font-size:19px;font-weight:600;margin-top:2px">${esc(intent.title)}</div>
<div style="font-size:13px;opacity:.9;margin-top:4px">${esc(period?.label ?? "All time")}${scope ? ` · ${esc(scope)}` : ""}</div>
</td></tr>
<tr><td style="padding:18px 20px 22px">
${note ? `<p style="font-size:14px;margin:0 0 12px">${esc(note)}</p>` : ""}
${question ? `<div style="font-size:12px;color:${MUTED}">You asked</div><div style="font-size:14px;margin:2px 0 14px;font-style:italic">“${esc(question)}”</div>` : ""}
<div style="font-size:15px;line-height:1.55">${rich(answer)}</div>
${warnings}${kpiHtml}${chartHtml(out.chart)}${tableHtml(out.table)}
${bullets.length ? `<ul style="font-size:13px;color:${MUTED};padding-left:18px;margin:18px 0 0">${bullets.map((b) => `<li style="margin:3px 0">${rich(b)}</li>`).join("")}</ul>` : ""}
<p style="font-size:11px;color:${MUTED};margin:22px 0 0;border-top:1px solid ${LINE};padding-top:12px">
Based on: ${esc(intent.sources.join(" · "))}. ${esc(out.note ?? "")}<br>Amounts in ZMW. Sent ${esc(when)} from the AI Fleet Assistant.</p>
</td></tr></table></td></tr></table></body></html>`;

  const cols = keyColumns(out.table?.columns);
  const text = [
    `AI Fleet Assistant — ${intent.title}`,
    `Period: ${period?.label ?? "All time"}${scope ? ` · ${scope}` : ""}`,
    "",
    ...(note ? [note, ""] : []),
    ...(question ? [`You asked: "${question}"`, ""] : []),
    strip(answer),
    ...(out.warnings ?? []).map((w) => `! ${strip(w)}`),
    "",
    ...(out.kpis ?? []).slice(0, 6).map((k) => `${k.label}: ${k.value}`),
    ...((out.table?.rows ?? []).length
      ? ["", `Top ${Math.min(5, out.table.rows.length)}:`, ...out.table.rows.slice(0, 5).map((r, i) => `${i + 1}. ${cols.map((c) => `${c.label} ${cell(r[c.key], c)}`).join(" | ")}`)]
      : []),
    "",
    `Based on: ${intent.sources.join(", ")}. Amounts in ZMW. Sent ${when}.`,
  ].join("\n");

  return { subject, html, text };
}
