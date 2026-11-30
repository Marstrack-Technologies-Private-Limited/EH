/**
 * Raise a purchase order from the chat — the SAME two SPs and payload the
 * workshop module's Purchase Order screen uses (WORKSHOP-MODULE
 * PurchaseOrder.jsx, shape verified live there on 23/08/2026):
 *
 *   view 402  NEXTPONO            → the number this PO gets
 *   SP 185    header              { PONO, SUPPLIERCODE, PODATE, …, FINANCIALYEAR, INDUSTRY }
 *   SP 186    one call per line   { PONO, SERIALNO, ITEMCODE, ITEMQTY, ITEMRATE, ITEMDISC, … }
 *   view 645  read-back           → proves the header was written
 *
 * The PO is saved UNAPPROVED, so it still goes through the normal approval in
 * the workshop module — the chat only raises the request.
 *
 * This is a real write to the shared database. It runs only from the order
 * card's "Place order" button after the user has seen the full summary.
 */
import { AUTH_TOKEN, SESSION_TOKEN, VIEWS, query } from "@/api/insights-api.js";

const SP_URL = "https://devapi.tech23.net/global/globalSpHandler";

/** Who the PO is recorded against — the account behind the tokens (POs from it show this name today). */
export const ORDER_CREATED_BY = "web@gbsafrica.net";
export const ORDER_DIVISIONS = ["SGCIL WORKSHOP", "MARENGO HQ", "SGC SOUTHAFRICA", "NEW ARRIVALS"]; // view 340
export const PAY_MODES = ["ON CREDIT", "CASH", "BANK TRANSFER", "CHEQUE", "MOBILE MONEY"];
/** Purchase tax codes (view 1300, TAXCATEGORY = PURCHASES). */
const TAX = { vat: { code: "D", perc: 16 }, none: { code: "E", perc: 0 } };

const r2 = (n) => Number((Number(n) || 0).toFixed(2));
const ymd = (d = new Date()) => d.toISOString().slice(0, 10).replaceAll("-", "/");

/** Line + order totals, exactly as they will be posted. */
export function priceLine(l) {
  const tax = l.vatable ? TAX.vat : TAX.none;
  const rate = r2(l.rate);
  const net = r2(l.qty * rate * (1 - (Number(l.disc) || 0) / 100));
  const vat = r2((net * tax.perc) / 100);
  return { ...l, rate, tax, net, vat, gross: r2(net + vat) };
}
export function orderTotals(lines) {
  const priced = lines.map(priceLine);
  return {
    lines: priced,
    net: r2(priced.reduce((s, l) => s + l.net, 0)),
    vat: r2(priced.reduce((s, l) => s + l.vat, 0)),
    gross: r2(priced.reduce((s, l) => s + l.gross, 0)),
  };
}

async function callSp(sp, body) {
  const res = await fetch(`${SP_URL}?spname=${sp}`, {
    method: "POST",
    headers: { "content-type": "application/json", "auth-token": AUTH_TOKEN, "session-token": SESSION_TOKEN },
    body: JSON.stringify({ ...body, SUCCESS_STATUS: "", ERROR_STATUS: "" }),
  });
  if (!res.ok) throw new Error(`SP ${sp} failed (HTTP ${res.status}) — the purchase order was not completed.`);
  return res.json().catch(() => ({}));
}

/**
 * order: { supplier: { name, code }, currency, division, payMode, notes,
 *          lines: [{ code, name, uom, qty, rate, disc, vatable }] }
 * → { poNo, lines, total }   (throws with a plain message on failure)
 */
export async function createPurchaseOrder(order) {
  const { supplier, currency, division, payMode, notes = "" } = order;
  const t = orderTotals(order.lines.filter((l) => l.qty > 0));
  if (!supplier?.code) throw new Error("No supplier code — pick the supplier again.");
  if (!t.lines.length) throw new Error("Add at least one item with a quantity.");
  if (t.lines.some((l) => !(l.rate > 0))) throw new Error("Every item needs a rate above 0.");

  const next = await query(VIEWS.NEXT_PO, { limit: 1, fresh: true });
  const poNo = Number(next.rows[0]?.NEXTPONO);
  if (!poNo) throw new Error("Could not get the next PO number. Nothing was saved.");

  const today = ymd();
  const finYear = Number(today.slice(0, 4));
  await callSp(185, {
    PONO: poNo,
    POITEMSSERVICE: "STOCK",
    SUPPLIERCODE: supplier.code,
    PODATE: today,
    POVEHICLE: "ITEMS",
    DIVISION: division,
    PONOTES: notes,
    CREATEDBY: ORDER_CREATED_BY,
    CREATEDDATE: today,
    CREATEDTIME: new Date().toTimeString().slice(0, 8),
    AMOUNTEXCVAT: t.net,
    VATAMOUNT: t.vat,
    AMTOUNTINCLUSIVEVAT: t.gross,
    CURRENCYCODE: currency,
    MODEOFPAY: payMode,
    SUPPLIERNAME: supplier.name,
    FINANCIALYEAR: finYear,
    INDUSTRY: "TRANSPORT",
  });

  // Lines one after another (not in parallel) so SERIALNO order is kept and a
  // failure stops the rest.
  for (const [i, l] of t.lines.entries()) {
    await callSp(186, {
      PONO: poNo,
      PODATE: today,
      SERIALNO: i + 1,
      ITEMCODE: l.code,
      ITEMDESCRIPTION: l.name,
      UOM: l.uom ?? "",
      ITEMQTY: r2(l.qty),
      ITEMRATE: r2(l.rate),
      ITEMDISC: r2(l.disc),
      ITEMVAT: l.vatable ? 1 : 0,
      ITEMCURRENCY: currency,
      ITEMAMOUNT: l.gross,
      DIVISION: division,
      FINANCIALYEAR: finYear,
      ITEMRATEINCLUSIVE: r2(l.gross / l.qty),
      ITEMTAXCODE: l.tax.code,
      ITEMTAXPERC: l.tax.perc,
      CREATEDBY: ORDER_CREATED_BY,
      CREATEDDATE: today,
    });
  }

  const back = await query(VIEWS.PO_HEADERS, { where: { PONO: String(poNo) }, cols: ["PONO", "PONETAMT", "POCURRENCY"], limit: 1, fresh: true }).catch(() => ({ rows: [] }));
  return { poNo, lines: t.lines.length, total: t.gross, currency, confirmed: back.rows.length > 0 };
}
