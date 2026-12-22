// Shared helpers for turning raw Bigin Pipelines records into the
// aggregates the CRM Analysis dashboard needs. Field names below are
// verified against /settings/fields via the GAS sync script — see
// PIPELINE_FIELDS in that script for the source of truth.

// Bigin returns lookups/picklists inconsistently — sometimes a plain
// string, sometimes { name, id }. Normalize to a plain string.
export function pick(record, field, fallback = "Unspecified") {
  const raw = record[field];
  if (raw == null || raw === "") return fallback;
  if (typeof raw === "object") return raw.name || raw.value || fallback;
  return String(raw);
}

export function pickNumber(record, field) {
  return Number(record[field]) || 0;
}

// Sub_Pipeline is a plain picklist. Only "Standard Pipeline" means open;
// anything else (Closed Won, Closed Lost, or whatever your closed values
// are) counts as closed — matches the split already used in your GAS sync.
export function isStandardPipeline(deal) {
  return pick(deal, "Sub_Pipeline", "") === "Standard Pipeline";
}

export function isClosed(deal) {
  return !isStandardPipeline(deal);
}

// Handles Bigin's inconsistent representations for a Yes/No or checkbox
// field: a real boolean true, or a string/picklist like "Yes"/"Approved"
// (case-insensitive). Anything else (No, Pending, blank, false) counts
// as not approved.
// ---------------------------------------------------------------------
// Which deals the dashboard counts: only the NSNOP programme's.
//
// This is the same rule the Bigin dashboards use (e.g. the "Total Pipeline"
// component: ... AND Category of Donation Is NSNOP): a deal counts as NSNOP
// only when its "Category of Donation" (API name Category_of_Donation) IS
// "NSNOP" (capitals don't matter). Everything else is left out of EVERY NSNOP
// page — applied once, when the deals are loaded (see pipelinesCache.js), so
// no page can forget it:
//   - category Rhapsody / IGCC      -> not NSNOP; shown on the Other Dashboards page
//   - category BLANK                -> not NSNOP (Bigin doesn't count it either).
//       If its company name carries the tag "(Rhapsody)" / "(IGCC)" it is
//       treated as that category and shown on the Other Dashboards page;
//       otherwise it appears nowhere until the category is filled in on Bigin.
//       /api/crm-analysis/data-scope?list=blank lists these deals' companies.
//   - a category that IS set always wins over the company-name tag.
// ---------------------------------------------------------------------
// The dashboards that take their own slice of the deals: Rhapsody and IGCC
// (Other Dashboards — by Category of Donation, so not NSNOP) and CER (the CER
// Dashboard — by Donation Type; see isCerDeal below). `?category=` on a route
// accepts these.
export const EXCLUDED_DONATION_CATEGORIES = ["rhapsody", "igcc", "cer"];

// Optional manual list, for blank-category deals whose company has no
// "(Rhapsody)" / "(IGCC)" tag in its name:
//
//   "Company name exactly as in Bigin (capitals don't matter)": "rhapsody" | "igcc",
//
// Only applies to blank categories. Normally not needed — fill in Category of
// Donation on Bigin instead and delete the line.
export const DONATION_CATEGORY_BY_COMPANY = {
  // "Example Company Pvt Ltd": "rhapsody",
};

// "(Rhapsody)" / "(IGCC)" in the company name — also matches a tag with extra
// words or spacing inside the brackets, e.g. "( Rhapsody )" or "(IGCC - Care)".
const COMPANY_TAGS = [
  { label: "Rhapsody", pattern: /\([^)]*\brhapsody\b[^)]*\)/i },
  { label: "IGCC", pattern: /\([^)]*\bigcc\b[^)]*\)/i },
];
function companyTagCategory(deal) {
  const acc = deal?.Account_Name;
  const name = acc && typeof acc === "object" ? acc.name : acc;
  if (!name) return "";
  const text = String(name);
  for (const t of COMPANY_TAGS) if (t.pattern.test(text)) return t.label;
  return "";
}

const normCompany = (name) => String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const COMPANY_CATEGORY = new Map(
  Object.entries(DONATION_CATEGORY_BY_COMPANY).map(([name, cat]) => [normCompany(name), String(cat).trim().toLowerCase()])
);
const CATEGORY_LABEL = { rhapsody: "Rhapsody", igcc: "IGCC" };

// The Category of Donation exactly as set in Bigin, as plain text ("" when
// blank). Handles a plain picklist value, a lookup-style { name } object, or
// a multi-select list.
function biginCategoryText(deal) {
  const v = deal?.Category_of_Donation;
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? x?.name ?? x?.value ?? "" : String(x))).join(", ").trim();
  if (typeof v === "object") return String(v.name ?? v.value ?? "").trim();
  return String(v).trim();
}

// The deal's category: what Bigin says if it says anything; for a blank one,
// "Rhapsody" / "IGCC" from the company-name tag (or the manual list above);
// otherwise "".
export function donationCategoryOf(deal) {
  const text = biginCategoryText(deal);
  if (text) return text;
  const tagged = companyTagCategory(deal);
  if (tagged) return tagged;
  if (COMPANY_CATEGORY.size === 0) return "";
  const acc = deal?.Account_Name;
  const company = acc && typeof acc === "object" ? acc.name : acc;
  const forced = COMPANY_CATEGORY.get(normCompany(company));
  return forced ? CATEGORY_LABEL[forced] || forced : "";
}

// True when the deal is an NSNOP deal — its category IS "NSNOP".
export function isNsnopDeal(deal) {
  return donationCategoryOf(deal).trim().toLowerCase() === "nsnop";
}

// True when the deal is left out of the NSNOP pages (anything that isn't NSNOP).
export function isExcludedDonationCategory(deal) {
  return !isNsnopDeal(deal);
}

// The categories that get their own dashboards ("Other Dashboards" page).
// `?category=rhapsody` / `igcc` on a route selects one of them; anything else
// means the normal NSNOP data.
export function parseDonationCategoryParam(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return EXCLUDED_DONATION_CATEGORIES.includes(v) ? v : null;
}

// The deal's Donation Type (the Bigin field of that name) as plain text, "" when
// blank — handles a plain picklist value, a { name } object or a multi-select list.
export function donationTypeOf(deal) {
  const v = deal?.Donation_Type;
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? x?.name ?? x?.value ?? "" : String(x))).join(", ").trim();
  if (typeof v === "object") return String(v.name ?? v.value ?? "").trim();
  return String(v).trim();
}

// The deal's "Donor" field from Bigin (the pipeline field of that name, loaded as
// `Donor_Field`) as plain text, "" when blank — a plain value, a { name } object or
// a list are all handled.
export function donorFieldOf(deal) {
  const v = deal?.Donor_Field;
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => textOf(x)).filter(Boolean).join(", ");
  return textOf(v);
}

// CER donations: the deals whose Donation Type is CER. (Their Category of
// Donation is NSNOP, so they also stay in the NSNOP pages.)
export function isCerDeal(deal) {
  return /\bcer\b/i.test(donationTypeOf(deal));
}

// True when the deal belongs to the slice named by `key`: "cer" by Donation Type;
// "rhapsody" / "igcc" by category, as a whole word.
export function matchesDonationCategory(deal, key) {
  if (key === "cer") return isCerDeal(deal);
  return new RegExp(`\\b${key}\\b`, "i").test(donationCategoryOf(deal));
}

// Keeps only the NSNOP deals and reports what happened (how many deals and how
// much money per category, and which were left out) so it can be checked at
// /api/crm-analysis/data-scope and in the server log.
export function applyDonationScope(records) {
  const byCategory = {};
  const kept = [];
  for (const d of records) {
    const cat = donationCategoryOf(d) || "(blank)";
    const excluded = !isNsnopDeal(d);
    const entry = (byCategory[cat] ||= { deals: 0, excluded });
    entry.deals += 1;
    if (!excluded) kept.push(d);
  }
  const info = {
    totalDeals: records.length,
    keptDeals: kept.length,
    excludedDeals: records.length - kept.length,
    rule: "A deal counts as NSNOP only when its Category of Donation is NSNOP (same as the Bigin dashboards).",
    byCategory,
  };
  return { kept, info };
}

export function isApprovedByRajesh(deal) {
  const raw = deal.Approved_by_Rajesh;
  if (raw === true) return true;
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    return v === "yes" || v === "true" || v === "approved";
  }
  if (raw && typeof raw === "object") {
    const v = String(raw.name || raw.value || "").trim().toLowerCase();
    return v === "yes" || v === "true" || v === "approved";
  }
  return false;
}

// A Standard Pipeline deal counts as genuine, forecastable open pipeline
// — matching the Overview page's "Pipeline 2026-2027" card — only once
// Rajesh has approved it and it hasn't stalled into a Lost or On Hold
// stage. Every pipeline total, breakdown, and table across the dashboard
// (Overview, Conversion, and the Pipeline page itself) should agree on
// this same rule rather than each computing its own definition of
// "pipeline".
export function isApprovedOpenPipeline(deal) {
  const stage = pick(deal, "Stage", "").toLowerCase();
  return isApprovedByRajesh(deal) && !stage.includes("lost") && !stage.includes("on hold");
}

// The open-pipeline rule of the Rhapsody and IGCC dashboards: an open (Standard
// Pipeline) deal that isn't Lost or On Hold. Unlike the NSNOP rule above it does
// NOT need "Approved by Rajesh" — that approval belongs to the NSNOP process, and
// Rhapsody / IGCC deals don't go through it.
export function isOpenPipelineStage(deal) {
  const stage = pick(deal, "Stage", "").toLowerCase();
  return !stage.includes("lost") && !stage.includes("on hold");
}

// Distinct donor count by Account_Name. Uses the lookup's id when present
// (more reliable than name, which can have casing/whitespace variants),
// falling back to the stringified name.
export function uniqueDonorKey(deal) {
  const raw = deal.Account_Name;
  if (raw && typeof raw === "object") return raw.id || raw.name || null;
  return raw || null;
}

// The Bigin company (Account) id behind a deal, as a string — used to match
// a donor to its Remarks (Bigin Notes) and Calls. null when the deal has no
// company record.
export function accountIdOf(deal) {
  const raw = deal?.Account_Name;
  return raw && typeof raw === "object" && raw.id != null ? String(raw.id) : null;
}

export function uniqueDonorCount(donors) {
  const keys = new Set();
  for (const d of donors) {
    const key = uniqueDonorKey(d);
    if (key) keys.add(key);
  }
  return keys.size;
}

// Groups donors by a field, returning amount total + unique donor count
// per group value. Used for Type, Donor Type, KAM, Platform breakdowns.
export function groupSummary(donors, field) {
  const groups = {}; // name -> { amount, donorKeys: Set }
  for (const d of donors) {
    const key = pick(d, field);
    if (!groups[key]) groups[key] = { amount: 0, donorKeys: new Set() };
    groups[key].amount += pickNumber(d, "Amount");
    const donorKey = uniqueDonorKey(d);
    if (donorKey) groups[key].donorKeys.add(donorKey);
  }
  return Object.entries(groups)
    .map(([name, g]) => ({
      name,
      amount: g.amount,
      donors: g.donorKeys.size,
    }))
    .sort((a, b) => b.amount - a.amount);
}

// Cross-tab: groups donors by Fiscal_year first, then runs groupSummary()
// on the given field within each year. Powers "split by financial year"
// AI questions (e.g. "Individual donor type amount split by FY") that
// the flat groupSummary() above can't answer on its own.
export function crossTabByFiscalYear(donors, field) {
  const byFY = {};
  for (const d of donors) {
    const fy = pick(d, "Fiscal_year", "Unspecified");
    if (!byFY[fy]) byFY[fy] = [];
    byFY[fy].push(d);
  }
  return Object.fromEntries(
    Object.entries(byFY)
      .filter(([fy]) => fy !== "Unspecified")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fy, fydonors]) => [fy, groupSummary(fydonors, field)])
  );
}

// Month names by JS month number (0 = January). A plain lookup: formatting
// a date with toLocaleString() for every deal was the slowest part of the
// FY Comparison page (tens of thousands of calls per request). Same names,
// same local-time month as before.
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const FY_MONTH_ORDER = [
  "April", "May", "June", "July", "August", "September",
  "October", "November", "December", "January", "February", "March",
];

// Month-wise summary for a set of donors, using Closing_Date for closed
// donors (the month the money actually landed) or a supplied date field.
// Always returns all 12 months April->March, zero-filled — so the table
// shows the full FY shape rather than only months with activity.
export function monthWiseSummary(donors, dateField = "Closing_Date") {
  const byMonth = {};
  for (const d of donors) {
    const raw = d[dateField];
    if (!raw) continue;
    const date = new Date(raw);
    if (isNaN(date)) continue;
    const monthName = MONTH_NAMES[date.getMonth()];
    if (!byMonth[monthName]) byMonth[monthName] = { amount: 0, donorKeys: new Set() };
    byMonth[monthName].amount += pickNumber(d, "Amount");
    const donorKey = uniqueDonorKey(d);
    if (donorKey) byMonth[monthName].donorKeys.add(donorKey);
  }
  return FY_MONTH_ORDER.map((m) => ({
    name: m,
    amount: byMonth[m] ? byMonth[m].amount : 0,
    donors: byMonth[m] ? byMonth[m].donorKeys.size : 0,
  }));
}

// ---------------------------------------------------------------------
// Overall Comparison page: every donor, every fiscal year.
//
// One entry per donor with ALL of their closed deals (fiscal year, month,
// amount, Type — newest first), so the page can filter by fiscal year /
// Type and total things up on the client without another request. Each
// entry also carries the donor's Platform, SPOC, KAM and Donor Type.
//
// `category` is the donor's CUMULATIVE closed total across ALL fiscal
// years (every Type), run through the usual A / B / C thresholds
// (A above ₹1 Cr, B ₹50 L to ₹1 Cr, C below ₹50 L). It's deliberately not
// narrowed by any filter on the page. (The FY Comparison / Engagement
// Status pages use the FY 2025-2026 total instead.)
// ---------------------------------------------------------------------
export function buildOverallComparison(closedDonors) {
  const byDonor = new Map();
  const years = new Set();
  for (const d of closedDonors) {
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const fy = pick(d, "Fiscal_year", "Unspecified");
    if (fy === "Unspecified") continue;
    years.add(fy);
    const k = String(key);
    let info = byDonor.get(k);
    if (!info) {
      info = { account: pick(d, "Account_Name"), accountId: accountIdOf(d), total: 0, deals: [], attrs: [] };
      byDonor.set(k, info);
    }
    const amount = pickNumber(d, "Amount");
    info.total += amount;
    const t = d.Closing_Date ? new Date(d.Closing_Date).getTime() || 0 : 0;
    info.deals.push({
      fy,
      month: monthNameOf(d.Closing_Date),
      amount,
      type: pick(d, "Type"),
      t,
    });
    // The donor-level details (Platform / SPOC / KAM / Donor Type) are
    // read off the donor's deals below — newest deal first.
    info.attrs.push({
      t,
      platform: pick(d, "Platform"),
      spoc: pick(d, "Spoc"),
      kam: pick(d, "Pipeline_KAM"),
      donorType: pick(d, "Type_of_donor"),
    });
  }

  const rows = [...byDonor.values()]
    .map((info) => {
      info.deals.sort((a, b) => b.t - a.t);
      // Platform / SPOC / KAM / Donor Type: the value on the donor's most
      // recent deal that actually has one filled in (null if none do).
      info.attrs.sort((a, b) => b.t - a.t);
      const known = (key) => info.attrs.map((a) => a[key]).find((v) => v && v !== "Unspecified") || null;
      return {
        account: info.account,
        accountId: info.accountId,
        platform: known("platform"),
        spoc: known("spoc"),
        kam: known("kam"),
        donorType: known("donorType"),
        total: info.total,
        category: categoryForAmount(info.total),
        deals: info.deals.map(({ fy, month, amount, type }) => ({ fy, month, amount, type })),
      };
    })
    .sort((a, b) => b.total - a.total);

  return { years: [...years].sort(), rows };
}

// ---------------------------------------------------------------------
// Donor remarks: Bigin Notes grouped by the company (Account) they sit on.
//
// `notes` are raw Bigin Notes records; each one's Parent_Id.id is the id of
// the record it belongs to. Only notes whose parent is one of `accountIds`
// (the companies that appear on deals) are kept; notes on anything else are
// ignored. Returns { [accountId]: [{ title, content, createdTime, author }] },
// newest first.
// ---------------------------------------------------------------------
export function buildDonorRemarks(notes, accountIds, dealToAccount, contactIds) {
  const wanted = accountIds instanceof Set ? accountIds : new Set(accountIds);
  const out = {};
  for (const n of notes || []) {
    let id = n?.Parent_Id?.id != null ? String(n.Parent_Id.id) : null;
    // A note on a pipeline record (deal) or a contact belongs to that record's company.
    // Every note is tagged with where it was written: "(Company)",
    // "(Contacts)" or "(Pipeline)".
    let source = "Company";
    if (id && !wanted.has(id) && dealToAccount?.has(id)) {
      source = contactIds?.has(id) ? "Contacts" : "Pipeline";
      id = dealToAccount.get(id);
    }
    if (!id || !wanted.has(id)) continue;
    let title = String(n.Note_Title || "").trim();
    let content = String(n.Note_Content || "").trim();
    if (!title && !content) continue; // an empty note says nothing
    if (source) {
      if (content) content = `${content} (${source})`;
      else title = `${title} (${source})`;
    }
    (out[id] ||= []).push({
      title,
      content,
      createdTime: n.Created_Time || null,
      author: n.Created_By?.name || n.Owner?.name || "",
    });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
  }
  return out;
}

// ---------------------------------------------------------------------
// Donor calls: Bigin Calls grouped by the company (Account) they're about.
//
// A call's "Related To" (What_Id) is normally the company itself; if it's a
// pipeline deal instead, `dealToAccount` (deal id -> company id) finds the
// company. Calls about anything else are ignored. Returns
// { [accountId]: [{ id, donorName, date, spoc, purpose, description, type,
// result }] }, newest first.
//   - donorName = the call's "To/From" (falling back to the related company)
//   - spoc      = "Call SPOC Names": the field's API name comes from
//                 fieldKeys.spoc when Bigin's field metadata was available,
//                 otherwise any field on the call with "spoc" in its name.
// ---------------------------------------------------------------------
export function buildDonorCalls(calls, fieldKeys, accountIds, dealToAccount) {
  const wanted = accountIds instanceof Set ? accountIds : new Set(accountIds);
  const text = (v) => {
    if (v == null) return "";
    if (Array.isArray(v)) return v.map(text).filter(Boolean).join(", ");
    if (typeof v === "object") return String(v.name ?? v.display_value ?? v.value ?? "").trim();
    return String(v).trim();
  };
  const out = {};
  for (const c of calls || []) {
    const relId = c?.What_Id?.id != null ? String(c.What_Id.id) : null;
    if (!relId) continue;
    const accountId = wanted.has(relId) ? relId : dealToAccount?.get(relId) || null;
    if (!accountId || !wanted.has(accountId)) continue;

    const spocKey = fieldKeys?.spoc || Object.keys(c).find((k) => /spoc/i.test(k));
    const toFrom = fieldKeys?.toFrom ? text(c[fieldKeys.toFrom]) : "";
    (out[accountId] ||= []).push({
      id: c.id != null ? String(c.id) : null,
      donorName: toFrom || text(c.Who_Id) || text(c.Subject) || text(c.What_Id),
      date: c.Call_Start_Time || null,
      spoc: spocKey ? text(c[spocKey]) : "",
      purpose: text(c.Call_Purpose),
      description: String(c.Description || "").trim(),
      type: text(c.Call_Type),
      result: text(c.Call_Result),
    });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  }
  return out;
}

// ---------------------------------------------------------------------
// Donor phone numbers: the numbers on each donor's Bigin company record and
// on its contacts, grouped by company id.
//
// `data` is { accounts, contacts, phoneFields } from fetchAllDonorPhones().
// Numbers from "Mobile" fields come first, then the rest (the company's own
// before its contacts'). The same number written two ways ("98765 43210" / "+91 98765
// 43210") is listed once. Returns { [accountId]: ["98765 43210", ...] } for
// the companies in `accountIds` that have at least one number.
// ---------------------------------------------------------------------
export function buildDonorPhones(data, accountIds) {
  const wanted = accountIds instanceof Set ? accountIds : new Set(accountIds);
  const phoneFields = data?.phoneFields || {};
  // [{ n: "98765 43210", mobile: true }] — `mobile` = it came from a field
  // whose name says "mobile" (those are listed before landline-style ones).
  const numbersOf = (rec, module) => {
    const known = phoneFields[module] || [];
    const keys = known.length ? known : Object.keys(rec).filter((k) => /phone|mobile/i.test(k));
    return keys
      .map((k) => ({ n: String(rec[k] ?? "").trim(), mobile: /mobile/i.test(k) }))
      .filter((x) => x.n);
  };
  // two spellings of one number share a key: digits only, last 10
  const keyOf = (num) => {
    const digits = num.replace(/\D/g, "");
    return digits.length > 10 ? digits.slice(-10) : digits;
  };

  const found = {}; // id -> [{ n, mobile }]
  const seen = {};
  const add = (id, nums) => {
    for (const x of nums) {
      const k = keyOf(x.n);
      if (!k) continue;
      (seen[id] ||= new Set());
      if (seen[id].has(k)) continue;
      seen[id].add(k);
      (found[id] ||= []).push(x);
    }
  };

  for (const rec of data?.accounts || []) {
    const id = rec?.id != null ? String(rec.id) : null;
    if (id && wanted.has(id)) add(id, numbersOf(rec, "Accounts"));
  }
  for (const rec of data?.contacts || []) {
    const id = rec?.Account_Name?.id != null ? String(rec.Account_Name.id) : null;
    if (id && wanted.has(id)) add(id, numbersOf(rec, "Contacts"));
  }

  const out = {};
  for (const [id, list] of Object.entries(found)) {
    // mobile-field numbers first, otherwise the order they were found in
    out[id] = [...list].sort((a, b) => Number(b.mobile) - Number(a.mobile)).map((x) => x.n);
  }
  return out;
}

// Standard pipeline donors aren't closed yet, so there's no Closing_Date
// to bucket by. Expected_Conversion_Month is a picklist (plain string
// like "April"), not a date — group directly on that value instead of
// trying to parse it as a Date. Also always returns all 12 months.
export function monthWiseFromPicklist(donors, field = "Expected_Conversion_Month") {
  const byMonth = {};
  for (const d of donors) {
    const monthName = pick(d, field, null);
    if (!monthName) continue;
    if (!byMonth[monthName]) byMonth[monthName] = { amount: 0, donorKeys: new Set() };
    byMonth[monthName].amount += pickNumber(d, "Amount");
    const donorKey = uniqueDonorKey(d);
    if (donorKey) byMonth[monthName].donorKeys.add(donorKey);
  }
  return FY_MONTH_ORDER.map((m) => ({
    name: m,
    amount: byMonth[m] ? byMonth[m].amount : 0,
    donors: byMonth[m] ? byMonth[m].donorKeys.size : 0,
  }));
}

// Maps a JS Date's calendar month to its position in the April->March
// fiscal year (April = 0 ... March = 11). Used to build "year-to-date"
// comparisons that always mean "same stretch of months" regardless of
// which two fiscal years are being compared.
export function fiscalMonthIndex(date) {
  return (date.getMonth() + 9) % 12; // getMonth(): Jan=0..Dec=11
}

// Totals for only the donors whose Closing_Date falls on or before the
// given fiscal-month cutoff (inclusive). E.g. cutoffFiscalIndex for
// August (fiscal index 4) includes April-August, excludes September+.
// This is what makes a mid-year FY-to-FY comparison fair: both sides
// only count the same stretch of months.
export function ytdTotals(donors, dateField, cutoffFiscalIndex) {
  const subset = donors.filter((d) => {
    const raw = d[dateField];
    if (!raw) return false;
    const date = new Date(raw);
    if (isNaN(date)) return false;
    return fiscalMonthIndex(date) <= cutoffFiscalIndex;
  });
  return totalsFor(subset);
}

export function monthNameOf(closingDate) {
  if (!closingDate) return null;
  const d = new Date(closingDate);
  return isNaN(d) ? null : MONTH_NAMES[d.getMonth()];
}

// Engaged / Not Engaged donor COUNTS for every month at once, in a single
// pass over the deals. Gives exactly the same numbers as calling
// buildMonthDonorBreakdown() once per month and reading
// matching.donorCount / missing.donorCount — but that rebuilt the whole
// donor grouping for each of the 12 months, which was most of the time
// spent loading the By Month table.
//   - engaged:     gave in that month in fy1 AND gave anything in fy2
//   - not engaged: gave in that month in fy1 and nothing at all in fy2
// Returns { April: { matching, missing }, May: { ... }, ... }.
export function buildMonthEngagementCounts(donors, fy1, fy2) {
  const byDonor = new Map(); // donor key -> { fy1Months: Set, fy2Any: boolean }
  for (const d of donors) {
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const fy = pick(d, "Fiscal_year", "Unspecified");
    if (fy !== fy1 && fy !== fy2) continue;
    let info = byDonor.get(key);
    if (!info) {
      info = { fy1Months: new Set(), fy2Any: false };
      byDonor.set(key, info);
    }
    if (fy === fy2) info.fy2Any = true;
    if (fy === fy1) {
      const m = monthNameOf(d.Closing_Date);
      if (m) info.fy1Months.add(m);
    }
  }

  const counts = {};
  for (const m of FY_MONTH_ORDER) counts[m] = { matching: 0, missing: 0 };
  for (const info of byDonor.values()) {
    for (const m of info.fy1Months) {
      if (info.fy2Any) counts[m].matching++;
      else counts[m].missing++;
    }
  }
  return counts;
}

// ---------------------------------------------------------------------
// Donor Category (A / B / C) — NOT a CRM field; calculated here.
//
// A donor's category comes from their TOTAL closed amount in the basis
// fiscal year (FY 2025-2026), added up across every deal, Type, KAM and
// Platform — deliberately NOT narrowed by whatever filters are active on
// screen, so a donor keeps the same category however the page is
// filtered:
//   A  = more than ₹1 Cr
//   B  = ₹50 L up to and including ₹1 Cr
//   C  = under ₹50 L
// A donor who gave nothing in the basis year has no total to classify,
// so they get no category (null) rather than being called "C".
// ---------------------------------------------------------------------
export const CATEGORY_BASIS_FY = "2025-2026";
export const CATEGORY_A_ABOVE = 10000000; // ₹1 Cr
export const CATEGORY_B_FROM = 5000000; // ₹50 L

export function categoryForAmount(total) {
  if (!(total > 0)) return null;
  if (total > CATEGORY_A_ABOVE) return "A";
  if (total >= CATEGORY_B_FROM) return "B";
  return "C";
}

// donor key (as a string) -> "A" | "B" | "C". Pass it ALL closed deals,
// not a filtered list (see above).
export function buildDonorCategories(closedDonors, basisFY = CATEGORY_BASIS_FY) {
  const totals = new Map();
  for (const d of closedDonors) {
    if (pick(d, "Fiscal_year", "") !== basisFY) continue;
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const k = String(key);
    totals.set(k, (totals.get(k) || 0) + pickNumber(d, "Amount"));
  }
  const out = new Map();
  for (const [k, total] of totals) {
    const c = categoryForAmount(total);
    if (c) out.set(k, c);
  }
  return out;
}

export function donorCategory(categoryMap, donorKey) {
  if (!categoryMap || donorKey == null) return null;
  return categoryMap.get(String(donorKey)) || null;
}

// Builds the 5-way donor breakdown (Matching / Missing / Returning
// (different month) / New / Past) for one calendar month, comparing fy1
// vs fy2. See route comment for the exact definition of each bucket.
// `donors` should already be filtered to isClosed (and any Type filter)
// before calling this.
//
//   - matching:  gave in fy1's clicked month AND gave again somewhere in
//                fy2 (any month)
//   - missing:   gave in fy1's clicked month, gave NOTHING in fy2 at all
//   - returning: gave in fy2's clicked month, AND gave in fy1 at some
//                OTHER month (i.e. shifted when they gave, not new)
//   - newDonors: gave in fy2's clicked month, with NO giving history at
//                all — not in fy1, not in any earlier year either. A
//                genuinely first-time donor.
//   - past:      gave in fy2's clicked month, nothing in fy1, but DID
//                give in some earlier fiscal year (a lapsed donor
//                returning)
export function buildMonthDonorBreakdown(donors, fy1, fy2, month, categoryMap = null) {
  const byDonor = {}; // donorKey -> { account, byFY: { [fiscalYear]: [entry, ...] } }

  for (const d of donors) {
    const donorKey = uniqueDonorKey(d);
    if (!donorKey) continue;
    const fy = pick(d, "Fiscal_year", "Unspecified");
    if (!byDonor[donorKey]) byDonor[donorKey] = { account: pick(d, "Account_Name"), accountId: accountIdOf(d), byFY: {} };
    if (!byDonor[donorKey].byFY[fy]) byDonor[donorKey].byFY[fy] = [];
    byDonor[donorKey].byFY[fy].push({
      amount: pickNumber(d, "Amount"),
      type: pick(d, "Type"),
      month: monthNameOf(d.Closing_Date),
      kam: pick(d, "Pipeline_KAM"),
      platform: pick(d, "Platform"),
      spoc: pick(d, "Spoc"),
    });
  }

  function aggregate(entries) {
    if (!entries || entries.length === 0) return null;
    const amount = entries.reduce((s, e) => s + e.amount, 0);
    const type = [...new Set(entries.map((e) => e.type))].join(" / ");
    const monthLabel = [...new Set(entries.map((e) => e.month).filter(Boolean))].join(", ");
    const last = entries[entries.length - 1];
    // amount per Type (Cash / Kind / School Engagement), for a donor who gave more than one
    const perType = {};
    for (const e of entries) perType[e.type] = (perType[e.type] || 0) + e.amount;
    const rank = (t) => {
      const i = ["Cash", "Kind", "School Engagement"].indexOf(t);
      return i < 0 ? 99 : i;
    };
    const split = Object.entries(perType)
      .map(([t, a]) => ({ type: t, amount: a }))
      .sort((x, y) => rank(x.type) - rank(y.type) || String(x.type).localeCompare(String(y.type)));
    return { amount, type, split, month: monthLabel, kam: last.kam, platform: last.platform, spoc: last.spoc };
  }

  // Amount per month for a donor's entries, in the same first-seen order
  // as the month label produced by aggregate() — so a hover popup can
  // show how the total splits across those months. Gifts in the same
  // month are added together; an entry with no closing date goes under
  // "No closing date" so the lines still add up to the total.
  function monthSplitOf(entries) {
    const order = [];
    const totals = {};
    for (const e of entries) {
      const m = e.month || "No closing date";
      if (!(m in totals)) {
        totals[m] = 0;
        order.push(m);
      }
      totals[m] += e.amount;
    }
    return order.map((m) => ({ month: m, amount: totals[m] }));
  }

  function priorYearsLabel(byFY) {
    return Object.entries(byFY)
      .filter(([fy]) => fy !== fy1 && fy !== fy2)
      .map(([fy, entries]) => {
        const amt = entries.reduce((s, e) => s + e.amount, 0);
        const type = [...new Set(entries.map((e) => e.type))].join("/");
        return `FY ${fy}: \u20b9${amt.toLocaleString("en-IN")} (${type})`;
      })
      .join("; ");
  }

  const matching = [];
  const missing = [];
  const returning = [];
  const trulyNew = [];
  const past = [];

  for (const [donorKey, info] of Object.entries(byDonor)) {
    const category = donorCategory(categoryMap, donorKey);
    const fy1All = info.byFY[fy1] || [];
    const fy2All = info.byFY[fy2] || [];
    const fy1Month = fy1All.filter((e) => e.month === month);
    const fy2Month = fy2All.filter((e) => e.month === month);

    const otherYearEntries = Object.entries(info.byFY)
      .filter(([fy]) => fy !== fy1 && fy !== fy2)
      .flatMap(([, entries]) => entries);

    const inFY1Month = fy1Month.length > 0;
    const inFY2Month = fy2Month.length > 0;
    const inFY1Any = fy1All.length > 0;
    const inFY2Any = fy2All.length > 0;
    const inOther = otherYearEntries.length > 0;

    if (inFY1Month && inFY2Any) {
      // Matching means "gave in FY1's clicked month AND gave again
      // somewhere in FY2" — not necessarily the SAME month. A donor who
      // gave in April 2025-2026 and again in July 2026-2027 still
      // counts as matching (they came back), just in a different month
      // — that's exactly what the Month column below is for. Using
      // fy2All (every FY2 entry for this donor) rather than just
      // fy2Month means their full FY2 giving shows here even when it
      // spans more than one month.
      const a1 = aggregate(fy1Month);
      const a2 = aggregate(fy2All);
      const diffAmount = a2.amount - a1.amount;
      const diffPct = a1.amount > 0 ? (diffAmount / a1.amount) * 100 : a2.amount > 0 ? 100 : null;
      matching.push({
        account: info.account,
        accountId: info.accountId,
        category,
        fy1Amount: a1.amount,
        fy1Type: a1.type,
        fy1TypeSplit: a1.split,
        fy1Month: a1.month,
        fy2Amount: a2.amount,
        fy2Type: a2.type,
        fy2TypeSplit: a2.split,
        fy2Month: a2.month,
        fy2MonthSplit: monthSplitOf(fy2All),
        diffAmount,
        diffPct,
        kam: a2.kam,
        spoc: a2.spoc,
      });
    } else if (inFY1Month && !inFY2Any) {
      const a1 = aggregate(fy1Month);
      missing.push({
        account: info.account,
        accountId: info.accountId,
        category,
        fy1Amount: a1.amount,
        fy1Type: a1.type,
        fy1TypeSplit: a1.split,
        kam: a1.kam,
        spoc: a1.spoc,
      });
    } else if (inFY2Month) {
      const a2 = aggregate(fy2Month);
      if (inFY1Any) {
        // Shifted which month they gave in — not new, just gave fy1
        // somewhere other than this month.
        const a1 = aggregate(fy1All);
        returning.push({
          account: info.account,
          accountId: info.accountId,
          category,
          fy1Amount: a1.amount,
          fy1Type: a1.type,
        fy1TypeSplit: a1.split,
          fy1Month: a1.month,
          fy2Amount: a2.amount,
          fy2Type: a2.type,
        fy2TypeSplit: a2.split,
          platform: a2.platform,
          kam: a2.kam,
          spoc: a2.spoc,
        });
      } else if (inOther) {
        // Lapsed donor returning after a gap of one or more years.
        past.push({
          account: info.account,
          accountId: info.accountId,
          category,
          priorSummary: priorYearsLabel(info.byFY),
          fy2Amount: a2.amount,
          fy2Type: a2.type,
        fy2TypeSplit: a2.split,
          platform: a2.platform,
          kam: a2.kam,
          spoc: a2.spoc,
        });
      } else {
        // Genuinely first-time donor: no fy1 giving, no giving in any
        // earlier fiscal year either.
        trulyNew.push({
          account: info.account,
          accountId: info.accountId,
          category,
          fy2Amount: a2.amount,
          fy2Type: a2.type,
        fy2TypeSplit: a2.split,
          platform: a2.platform,
          kam: a2.kam,
          spoc: a2.spoc,
        });
      }
    }
    // else: no activity in this month for either year — irrelevant to this view.
  }

  const sumBy = (arr, key) => arr.reduce((s, r) => s + (r[key] || 0), 0);

  return {
    matching: { rows: matching, donorCount: matching.length, totalAmount: sumBy(matching, "fy2Amount") },
    missing: { rows: missing, donorCount: missing.length, totalAmount: sumBy(missing, "fy1Amount") },
    returning: { rows: returning, donorCount: returning.length, totalAmount: sumBy(returning, "fy2Amount") },
    newDonors: { rows: trulyNew, donorCount: trulyNew.length, totalAmount: sumBy(trulyNew, "fy2Amount") },
    past: { rows: past, donorCount: past.length, totalAmount: sumBy(past, "fy2Amount") },
  };
}

// Full donor-wise retention view: every donor who gave anything in fy1,
// broken into one row per (donor, Type) combination, showing what that
// same donor+type did in fy2. "Engaged" means the donor has ANY closed
// deal in fy2 (any type) — a donor can be "Engaged" overall while still
// showing "-" on a specific type row they didn't repeat.
export function buildEngagementComparison(donors, standarddonors, fy1, fy2, categoryMap = null) {
  const byDonor = {}; // donorKey -> { account, byFY: { [fy]: { [type]: {amount, deals, kam, platform, spoc, donorType} } } }

  for (const d of donors) {
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const fy = pick(d, "Fiscal_year", "Unspecified");
    const type = pick(d, "Type");
    if (!byDonor[key]) byDonor[key] = { account: pick(d, "Account_Name"), accountId: accountIdOf(d), byFY: {} };
    if (!byDonor[key].byFY[fy]) byDonor[key].byFY[fy] = {};
    if (!byDonor[key].byFY[fy][type]) {
      byDonor[key].byFY[fy][type] = { amount: 0, deals: [] };
    }
    const bucket = byDonor[key].byFY[fy][type];
    const dealAmount = pickNumber(d, "Amount");
    bucket.amount += dealAmount;
    // Every individual deal in this (donor, FY, Type) bucket, kept
    // alongside the running total — a donor can have several deals of
    // the same Type in one FY (e.g. two separate Cash gifts in the same
    // month), and the comparison table needs to show each one rather
    // than collapsing them into a single "last deal wins" month.
    bucket.deals.push({ amount: dealAmount, month: monthNameOf(d.Closing_Date), closingDate: d.Closing_Date || null });
    // Last deal seen wins for these donor-attribute fields — a reasonable
    // "most recent" proxy since we don't have a definitive record here.
    bucket.kam = pick(d, "Pipeline_KAM");
    bucket.platform = pick(d, "Platform");
    bucket.spoc = pick(d, "Spoc");
    bucket.donorType = pick(d, "Type_of_donor");
    // Last deal's closing month wins too, same "most recent" proxy as
    // kam/platform/spoc/donorType above — kept for filtering/sorting on
    // this column; the full per-deal breakdown lives in bucket.deals.
    bucket.month = monthNameOf(d.Closing_Date);
  }

  // Open/Standard Pipeline donors for the current fiscal year (fy2),
  // keyed by donor + Type — lets each row also show what's still
  // forecasted for that same donor+type combo, alongside their closed
  // history. Expected_Conversion_Month is a picklist, not a date, so
  // it's collected as text (joined if a donor has more than one
  // expected month for the same type) rather than parsed as a Date.
  const pipelineByDonorType = {};
  for (const d of standarddonors) {
    if (pick(d, "Fiscal_year", "") !== fy2) continue;
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const type = pick(d, "Type");
    if (!pipelineByDonorType[key]) pipelineByDonorType[key] = {};
    if (!pipelineByDonorType[key][type]) {
      pipelineByDonorType[key][type] = { amount: 0, months: new Set() };
    }
    pipelineByDonorType[key][type].amount += pickNumber(d, "Amount");
    const expectedMonth = pick(d, "Expected_Conversion_Month", null);
    if (expectedMonth) pipelineByDonorType[key][type].months.add(expectedMonth);
  }

// Most-recent-first (by real closing date), matching the Donor History
// popup's convention — nulls sink to the end.
function sortDealsDesc(deals) {
  return [...(deals || [])].sort((a, b) => {
    const da = a.closingDate ? new Date(a.closingDate).getTime() : -Infinity;
    const db = b.closingDate ? new Date(b.closingDate).getTime() : -Infinity;
    return db - da;
  });
}

  const rows = [];
  for (const [donorKey, info] of Object.entries(byDonor)) {
    const fy1Types = info.byFY[fy1] || {};
    const fy2Types = info.byFY[fy2] || {};
    if (Object.keys(fy1Types).length === 0) continue; // base = donors active in fy1

    const engaged = Object.keys(fy2Types).length > 0;
    const rep = Object.values(fy2Types)[0] || Object.values(fy1Types)[0];
    const pipelineForDonor = pipelineByDonorType[donorKey] || {};

    const allTypes = new Set([...Object.keys(fy1Types), ...Object.keys(fy2Types), ...Object.keys(pipelineForDonor)]);
    for (const type of allTypes) {
      const a1 = fy1Types[type];
      const a2 = fy2Types[type];
      const fy1Amount = a1 ? a1.amount : null;
      const fy2Amount = a2 ? a2.amount : null;
      let diffAmount = null;
      let diffPct = null;
      if (fy1Amount != null && fy2Amount != null) {
        diffAmount = fy2Amount - fy1Amount;
        diffPct = fy1Amount > 0 ? (diffAmount / fy1Amount) * 100 : fy2Amount > 0 ? 100 : 0;
      }
      const pipeline = pipelineForDonor[type];
      rows.push({
        account: info.account,
        accountId: info.accountId,
        fy1Amount,
        fy1Type: fy1Amount != null ? type : null,
        fy1Month: a1 ? a1.month : null,
        // Per-deal breakdown behind fy1Amount/fy1Month above — a donor
        // can have several deals of the same Type in one FY (e.g. two
        // Cash gifts in the same or different months), and the table
        // shows each one individually instead of just the combined
        // total + last-deal month.
        fy1Deals: a1 ? sortDealsDesc(a1.deals).map((x) => ({ amount: x.amount, month: x.month })) : [],
        fy2Amount,
        fy2Type: fy2Amount != null ? type : null,
        fy2Month: a2 ? a2.month : null,
        fy2Deals: a2 ? sortDealsDesc(a2.deals).map((x) => ({ amount: x.amount, month: x.month })) : [],
        diffAmount,
        absDiffAmount: diffAmount != null ? Math.abs(diffAmount) : null,
        diffPct,
        engaged,
        pipelineAmount: pipeline ? pipeline.amount : null,
        pipelineMonth: pipeline && pipeline.months.size > 0 ? [...pipeline.months].join(", ") : null,
        platform: rep.platform,
        spoc: rep.spoc,
        kam: rep.kam,
        donorType: rep.donorType,
        // A / B / C — calculated from the donor's FY 2025-2026 total (see
        // buildDonorCategories), NOT the CRM's own Category field. null =
        // the donor gave nothing in that year, so has no category.
        category: donorCategory(categoryMap, donorKey),
      });
    }
  }

  // Group by donor before sorting so a donor's multiple Type rows always
  // land next to each other — required for the table to merge Donor
  // Name and Engagement Status into one visual row per donor. Donors are
  // ordered by their combined fy1+fy2 total; each donor's own rows are
  // ordered by fy1Amount (biggest first).
  const byAccount = {};
  for (const row of rows) {
    if (!byAccount[row.account]) byAccount[row.account] = [];
    byAccount[row.account].push(row);
  }
  const groups = Object.values(byAccount).map((groupRows) => {
    const total = groupRows.reduce((s, r) => s + (r.fy1Amount || 0) + (r.fy2Amount || 0), 0);
    groupRows.sort((a, b) => (b.fy1Amount || 0) - (a.fy1Amount || 0));
    return { total, groupRows };
  });
  groups.sort((a, b) => b.total - a.total);

  return groups.flatMap((g) => g.groupRows);
}

// The 3 standard engagement Types. Tables that group by Type always show
// all 3, zero-filled, even if a KAM/FY combo has no donors of that Type —
// keeps the table shape consistent for the KAM comparison view.
export const STANDARD_TYPES = ["Cash", "Kind", "School Engagement"];

// Groups a set of donors by Type, then by Platform within each Type,
// summing amount and unique donor count at both levels. Always returns
// all 3 STANDARD_TYPES (zero-filled); Platforms are whatever's actually
// present in the data for that Type, sorted alphabetically.
// `typesToSeed` defaults to every Standard Type, so a KAM with zero
// Cash deals (say) still shows an empty Cash column for a consistent
// layout across different KAM selections. When the caller has an
// active Type filter, pass just the selected types instead — that's
// what makes a deselected Type (e.g. School Engagement) disappear from
// the table entirely rather than showing up as an all-zero column,
// since it's never pre-seeded and the input `donors` won't contain it
// either.
export function buildTypePlatformBreakdown(donors, typesToSeed = STANDARD_TYPES) {
  const byType = {};
  for (const type of typesToSeed) byType[type] = { byPlatform: {}, donorKeys: new Set(), amount: 0 };

  for (const d of donors) {
    const type = pick(d, "Type");
    if (!byType[type]) byType[type] = { byPlatform: {}, donorKeys: new Set(), amount: 0 };
    const platform = pick(d, "Platform");
    if (!byType[type].byPlatform[platform]) {
      byType[type].byPlatform[platform] = { amount: 0, donorKeys: new Set() };
    }
    const amt = pickNumber(d, "Amount");
    byType[type].byPlatform[platform].amount += amt;
    byType[type].amount += amt;
    const donorKey = uniqueDonorKey(d);
    if (donorKey) {
      byType[type].byPlatform[platform].donorKeys.add(donorKey);
      byType[type].donorKeys.add(donorKey);
    }
  }

  const allTypeNames = new Set([...typesToSeed, ...Object.keys(byType)]);
  const types = [...allTypeNames].map((type) => {
    const info = byType[type] || { byPlatform: {}, donorKeys: new Set(), amount: 0 };
    const platforms = Object.keys(info.byPlatform).sort();
    return {
      type,
      platforms,
      byPlatform: Object.fromEntries(
        platforms.map((p) => [p, { amount: info.byPlatform[p].amount, donors: info.byPlatform[p].donorKeys.size }])
      ),
      total: { amount: info.amount, donors: info.donorKeys.size },
    };
  });
  // Keep the 3 standard types first (in their fixed order), any
  // non-standard Type found in the data tacked on after.
  types.sort((a, b) => {
    const ai = STANDARD_TYPES.indexOf(a.type);
    const bi = STANDARD_TYPES.indexOf(b.type);
    if (ai === -1 && bi === -1) return a.type.localeCompare(b.type);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });

  const grandTotalAmount = types.reduce((s, t) => s + t.total.amount, 0);
  return { types, grandTotalAmount };
}

export function totalsFor(donors) {
  return {
    amount: donors.reduce((sum, d) => sum + pickNumber(d, "Amount"), 0),
    donors: uniqueDonorCount(donors),
    count: donors.length,
  };
}

// Merges two groupSummary() results (e.g. "By KAM" for two different
// fiscal years) into side-by-side comparison rows, keyed by name. Names
// that only exist in one FY still show up, with 0 for the missing side.
export function mergeBreakdowns(rowsA, rowsB) {
  const map = {};
  for (const r of rowsA) {
    map[r.name] = { name: r.name, amountA: r.amount, donorsA: r.donors, amountB: 0, donorsB: 0 };
  }
  for (const r of rowsB) {
    if (!map[r.name]) {
      map[r.name] = { name: r.name, amountA: 0, donorsA: 0, amountB: r.amount, donorsB: r.donors };
    } else {
      map[r.name].amountB = r.amount;
      map[r.name].donorsB = r.donors;
    }
  }
  return Object.values(map).sort(
    (a, b) => (b.amountA + b.amountB) - (a.amountA + a.amountB)
  );
}
// Finds donors matching an arbitrary set of "gave in these FYs" AND "did
// NOT give in these FYs" conditions — powers free-text queries like
// "donated in 2022-23, 2023-24, 2024-25, and 2026-27 but not 2025-26".
export function donorsByYearFilter(donors, { includeFYs = [], excludeFYs = [] } = {}) {
  const byDonor = {}; // key -> { account, fys: Set, amounts: { fy: amount } }
  for (const d of donors) {
    const key = uniqueDonorKey(d);
    if (!key) continue;
    const fy = pick(d, "Fiscal_year", "Unspecified");
    if (!byDonor[key]) byDonor[key] = { account: pick(d, "Account_Name"), fys: new Set(), amounts: {} };
    byDonor[key].fys.add(fy);
    byDonor[key].amounts[fy] = (byDonor[key].amounts[fy] || 0) + pickNumber(d, "Amount");
  }

  const rows = [];
  for (const info of Object.values(byDonor)) {
    const hasAllIncludes = includeFYs.every((fy) => info.fys.has(fy));
    const hasNoneExcludes = excludeFYs.every((fy) => !info.fys.has(fy));
    if (!hasAllIncludes || !hasNoneExcludes) continue;

    const totalAmount = includeFYs.reduce((s, fy) => s + (info.amounts[fy] || 0), 0);
    const row = { account: info.account, totalAmount };
    includeFYs.forEach((fy) => {
      row[`amount_${fy}`] = info.amounts[fy] || 0;
    });
    rows.push(row);
  }

  return rows.sort((a, b) => b.totalAmount - a.totalAmount);
}


// ── Stage history ───────────────────────────────────────────────────────
// Bigin rows → a clean, oldest-first timeline: [{ stage, at }] where `at` is
// the moment the deal moved INTO that stage (ISO string). Handles the Stage
// History related list ({ Stage / Moved_To, Modified_Time … }) and the
// timeline events ({ audited_time, field_history: [{ api_name: "Stage", _value: { new } }] }).
// Rows without a stage or a time are dropped; the same stage twice in a row
// is kept once (the first time it was entered).
const textOf = (v) => {
  if (v == null) return "";
  if (typeof v === "object") return String(v.name ?? v.value ?? v.display_value ?? "").trim();
  return String(v).trim();
};

export function normalizeStageHistory(rows, source = "related") {
  const raw = [];
  for (const r of rows || []) {
    if (source === "timeline") {
      const change = (r.field_history || []).find((f) => String(f.api_name || f.field_label || "").toLowerCase() === "stage");
      const stage = textOf(change?._value?.new ?? change?.value?.new);
      if (stage) raw.push({ stage, at: r.audited_time || r.time || null });
    } else {
      const stage = textOf(r.Stage ?? r.Moved_To ?? r.Stage_Name);
      const at = r.Modified_Time ?? r.Last_Modified_Time ?? r.Time ?? r.Created_Time ?? null;
      if (stage) raw.push({ stage, at });
    }
  }
  const timed = raw.filter((e) => e.at && !Number.isNaN(Date.parse(e.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out = [];
  for (const e of timed) if (!out.length || out[out.length - 1].stage !== e.stage) out.push({ stage: e.stage, at: new Date(e.at).toISOString() });
  return out;
}