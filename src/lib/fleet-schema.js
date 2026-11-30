/**
 * Column catalog for the three fleet views — read live on 2026-11-12
 * (one sample row + distinct values per category column).
 *
 * Every column has a TYPE, and the type decides what a query may do with it:
 *
 *   type      filters allowed                        aggregates          other
 *   ───────── ────────────────────────────────────── ─────────────────── ─────────────────────
 *   date      date range (datecolumnN), isnull/isnotnull   MIN, MAX      orderby, group
 *   money     amount range, gt/gte/lt/lte, eq       SUM AVG MIN MAX     orderby
 *   number    amount range, gt/gte/lt/lte, eq/in    SUM AVG MIN MAX     orderby, group
 *   id        eq, ne, in, notin                     COUNT, MIN, MAX     orderby, group
 *   category  eq, ne, in, notin                     COUNT               orderby, group, distinct
 *   text      LIKE search, eq, ne, startswith/endswith  COUNT           orderby, group
 *
 * COUNT(*) is always allowed. Money is ZMW unless the note says otherwise.
 * The API layer (insights-api.js) validates every query against this file.
 */

export const TYPES = {
  date: { ops: ["isnull", "isnotnull"], aggs: ["MIN", "MAX", "COUNT"], range: "date" },
  money: { ops: ["eq", "gt", "gte", "lt", "lte", "isnull", "isnotnull"], aggs: ["SUM", "AVG", "MIN", "MAX", "COUNT"], range: "amount" },
  number: { ops: ["eq", "ne", "gt", "gte", "lt", "lte", "in", "notin", "isnull", "isnotnull"], aggs: ["SUM", "AVG", "MIN", "MAX", "COUNT"], range: "amount" },
  id: { ops: ["eq", "ne", "in", "notin", "gt", "gte", "lt", "lte", "isnull", "isnotnull"], aggs: ["COUNT", "MIN", "MAX"] },
  category: { ops: ["eq", "ne", "in", "notin", "like", "notlike", "isnull", "isnotnull"], aggs: ["COUNT"], distinct: true },
  text: { ops: ["eq", "ne", "in", "notin", "like", "notlike", "startswith", "endswith", "isnull", "isnotnull"], aggs: ["COUNT"], search: true },
  // Number-looking text keys (item codes "016", PO numbers). The server binds
  // "927" as a number, so `in` and OR groups 500 live — exact match only.
  code: { ops: ["eq", "ne", "isnull", "isnotnull"], aggs: ["COUNT", "MIN", "MAX"], search: true },
};

export const SCHEMA = {
  1933: {
    name: "Trip expenses",
    date: "TRANSDATE",
    // 9% of 2025 lines are CANCELLED — they must never be counted.
    defaults: { CANCELLATIONSTATUS: "NOT CANCELLED" },
    columns: {
      TRANSDATE: ["date", "Expense date"],
      PERIOD: ["category", "Month, YYYY-MM"],
      COSTTYPE: ["category", "MILEAGE & TRIP EXPENSES | FUEL EXPENSES"],
      JOBTYPE: ["category", "TRANSIT | LOCAL | (blank) | journey numbers"],
      ISSUETYPE: ["category", "STANDARD ISSUE | TOP UP"],
      DIVISION: ["category", "SGCIL WORKSHOP"],
      DEPARTMENT: ["category", "TRANSPORT"],
      VOUCHERNO: ["id", "Expense voucher"],
      JOURNEYNO: ["id", "Trip / journey number — same as trip income"],
      CONTRACTNUMBER: ["id", "Contract"],
      ROUTEID: ["id", "Route id (number) — joins to trip income ROUTEID (text)"],
      ROUTENAME: ["text", "Route name"],
      ROUTEDISTANCE: ["number", "Route km"],
      VEHICLE: ["text", "Truck — spacing varies: 'AID 6987 ZM', 'AID 6987ZM'"],
      TRUCKTYPE: ["category", "PRIME MOVER"],
      FLEETNO: ["text", "Fleet number"],
      VEHICLEMAKE: ["category", "Truck make"],
      VEHICLEMODEL: ["category", "Truck model"],
      DEFAULTTRAILER: ["text", "Trailer"],
      DRIVER: ["text", "Driver name"],
      RATE: ["number", "Rate in CURRENCY"],
      QTYISSUED: ["number", "Quantity issued (litres for fuel)"],
      LOCATION: ["text", "Location"],
      PAYMODE: ["category", "Paid through (KORRIDOR, DFS, ETOLLS…) — 60 values"],
      CURRENCY: ["category", "USD | ZMW"],
      EXCHRATE: ["number", "Rate to ZMW"],
      VALUE: ["money", "Amount in CURRENCY (not ZMW)"],
      FINALAMTINLOCALCURRENCY: ["money", "Amount in ZMW — use this for totals"],
      CREATEDBY: ["text", "Entered by"],
      APPROVALSTATUS: ["category", "APPROVED | NOT APPROVED"],
      APPROVEDBY: ["text", "Approved by"],
      FOREMAN: ["text", "Foreman"],
      CANCELLATIONSTATUS: ["category", "NOT CANCELLED | CANCELLED"],
      CANCELLEDBY: ["text", "Cancelled by"],
      FINANCIALSPOSTED: ["category", "POSTED | NOT POSTED"],
      JOURNALNO: ["id", "Journal"],
      EXPENSETYPE: ["text", "Expense type (DRIVER MILEAGE, tolls, peage…) — 700+ values"],
      NARRATION: ["text", "Free text"],
      LOADINGORDERNO: ["id", "Loading order"],
      CLIENTCODE: ["text", "Client code"],
      CLIENTNAME: ["text", "Client name"],
      PRODUCTNAME: ["category", "Cargo / product"],
    },
  },
  1935: {
    name: "Workshop costs",
    date: "TRANSDATE",
    defaults: {},
    columns: {
      LOCALCURRENCYEXCHRATE: ["number", "Always 1 (ZMW)"],
      USDEXCHRATE: ["number", "ZMW → USD rate"],
      COSTTYPE: ["category", "WORKSHOP EXPENSES | BREAKDOWN EXPENSES"],
      TRANSTYPE: ["category", "STOCK ISSUE | STOCK RETURN | BREAKDOWN STOCK ISSUE | BREAKDOWN MONIES | BREAKDOWN EXTRA COSTS | BREAKDOWN STOCK RETURN"],
      DIVISION: ["category", "SGCIL WORKSHOP | WHOLE COMPANY"],
      DEPARTMENT: ["category", "WORKSHOP"],
      JOBNO: ["id", "Workshop job (one breakdown/repair = one job)"],
      JOBSTARTDATE: ["date", "Job opened"],
      JOBCLOSEDATE: ["date", "Job closed"],
      JOBSTATUS: ["category", "CLOSED | OPEN | WIP | RECOVERED | RESPONDED"],
      HRSINYARD: ["number", "Hours the truck spent in the yard for the job (repeated on each line of the job)"],
      SHIFTID: ["id", "Shift"],
      JOBDESCRIPTION: ["text", "What was wrong / done"],
      DOCNO: ["id", "Issue document"],
      TRANSDATE: ["date", "Issue date"],
      PERIOD: ["category", "Month, YYYY-MM"],
      VEHICLE: ["text", "Truck or trailer"],
      TRUCKTYPE: ["category", "PRIME MOVER | TRAILER"],
      FLEETNO: ["text", "Fleet number"],
      VEHICLEMAKE: ["category", "Make"],
      VEHICLEMODEL: ["category", "Model"],
      KMREADING: ["number", "Odometer"],
      LASTKMREADINGDATE: ["date", "Odometer date"],
      DEFAULTTRAILER: ["text", "Trailer"],
      DEFAULTDRIVER: ["text", "Driver"],
      ITEMCODE: ["text", "Part code"],
      ITEMNAME: ["text", "Part name"],
      QTYISSUED: ["number", "Quantity"],
      ISSUELOCATION: ["category", "Store"],
      LASTISSUEDATE: ["date", "Previous issue of this part"],
      BRANDNO: ["text", "Brand number"],
      ISSUEDTO: ["text", "Mechanic"],
      UOM: ["category", "Unit"],
      RATE: ["money", "Unit cost ZMW"],
      VALUE: ["money", "Line value ZMW"],
      TOTALCOST: ["money", "Line cost ZMW — use this for totals"],
      SUPPLIER: ["text", "Supplier (blank)"],
      APPROVALSTATUS: ["category", "APPROVED"],
      PROCESSEDBY: ["text", "Processed by"],
      FOREMAN: ["text", "Foreman"],
    },
  },
  1936: {
    name: "Trip income",
    date: "LOADINGDATE",
    defaults: {},
    columns: {
      CONTRACTNO: ["id", "Contract"],
      CLIENTCODE: ["text", "Client code"],
      CLIENTNAME: ["text", "Client name"],
      ROUTEID: ["id", "Route id (text) — joins to trip expenses ROUTEID"],
      ROUTESTART: ["category", "Loading place"],
      ROUTEEND: ["category", "Destination"],
      ROUTENAME: ["text", "Route name"],
      DISTANCE: ["number", "Route km"],
      CARGOCLASS: ["category", "BRIDGING | BULK | CONSOLIDATION | EXPORT"],
      CARGOCATEGORY: ["category", "Cargo (COPPER CATHODES, SULPHUR…) — 21 values"],
      JOURNEYNO: ["id", "Trip / journey number"],
      DNOTENO: ["id", "Delivery note"],
      DDATE: ["date", "Delivery note date"],
      VEHICLE: ["text", "Truck"],
      TRAILER: ["text", "Trailer(s)"],
      DRIVER: ["text", "Driver"],
      LOADINGDATE: ["date", "Loaded"],
      QTYLOADED: ["number", "Quantity loaded (see UOM)"],
      UOM: ["category", "TONNES | M3 | UNITS (and KG on old trips)"],
      OFFLOADINGDATE: ["date", "Offloaded (null = still on the road)"],
      QTYOFFLOADED: ["number", "Quantity delivered"],
      QTYBILLED: ["number", "Quantity billed"],
      CURRENCY: ["category", "USD | (blank = not invoiced)"],
      INVOICEAMOUNT: ["money", "Invoice in CURRENCY"],
      INVAMTLOCALCURRENCY: ["money", "Invoice in ZMW — 0 until invoiced; use this for income"],
      ANTICIPATEDREVENUE: ["money", "Expected revenue — mixed currencies, do not add to income"],
    },
  },

  /* ---------------------------------------------- purchases + stock (2026-11-17) */

  1946: {
    name: "Purchases",
    date: "PODATE",
    // One row per GRN line. 23k lines, 2018-12 → 2026-08 (busiest 2019 and 2025).
    // Money is in CURRENCY (≈70% ZMW, 30% USD) — never add the two together.
    columns: {
      PURCHASESTYPE: ["category", "STOCK PURCHASES | NON STOCK PURCHASES"],
      DIVISION: ["category", "SGCIL WORKSHOP | ALFA ENERGIES"],
      LOCATION: ["category", "4 store locations"],
      PERIOD: ["category", "Month, YYYY-MM"],
      PODATE: ["date", "PO date"],
      GRNNO: ["id", "GRN number"],
      GRNDATE: ["date", "Goods received"],
      INVNO: ["text", "Supplier invoice"],
      DAYSTAKEN: ["number", "PO → GRN days (mostly 0)"],
      SUPPLIERNAME: ["text", "Supplier"],
      CLASSIFICATION: ["category", "SPARE PARTS | TYRES | LUBCRICANTS (sic) | BATTERIES | TOOLS | PPE | CONSUMABLES | OBE | NON STOCK"],
      CATEGORY: ["category", "SPARE PARTS | TYRES | LUBRICANTS | TOOLS | …"],
      MAKE: ["category", "Vehicle make"],
      ITEMCODE: ["code", "Item code"],
      PARTNAME: ["text", "Item description"],
      QTY: ["number", "Quantity bought"],
      UOM: ["category", "Unit"],
      RATEEXCVAT: ["money", "Unit rate excl VAT, in CURRENCY"],
      RATEINCVAT: ["money", "Unit rate incl VAT, in CURRENCY"],
      AMOUNTEXCVAT: ["money", "Line amount excl VAT, in CURRENCY"],
      AMTINCVAT: ["money", "Line amount incl VAT, in CURRENCY"],
      CURRENCY: ["category", "ZMW | USD"],
      COSTCENTRE: ["category", "Cost centre"],
    },
  },
  625: {
    name: "Items",
    // Item master with stock on hand. 2,318 items; REORDERLEVEL is almost never set.
    columns: {
      ITEMCODE: ["code", "Item code"],
      ITEMDESCRIPTION: ["text", "Item"],
      CLASSIFICATION: ["category", "SPARE PARTS | TYRES | LUBCRICANTS (sic) | BATTERIES | TOOLS | PPE | CONSUMABLES | OBE | LASHING EQUIPMENT"],
      CATEGORY: ["category", "Item category"],
      MAKE: ["category", "Vehicle make"],
      BASEUOM: ["category", "Unit"],
      QTY: ["number", "Stock on hand"],
      REORDERLEVEL: ["number", "Reorder level (rarely set)"],
      COSTPRICE: ["money", "Cost price (often blank)"],
      VATABLE: ["number", "1 = 16% VAT, 0 = none"],
      DEFAULTLOC: ["category", "Default store"],
    },
  },
  32: {
    name: "Suppliers",
    columns: {
      VENDORCODE: ["code", "Supplier code — SP 185 SUPPLIERCODE"],
      VENDNAME: ["text", "Supplier name (same spelling as view 1946 SUPPLIERNAME)"],
      CITY: ["text", "City"],
    },
  },
  402: { name: "Next PO number", columns: { NEXTPONO: ["number", "Next free PO number"] } },
  645: {
    name: "PO headers",
    columns: {
      PONO: ["code", "PO number"],
      PODATE: ["date", "PO date"],
      POSUPPLIERCODE: ["code", "Supplier code"],
      PONETAMT: ["money", "Total incl VAT, in POCURRENCY"],
      POCURRENCY: ["category", "Currency"],
      POAPPROVED: ["number", "1 = approved"],
    },
  },
};

/** Type of a column, or null when the view doesn't have it. */
export const colType = (view, col) => SCHEMA[view]?.columns[col]?.[0] ?? null;
