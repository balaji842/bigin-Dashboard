import { useEffect, useMemo, useRef, useState } from "react";
import { moneyCr, moneyForDonorType } from "../lib/format.js";
import { downloadCsv } from "../lib/csvExport.js";
import ExportButton from "./ExportButton.jsx";
import ClearFiltersBar from "./ClearFiltersBar.jsx";
import { IconClipboard, IconCheckCircle, IconXCircle } from "./icons.jsx";
import KamComparisonTables from "./KamComparisonTables.jsx";
import KamTargetChart from "./KamTargetChart.jsx";
import DonorCallsModal from "./DonorCallsModal.jsx";
import { RemarksCell, CallsCell, PhonesCell, ExtrasNote, remarksForExport, phonesForExport } from "./DonorExtras.jsx";
import { useDonorExtras, useDonorPhones } from "../lib/useDonorExtras.js";

// Multi-select Type pills, styled and positioned the same way as the
// Overview/Conversion/Pipeline pages' Type filter — shared here by both
// the KAM comparison tables and the KAM-wise Target chart below.
function TypeFilterCard({ types, selected, onToggle }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4">
      <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1.5">Type</p>
      <div className="flex flex-wrap gap-2">
        {types.map((t) => {
          const active = selected == null || selected.includes(t);
          return (
            <button
              key={t}
              type="button"
              onClick={() => onToggle(t)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-colors ${
                active
                  ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white border-transparent shadow-sm"
                  : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
              }`}
            >
              {t}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SearchIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={props.className}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" strokeLinecap="round" />
    </svg>
  );
}

function FunnelIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={props.className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 5h16l-6 7v6l-4 2v-8L4 5z" />
    </svg>
  );
}

// Distinct up/down-chevron icon for sort-only headers, so it reads
// differently from the funnel (filter) icon used elsewhere.
function SortIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={props.className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 9l4-4 4 4M8 15l4 4 4-4" />
    </svg>
  );
}

function ArrowUpIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={props.className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

function ArrowDownIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={props.className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12l7 7 7-7" />
    </svg>
  );
}

// Filter-only column header control (checkbox list, no sort) — used for
// every categorical column: Type of Engagement, Engagement Status,
// Platform, SPOC, KAM, Donor Type, Category. `selected: null` means
// "everything" (no filtering on that field).
// Simple on/off toggle for the Pipeline Month header — unlike
// ColumnFilterMenu's checkbox list, this is a single click: on shows
// only donors that actually have a pipeline entry, off (click again)
// brings every row back.
function PipelineOnlyToggle({ active, onClick }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span>Pipeline Month</span>
      <button
        type="button"
        onClick={onClick}
        className={`p-0.5 rounded ${active ? "text-indigo-600" : "text-slate-400 hover:text-slate-600"}`}
        aria-label="Show only donors with a pipeline entry"
        title={active ? "Showing pipeline donors only — click to show everyone" : "Click to show only donors with a pipeline entry"}
      >
        <FunnelIcon className="w-3.5 h-3.5" />
      </button>
    </span>
  );
}

// `onSelectAll` ticks everything again (no filter); `onClearAll` unticks
// everything so you can then tick just the few you want.
// Same single-click header toggle for the Mobile Number column: on shows
// only donors that have a mobile number in Bigin (donors with a blank one
// are hidden), off (click again) brings every donor back.
function HasValueToggle({ label, active, onClick, onTitle, offTitle }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span>{label}</span>
      <button
        type="button"
        onClick={onClick}
        className={`p-0.5 rounded ${active ? "text-indigo-600" : "text-slate-400 hover:text-slate-600"}`}
        aria-label={offTitle}
        title={active ? onTitle : offTitle}
      >
        <FunnelIcon className="w-3.5 h-3.5" />
      </button>
    </span>
  );
}

function ColumnFilterMenu({ label, options, selected, onToggle, onSelectAll, onClearAll }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const allSelected = selected == null;
  const noneSelected = selected != null && selected.length === 0;

  return (
    <span className="relative inline-flex items-center gap-1" ref={ref}>
      <span>{label}</span>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`p-0.5 rounded ${!allSelected ? "text-indigo-600" : "text-slate-400 hover:text-slate-600"}`}
        aria-label={`Filter ${label}`}
      >
        <FunnelIcon className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          className="absolute z-30 top-full mt-1 left-1/2 -translate-x-1/2 w-60 bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden text-left normal-case"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 bg-slate-50 border-b border-slate-100">
            <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Filter</p>
            <div className="flex items-center gap-3">
              {!allSelected && (
                <button type="button" onClick={onSelectAll} className="text-[11px] font-semibold text-indigo-600 hover:underline">
                  Select all
                </button>
              )}
              {onClearAll && !noneSelected && (
                <button type="button" onClick={onClearAll} className="text-[11px] font-semibold text-indigo-600 hover:underline">
                  Clear all
                </button>
              )}
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto py-1">
            {options.map((opt) => {
              const checked = allSelected || selected.includes(opt);
              return (
                <label key={opt} className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs text-navy-900 hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggle(opt)}
                    className="w-3.5 h-3.5 rounded border-slate-300 accent-indigo-600 cursor-pointer"
                  />
                  <span className="truncate">{opt}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </span>
  );
}

// Sort-only column header control (Ascending/Descending, no filter) —
// used only for the two Amount (₹) columns. No popup: clicking the icon
// cycles straight through none → ascending → descending → none.
function ColumnSortMenu({ label, sortDir, onSort }) {
  const nextDir = sortDir === null ? "asc" : sortDir === "asc" ? "desc" : null;

  return (
    <span className="inline-flex items-center gap-1">
      <span>{label}</span>
      <button
        type="button"
        onClick={() => onSort(nextDir)}
        className={`p-0.5 rounded ${sortDir != null ? "text-indigo-600" : "text-slate-400 hover:text-slate-600"}`}
        aria-label={`Sort ${label} ${sortDir === "asc" ? "descending" : sortDir === "desc" ? "off" : "ascending"}`}
        title={sortDir === "asc" ? "Ascending — click for descending" : sortDir === "desc" ? "Descending — click to clear" : "Click to sort ascending"}
      >
        {sortDir === "asc" ? (
          <ArrowUpIcon className="w-3.5 h-3.5" />
        ) : sortDir === "desc" ? (
          <ArrowDownIcon className="w-3.5 h-3.5" />
        ) : (
          <SortIcon className="w-3.5 h-3.5" />
        )}
      </button>
    </span>
  );
}

// Shared clickable shell for the 3 summary cards — just the border/ring
// active-state styling. Each card supplies its own internal layout as
// children, since Total/Engaged/Not Engaged each show different content.
function SummaryCardShell({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left rounded-2xl border shadow-sm p-5 transition-colors ${
        active ? "border-indigo-300 bg-indigo-50/60 ring-1 ring-indigo-200" : "border-slate-100 bg-white hover:border-slate-200"
      }`}
    >
      {children}
    </button>
  );
}

function SummaryIconBadge({ iconBg, icon: Icon }) {
  return (
    <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${iconBg}`}>
      <Icon className="w-4 h-4" />
    </span>
  );
}

// Amount column always shows the combined total for that FY+Type (same
// as before the per-deal-split experiment) — a donor with several deals
// in one FY still shows one summed value here.
function AmountBreakdown({ amount, donorType }) {
  return amount != null ? moneyForDonorType(amount, donorType) : <span className="text-slate-300">—</span>;
}

// Single source of truth for the Conversion Month text: every distinct
// month that donor gave in for that FY+Type, comma-separated, with
// duplicates collapsed — e.g. two March deals plus one April deal give
// "March, April", not "March, March, April". Order follows the
// underlying deals array (most recent first). Used by BOTH the on-screen
// cell and the CSV export, so what you see in the table is exactly what
// lands in Excel (previously the export only wrote the single
// "last deal" month, so multi-month donors lost all but one).
function monthsText(month, deals) {
  if (deals && deals.length > 1) {
    return [...new Set(deals.map((d) => d.month).filter(Boolean))].join(", ");
  }
  return month || "";
}

// Splits one FY+Type's total amount by month, in the same order the
// month text is shown (most recent first). Several deals in the same
// month are added together. A deal with no closing date goes in a
// "No closing date" line so the lines still add up to the Amount cell.
function monthSplit(month, deals, amount) {
  const list = deals && deals.length > 0 ? deals : month ? [{ month, amount }] : [];
  const order = [];
  const totals = {};
  for (const d of list) {
    const m = d.month || "No closing date";
    if (!(m in totals)) {
      totals[m] = 0;
      order.push(m);
    }
    totals[m] += d.amount || 0;
  }
  return order.map((m) => ({ month: m, amount: totals[m] }));
}

// Conversion Month cell. Hovering it opens a small popup with the
// amount for each month (they add up to the Amount cell next to it).
// The popup is `fixed` and positioned from the cell's screen position,
// so the table's horizontal-scroll container can't clip it; it opens
// below the cell, or above when there isn't room underneath.
// Export format for a Conversion Month cell: every month with its amount,
// e.g. "March - 90000, April - 80000, May - 70000" (plain rupee numbers,
// same months and order as the cell and its hover split).
function monthsWithAmounts(month, deals, amount) {
  return monthSplit(month, deals, amount)
    .map((x) => `${x.month} - ${Number((x.amount || 0).toFixed(2))}`)
    .join(", ");
}

function MonthBreakdown({ month, deals, amount, donorType }) {
  const [tip, setTip] = useState(null);
  const text = monthsText(month, deals);
  if (!text) return <span className="text-slate-300">—</span>;

  const split = monthSplit(month, deals, amount);
  const total = split.reduce((s, x) => s + x.amount, 0);

  const show = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const estHeight = 64 + split.length * 24;
    const fitsBelow = rect.bottom + estHeight + 12 < window.innerHeight;
    setTip({
      left: Math.min(Math.max(rect.left + rect.width / 2, 130), window.innerWidth - 130),
      top: fitsBelow ? rect.bottom + 6 : undefined,
      bottom: fitsBelow ? undefined : window.innerHeight - rect.top + 6,
    });
  };

  // Always ONE line: the months are cut off with "…" when they don't fit
  // the column (e.g. "March, February, Ja…"); hover for the full split.
  return (
    <span className="block w-[140px] mx-auto" onMouseEnter={show} onMouseLeave={() => setTip(null)}>
      <span className="block truncate cursor-help underline decoration-dotted decoration-slate-300 underline-offset-4">
        {text}
      </span>
      {tip && (
        <span
          className="fixed z-50 w-60 bg-white rounded-xl border border-slate-200 shadow-lg p-3 text-left normal-case pointer-events-none block no-underline"
          style={{ left: tip.left, top: tip.top, bottom: tip.bottom, transform: "translateX(-50%)" }}
        >
          <span className="block text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1.5">
            Amount by month
          </span>
          {split.map((s) => (
            <span key={s.month} className="flex items-center justify-between gap-3 text-xs py-0.5">
              <span className="text-slate-600">{s.month}</span>
              <span className="font-semibold text-navy-900 whitespace-nowrap">{moneyForDonorType(s.amount, donorType)}</span>
            </span>
          ))}
          <span className="flex items-center justify-between gap-3 text-xs font-bold text-navy-900 border-t border-slate-100 mt-1.5 pt-1.5">
            <span>Total</span>
            <span className="whitespace-nowrap">{moneyForDonorType(total, donorType)}</span>
          </span>
        </span>
      )}
    </span>
  );
}

// The Engagement Status shown for a donor. Being in the pipeline adds to the
// plain engaged / not engaged result:
//   engaged + in pipeline      -> "Engaged+Pipeline"
//   not engaged + in pipeline  -> "Pipeline"
//   engaged, no pipeline       -> "Engaged"
//   not engaged, no pipeline   -> "Not Engaged"
const STATUS_ENGAGED = ["Engaged", "Engaged+Pipeline"];
const STATUS_NOT_ENGAGED = ["Not Engaged", "Pipeline"];
const statusLabel = (engaged, inPipeline) =>
  engaged ? (inPipeline ? "Engaged+Pipeline" : "Engaged") : inPipeline ? "Pipeline" : "Not Engaged";
const sameList = (a, b) => a != null && a.length === b.length && b.every((v) => a.includes(v));

function EngagementPill({ status }) {
  if (status === "Engaged+Pipeline")
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-50 text-teal-700 whitespace-nowrap">
        <IconCheckCircle className="w-3.5 h-3.5" /> Engaged+<span className="text-amber-500">Pipeline</span>
      </span>
    );
  if (status === "Pipeline")
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 whitespace-nowrap">
        <IconClipboard className="w-3.5 h-3.5" /> Pipeline
      </span>
    );
  return status === "Engaged" ? (
    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 whitespace-nowrap">
      <IconCheckCircle className="w-3.5 h-3.5" /> Engaged
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-50 text-red-600 whitespace-nowrap">
      <IconXCircle className="w-3.5 h-3.5" /> Not Engaged
    </span>
  );
}

// A / B / C donor category — calculated from the donor's FY 2025-2026
// total (A above ₹1 Cr, B ₹50 L to ₹1 Cr, C below ₹50 L); no category when
// the donor gave nothing in that year.
const CATEGORY_STYLES = {
  A: "bg-emerald-50 text-emerald-700",
  B: "bg-sky-50 text-sky-700",
  C: "bg-slate-100 text-slate-600",
};
function CategoryBadge({ value }) {
  if (!value) return <span className="text-slate-300">—</span>;
  return (
    <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold ${CATEGORY_STYLES[value] || "bg-slate-100 text-slate-600"}`}>
      {value}
    </span>
  );
}

// Frozen columns: S.No and Donor Name stay in place while every other
// column scrolls sideways underneath them.
const SNO_W = 56;
const DONOR_W = 240;

const DONOR_TYPE_COLORS = {
  Corporate: "bg-emerald-50 text-emerald-700",
  Individual: "bg-blue-50 text-blue-700",
  Business: "bg-indigo-50 text-indigo-700",
  NGO: "bg-amber-50 text-amber-700",
};

function DonorTypeBadge({ value }) {
  const cls = DONOR_TYPE_COLORS[value] || "bg-slate-100 text-slate-600";
  return <span className={`text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${cls}`}>{value}</span>;
}

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

// Month filters list months in calendar order (January -> December), not
// alphabetically.
const CALENDAR_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Categorical columns: checkbox filter only, no sort.
const FILTERABLE_KEYS = ["fy1Type", "fy1Month", "fy2Type", "fy2Month", "engaged", "platform", "spoc", "kam", "donorType", "category"];
// Numeric columns: sort only, no filter.
const SORTABLE_KEYS = ["fy1Amount", "fy2Amount"];

// Type of Engagement filter: every option is a donor's COMBINATION of Types in that
// year (Cash, Kind, School Engagement, Cash / Kind, ...), and the filter is multi-select.
const TYPE_ORDER = ["Cash", "Kind", "School Engagement"];
const ALL_COMBOS = [
  "Cash",
  "Kind",
  "School Engagement",
  "Cash / Kind",
  "Cash / School Engagement",
  "Kind / School Engagement",
  "Cash / Kind / School Engagement",
];
const typeRank = (t) => {
  const i = TYPE_ORDER.indexOf(t);
  return i < 0 ? 99 : i;
};
const comboOf = (types) =>
  [...types].sort((a, b) => typeRank(a) - typeRank(b) || String(a).localeCompare(String(b))).join(" / ");
const comboRank = (c) => {
  const i = ALL_COMBOS.indexOf(c);
  return i < 0 ? 100 : i;
};
// account -> Set of the Types that donor gave in one year (typeKey: "fy1Type" | "fy2Type")
const donorTypeSets = (rows, typeKey) => {
  const byAccount = new Map();
  for (const r of rows) {
    if (!r[typeKey]) continue;
    if (!byAccount.has(r.account)) byAccount.set(r.account, new Set());
    byAccount.get(r.account).add(r[typeKey]);
  }
  return byAccount;
};

// How to read each column's comparable value off a row.
const COLUMN_DEFS = {
  fy1Type: (r) => r.fy1Type || "",
  fy1Month: (r) => r.fy1Month || "",
  fy2Type: (r) => r.fy2Type || "",
  fy2Month: (r) => r.fy2Month || "",
  engaged: (r, totals) => statusLabel(r.engaged, !!totals?.get(r.account)?.hasPipeline),
  platform: (r) => r.platform || "",
  spoc: (r) => r.spoc || "",
  kam: (r) => r.kam || "",
  donorType: (r) => r.donorType || "",
  category: (r) => r.category || "",
  fy1Amount: (r) => r.fy1Amount,
  fy2Amount: (r) => r.fy2Amount,
};

export default function EngagementStatusModule() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const fy1 = "2025-2026";
  const fy2 = "2026-2027";

  // Shared Cash / Kind / School Engagement filter — drives BOTH the KAM
  // comparison tables and the KAM-wise Target chart below, so
  // deselecting a Type here removes it from both at once instead of
  // each having its own separate filter. null = every Type combined
  // (the default, all three pills lit). Same toggle rule as the Type
  // filter on Overview / Conversion / Pipeline: with everything on,
  // clicking a pill turns just THAT one off and the others stay on;
  // clicking an off pill turns it back on; the last remaining pill
  // can't be turned off, and turning everything back on returns to
  // null. (Editing a KAM target needs exactly one Type on, so turn
  // the other two off first.)
  const TYPES = ["Cash", "Kind", "School Engagement"];
  const [selectedTypes, setSelectedTypes] = useState(null);
  const toggleType = (value) => {
    setSelectedTypes((prev) => {
      const base = prev == null ? TYPES : prev;
      const next = base.includes(value) ? base.filter((v) => v !== value) : [...base, value];
      if (next.length === 0) return prev; // never allow zero selected
      if (next.length === TYPES.length) return null; // back to "everything"
      return next;
    });
  };

  const [search, setSearch] = useState("");

  // One filter state per filterable (categorical) column — null means
  // "everything".
  const [filters, setFilters] = useState(
    Object.fromEntries(FILTERABLE_KEYS.map((k) => [k, null]))
  );

  // Pipeline Month header's on/off toggle — true shows only donors with
  // an actual pipeline entry; false (the default) shows everyone.
  const [pipelineOnly, setPipelineOnly] = useState(false);

  // Mobile Number header's on/off toggle — true shows only donors that have
  // a mobile number in Bigin; false (the default) shows everyone.
  const [phoneOnly, setPhoneOnly] = useState(false);

  // Only one column sorts at a time, and only the two Amount columns
  // are sortable.
  const [sortColumn, setSortColumn] = useState(null);
  const [sortDir, setSortDir] = useState(null);

  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Remarks (Bigin Notes) and Calls (Bigin Activities -> Calls) per donor,
  // shown as the last two columns of the table (matched by the donor's
  // Bigin company id), and the donor whose Calls popup is open.
  const { remarksById, remarksNote, callsById, callsNote } = useDonorExtras();
  // Donors' phone numbers from Bigin, for the Mobile Number column.
  const { phonesById, phonesNote } = useDonorPhones();
  const [callsDonor, setCallsDonor] = useState(null); // { account, calls } | null

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch(`/api/crm-analysis/engagement-status?fy1=${fy1}&fy2=${fy2}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  // One set of numbers per DONOR, worked out from ALL of that donor's rows
  // (every Type, every month) — so no column filter can change them:
  //   - Difference / Percentage / Amount Difference compare the donor's
  //     TOTAL FY 2026-27 against their TOTAL FY 2025-26 (Cash + Kind +
  //     School Engagement together). A donor with no FY 2026-27 giving at
  //     all has nothing to compare, so they show "—".
  //   - Pipeline Amount is the donor's pipeline across all Types, and
  //     Pipeline Month lists every expected month.
  // The table shows each of these once per donor (a merged cell).
  const donorTotals = useMemo(() => {
    const totals = new Map();
    if (!data) return totals;
    for (const r of data.rows) {
      let t = totals.get(r.account);
      if (!t) {
        t = { fy1: 0, fy2: 0, hasFy2: false, pipelineAmount: 0, hasPipeline: false, pipelineMonths: [] };
        totals.set(r.account, t);
      }
      if (r.fy1Amount != null) t.fy1 += r.fy1Amount;
      if (r.fy2Amount != null) {
        t.fy2 += r.fy2Amount;
        t.hasFy2 = true;
      }
      if (r.pipelineAmount != null) {
        t.pipelineAmount += r.pipelineAmount;
        t.hasPipeline = true;
      }
      if (r.pipelineMonth) {
        for (const mo of r.pipelineMonth.split(",").map((x) => x.trim()).filter(Boolean)) {
          if (!t.pipelineMonths.includes(mo)) t.pipelineMonths.push(mo);
        }
      }
    }
    for (const t of totals.values()) {
      if (t.hasFy2) {
        t.diffAmount = t.fy2 - t.fy1;
        t.diffPct = t.fy1 > 0 ? (t.diffAmount / t.fy1) * 100 : t.fy2 > 0 ? 100 : 0;
      } else {
        t.diffAmount = null;
        t.diffPct = null;
      }
    }
    return totals;
  }, [data]);

  // Every Type of Engagement that exists in each year's data (not just the ones the
  // list offers right now). The two Type filters match exact combinations, so
  // "everything" (filter off) means ALL of the year's Types ticked — ticking only the
  // Types the list happens to show, while another filter has narrowed it, is a real
  // combination, not "off".
  const typesInData = useMemo(() => {
    const out = { fy1Type: new Set(), fy2Type: new Set() };
    // now the COMBINATIONS that exist (Cash / Kind, ...), not the single Types
    for (const key of ["fy1Type", "fy2Type"]) {
      for (const types of donorTypeSets(data?.rows || [], key).values()) out[key].add(comboOf(types));
    }
    return out;
  }, [data]);

  const toggleFilter = (key) => (value) => {
    setFilters((prev) => {
      const allOptions = optionsFor[key];
      const current = prev[key];
      const base = current == null ? allOptions : current;
      const next = base.includes(value) ? base.filter((v) => v !== value) : [...base, value];
      // how many ticked boxes mean "filter off"
      const offCount = typesInData[key] ? typesInData[key].size : allOptions.length;
      let resolved;
      if (next.length === 0) resolved = current; // never allow zero selected
      else if (next.length === offCount) resolved = null; // back to "everything"
      else resolved = next;
      return { ...prev, [key]: resolved };
    });
  };

  const clearFilter = (key) => () => setFilters((prev) => ({ ...prev, [key]: null }));

  const setSortFor = (column) => (dir) => {
    if (dir == null) {
      setSortColumn(null);
      setSortDir(null);
    } else {
      setSortColumn(column);
      setSortDir(dir);
    }
  };

  // FY1 / FY2 Type of Engagement filters each look at ONLY their own side, and
  // they match a donor's EXACT combination of Types in that year:
  //   - nothing filtered (every Type ticked) -> every donor, whatever they gave;
  //   - Cash only                -> donors who gave Cash and nothing else that year;
  //   - Kind only / School Engagement only -> the same, for that Type;
  //   - Cash + Kind              -> donors who gave BOTH Cash and Kind (and no School
  //     Engagement) — not Cash-only donors, not Kind-only donors, not Cash + School
  //     Engagement, not Kind + School Engagement;
  //   and so on for any other pair or for all three.
  // A donor who gave nothing that year has no combination, so a filter drops them.
  // When both years are filtered a donor must match both. A qualifying donor keeps
  // every row (the other year's columns show whatever they really gave); there's
  // nothing to hide on the filtered side, because all of the donor's Types that
  // year are already the ticked ones.
  //
  // The two Conversion Month filters go one step further: they work on
  // the individual deals. Un-ticking a month removes that month's deals
  // from the row entirely — the month disappears from the cell and its
  // hover split, its amount comes out of the Amount, and Difference /
  // Percentage / Amount Difference are recalculated from what's left.
  // A donor with nothing left in a month-filtered year drops out, the
  // same way the Type filters treat donors.
  //
  // computeRows builds the table's rows for ANY set of column filters (its
  // parameter shadows `filters`). The table uses it with the real filters; each
  // column's filter list uses it with that column's own filter removed, so a list
  // shows exactly the values that column could still pick given everything else.
  const computeRows = (filters, withSort = true) => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const fy1Filter = filters.fy1Type;
    const fy2Filter = filters.fy2Type;

    // Blank one year's half of a row. The Difference / % / Amount
    // Difference cells compare the two years, so they can't be shown
    // once one side is gone.
    const blankFy1 = (r) => ({
      ...r,
      fy1Amount: null,
      fy1Type: null,
      fy1Month: null,
      fy1Deals: [],
      diffAmount: null,
      absDiffAmount: null,
      diffPct: null,
    });
    const blankFy2 = (r) => ({
      ...r,
      fy2Amount: null,
      fy2Type: null,
      fy2Month: null,
      fy2Deals: [],
      diffAmount: null,
      absDiffAmount: null,
      diffPct: null,
    });

    // Rows that carry no FY 2025-26 / FY 2026-27 gift (just a pipeline
    // entry for a Type) are not shown as rows of their own any more — that
    // pipeline now lives in the donor's single Pipeline Amount / Month cells.
    const dataRows = data.rows.filter((r) => r.fy1Type || r.fy2Type);

    // ---- Conversion Month filters (deal level) ----
    // Keep only the deals in still-ticked months on one side of a row; the
    // side's amount, months and hover split all follow.
    const keepMonths = (r, side, selected) => {
      const deals = (side === 1 ? r.fy1Deals : r.fy2Deals) || [];
      const kept = deals.filter((d) => d.month && selected.includes(d.month));
      if (kept.length === deals.length) return r; // nothing removed
      if (kept.length === 0) return side === 1 ? blankFy1(r) : blankFy2(r);
      const amount = kept.reduce((sum, d) => sum + (d.amount || 0), 0);
      return side === 1
        ? { ...r, fy1Amount: amount, fy1Deals: kept, fy1Month: kept[0].month }
        : { ...r, fy2Amount: amount, fy2Deals: kept, fy2Month: kept[0].month };
    };

    const fy1MonthFilter = filters.fy1Month;
    const fy2MonthFilter = filters.fy2Month;
    let monthRows = dataRows;
    if (fy1MonthFilter != null || fy2MonthFilter != null) {
      const transformed = [];
      for (const r of dataRows) {
        let row = r;
        let changed = false;
        if (fy1MonthFilter != null) {
          const next = keepMonths(row, 1, fy1MonthFilter);
          if (next !== row) { row = next; changed = true; }
        }
        if (fy2MonthFilter != null) {
          const next = keepMonths(row, 2, fy2MonthFilter);
          if (next !== row) { row = next; changed = true; }
        }
        // had gifts, none left in the ticked months -> the row is gone
        // (Difference / % / Amount Difference are per donor and don't change)
        if (changed && !row.fy1Type && !row.fy2Type) continue;
        transformed.push(row);
      }
      const fy1Left = new Set();
      const fy2Left = new Set();
      for (const r of transformed) {
        if (r.fy1Type) fy1Left.add(r.account);
        if (r.fy2Type) fy2Left.add(r.account);
      }
      monthRows = transformed.filter(
        (r) =>
          (fy1MonthFilter == null || fy1Left.has(r.account)) &&
          (fy2MonthFilter == null || fy2Left.has(r.account))
      );
    }

    let baseRows = monthRows;

    if (fy1Filter != null || fy2Filter != null) {
      // Each donor's Types in each year, worked out from all of that donor's rows.
      const fy1Types = new Map();
      const fy2Types = new Map();
      const add = (map, account, type) => {
        if (!map.has(account)) map.set(account, new Set());
        map.get(account).add(type);
      };
      for (const r of monthRows) {
        if (r.fy1Type) add(fy1Types, r.account, r.fy1Type);
        if (r.fy2Type) add(fy2Types, r.account, r.fy2Type);
      }
      // exactly the ticked Types — no more, no fewer
      // the donor's whole combination in that year must be one of the ticked options
      const exactly = (types, ticked) => !!types && ticked.includes(comboOf(types));

      baseRows = monthRows.filter(
        (r) =>
          (fy1Filter == null || exactly(fy1Types.get(r.account), fy1Filter)) &&
          (fy2Filter == null || exactly(fy2Types.get(r.account), fy2Filter))
      );
    }

    let rows = baseRows.filter((r) => {
      if (q && !r.account.toLowerCase().includes(q)) return false;
      if (pipelineOnly && !donorTotals.get(r.account)?.hasPipeline) return false;
      if (phoneOnly && !(phonesById[r.accountId]?.length > 0)) return false;
      for (const key of FILTERABLE_KEYS) {
        if (key === "fy1Type" || key === "fy2Type" || key === "fy1Month" || key === "fy2Month") continue; // handled above
        const selected = filters[key];
        if (selected == null) continue;
        const value = COLUMN_DEFS[key](r, donorTotals);
        if (!value || !selected.includes(value)) return false;
      }
      return true;
    });

    if (withSort && sortColumn && sortDir) {
      const getValue = COLUMN_DEFS[sortColumn];
      rows = [...rows].sort((a, b) => {
        const av = getValue(a, donorTotals);
        const bv = getValue(b, donorTotals);
        const aEmpty = av == null || av === "";
        const bEmpty = bv == null || bv === "";
        // Blank/null values always sink to the bottom regardless of direction.
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1;
        if (bEmpty) return -1;
        if (typeof av === "number" && typeof bv === "number") {
          return sortDir === "asc" ? av - bv : bv - av;
        }
        return sortDir === "asc" ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
      });
    }

    return rows;
  };
  const filteredRows = useMemo(
    () => computeRows(filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, donorTotals, phonesById, search, filters, pipelineOnly, phoneOnly, sortColumn, sortDir]
  );

  // The values each filterable column offers: only those in the rows the table
  // could show with every OTHER filter, the search box and the switches applied.
  // A column's own selection is left out of its own list, so more values can always
  // be ticked back in.
  const optionsFor = useMemo(() => {
    const out = {};
    for (const key of FILTERABLE_KEYS) out[key] = [];
    if (!data) return out;
    for (const key of FILTERABLE_KEYS) {
      const pool = computeRows({ ...filters, [key]: null }, false);
      const set = new Set();
      if (key === "fy1Month" || key === "fy2Month") {
        // Every month any of the donors' deals fell in (not just each
        // row's single "last deal" month), January -> December.
        const dealsKey = key === "fy1Month" ? "fy1Deals" : "fy2Deals";
        pool.forEach((r) => (r[dealsKey] || []).forEach((d) => d.month && set.add(d.month)));
        out[key] = [...set].sort((a, b) => CALENDAR_MONTHS.indexOf(a) - CALENDAR_MONTHS.indexOf(b));
        continue;
      }
      if (key === "fy1Type" || key === "fy2Type") {
        // one option per combination of Types a donor gave that year
        for (const types of donorTypeSets(pool, key).values()) set.add(comboOf(types));
        out[key] = [...set].sort((a, b) => comboRank(a) - comboRank(b) || a.localeCompare(b));
        continue;
      }
      pool.forEach((r) => {
        const v = COLUMN_DEFS[key](r, donorTotals);
        if (v) set.add(v);
      });
      out[key] = [...set].sort();
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, donorTotals, phonesById, search, filters, pipelineOnly, phoneOnly]);

  // Unique-donor counts AND amount totals for the summary cards — now
  // computed from the FILTERED rows (search + every column filter), so
  // the cards reflect whatever the table currently shows. Note: clicking
  // the Engaged/Not Engaged card itself sets filters.engaged, so once
  // one of those is active the other card will correctly read 0 — that's
  // expected, not a bug. "Not engaged" donors have no FY2 activity by
  // definition, so there's no notEngagedFy2Amount to show. `totalAmount`
  // is FY1-only (the Total card is scoped to FY 2025-2026, not combined).
  const donorSummary = useMemo(() => {
    const seen = new Map(); // account -> engaged
    let totalAmount = 0;
    let engagedFy1Amount = 0;
    let engagedFy2Amount = 0;
    let notEngagedFy1Amount = 0;
    for (const r of filteredRows) {
      if (!seen.has(r.account)) seen.set(r.account, r.engaged);
      totalAmount += r.fy1Amount || 0;
      if (r.engaged) {
        engagedFy1Amount += r.fy1Amount || 0;
        engagedFy2Amount += r.fy2Amount || 0;
      } else {
        notEngagedFy1Amount += r.fy1Amount || 0;
      }
    }
    let engaged = 0;
    for (const isEngaged of seen.values()) if (isEngaged) engaged++;
    return {
      total: seen.size,
      engaged,
      notEngaged: seen.size - engaged,
      totalAmount,
      engagedFy1Amount,
      engagedFy2Amount,
      notEngagedFy1Amount,
    };
  }, [filteredRows]);

  // Reset to page 1 whenever the filtered/sorted set or page size changes.
  useEffect(() => setPage(1), [search, filters, pipelineOnly, phoneOnly, sortColumn, sortDir, rowsPerPage]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / rowsPerPage));
  const pageRows = filteredRows.slice((page - 1) * rowsPerPage, page * rowsPerPage);

  // Donor-group index computed over the FULL filtered list (not just the
  // current page), so S.No keeps counting up across pages instead of
  // resetting to 1 every page. Falls back to per-row numbering wherever
  // a donor's rows aren't adjacent (e.g. after a Type-of-Engagement
  // column filter scrambles order) — same safe-degrade rule as merging.
  const filteredGroupIndices = useMemo(() => {
    const indices = [];
    let gi = -1;
    let prevAccount = null;
    for (const r of filteredRows) {
      if (r.account !== prevAccount) {
        gi++;
        prevAccount = r.account;
      }
      indices.push(gi);
    }
    return indices;
  }, [filteredRows]);
  const pageGroupIndices = filteredGroupIndices.slice((page - 1) * rowsPerPage, page * rowsPerPage);

  // "Showing X to Y of Z entries" should count donors (S.No groups), not
  // raw sub-rows — a donor with 2 Type-of-Engagement rows is 1 entry,
  // not 2. Total comes from the last group index in the whole filtered
  // list; the on-page range comes from the first/last group index shown.
  const totalEntries = filteredGroupIndices.length > 0 ? filteredGroupIndices[filteredGroupIndices.length - 1] + 1 : 0;
  const firstEntryOnPage = pageGroupIndices.length > 0 ? pageGroupIndices[0] + 1 : 0;
  const lastEntryOnPage = pageGroupIndices.length > 0 ? pageGroupIndices[pageGroupIndices.length - 1] + 1 : 0;

  const pageNumbers = useMemo(() => {
    const nums = [];
    const windowSize = 5;
    let start = Math.max(1, page - Math.floor(windowSize / 2));
    let end = Math.min(pageCount, start + windowSize - 1);
    start = Math.max(1, end - windowSize + 1);
    for (let i = start; i <= end; i++) nums.push(i);
    return nums;
  }, [page, pageCount]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-slate-400 text-sm">
        Loading engagement status…
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 text-red-600 text-sm rounded-xl p-4 border border-red-100">
        Couldn't load engagement status: {error}
      </div>
    );
  }

  const hasActiveFilters =
    search.trim() !== "" ||
    Object.values(filters).some((v) => v != null) ||
    pipelineOnly ||
    phoneOnly ||
    sortColumn != null ||
    selectedTypes != null;

  const clearAllFilters = () => {
    setSearch("");
    setFilters(Object.fromEntries(FILTERABLE_KEYS.map((k) => [k, null])));
    setPipelineOnly(false);
    setPhoneOnly(false);
    setSortColumn(null);
    setSortDir(null);
    setSelectedTypes(null);
  };

  const filterSummary = [
    selectedTypes != null ? `Type: ${selectedTypes.join(", ")}` : null,
    search.trim() ? `Search: "${search.trim()}"` : null,
    ...FILTERABLE_KEYS.filter((k) => filters[k] != null).map((k) => `${k}: ${filters[k].join(", ") || "none"}`),
    pipelineOnly ? "Pipeline Month only" : null,
    phoneOnly ? "Mobile number available only" : null,
    sortColumn ? `Sorted by ${sortColumn}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Small helpers so each header cell wiring below stays one line.
  const filterMenuProps = (key, label) => ({
    label,
    options: optionsFor[key],
    selected: filters[key],
    onToggle: toggleFilter(key),
    onSelectAll: clearFilter(key),
    onClearAll: () => setFilters((prev) => ({ ...prev, [key]: [] })),
  });
  const sortMenuProps = (key, label) => ({
    label,
    sortDir: sortColumn === key ? sortDir : null,
    onSort: setSortFor(key),
  });

  // Merge Donor Name and Engagement Status into one visual row per donor
  // when that donor has multiple Type of Engagement sub-rows (e.g. Kind
  // + School Engagement). This only merges rows that are actually
  // adjacent on the current page — if a Type-of-Engagement sort has
  // scattered a donor's rows apart, each row just renders on its own
  // (safe fallback; never merges unrelated donors together).
  const rowSpanFor = (i) => {
    if (i > 0 && pageRows[i - 1].account === pageRows[i].account) return 0; // covered by a prior rowSpan
    let span = 1;
    while (i + span < pageRows.length && pageRows[i + span].account === pageRows[i].account) span++;
    return span;
  };

  // Stripe by donor group (not raw row index) so a merged cell's
  // background never straddles two different stripe colors.

  return (
    <div className="space-y-5">
      <ClearFiltersBar active={hasActiveFilters} summary={filterSummary} onClear={clearAllFilters} />

      <TypeFilterCard types={TYPES} selected={selectedTypes} onToggle={toggleType} />

      <KamComparisonTables fy1={fy1} fy2={fy2} selectedTypes={selectedTypes} />
      <KamTargetChart fy={fy2} selectedTypes={selectedTypes} />

      {/* Summary cards — click to filter Engagement Status; the Total
          card resets that filter back to showing everyone. */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <SummaryCardShell active={filters.engaged == null} onClick={() => setFilters((prev) => ({ ...prev, engaged: null }))}>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Total Amount</p>
            <SummaryIconBadge iconBg="bg-indigo-100 text-indigo-600" icon={IconClipboard} />
          </div>
          <p className="font-display text-2xl font-bold text-navy-800">{moneyCr(donorSummary.totalAmount)}</p>
          <p className="text-xs text-slate-400 mb-3">for FY {fy1}</p>
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Total Donors</p>
            <p className="font-display text-xl font-bold text-indigo-700">{donorSummary.total}</p>
            <p className="text-xs text-slate-400">donors</p>
          </div>
        </SummaryCardShell>

        <SummaryCardShell
          active={sameList(filters.engaged, STATUS_ENGAGED)}
          onClick={() => setFilters((prev) => ({ ...prev, engaged: STATUS_ENGAGED }))}
        >
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Engaged Donors</p>
            <SummaryIconBadge iconBg="bg-emerald-100 text-emerald-600" icon={IconCheckCircle} />
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <p className="text-xs font-semibold text-indigo-700">FY {fy1}</p>
              <p className="text-lg font-bold text-emerald-700">{moneyCr(donorSummary.engagedFy1Amount)}</p>
              <p className="text-[11px] text-slate-400">Total Amount</p>
            </div>
            <div className="border-l border-slate-100 pl-3">
              <p className="text-xs font-semibold text-indigo-700">FY {fy2}</p>
              <p className="text-lg font-bold text-emerald-700">{moneyCr(donorSummary.engagedFy2Amount)}</p>
              <p className="text-[11px] text-slate-400">Total Amount</p>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Engaged Donors</p>
            <p className="font-display text-xl font-bold text-emerald-700">{donorSummary.engaged}</p>
            <p className="text-xs text-slate-400">donors</p>
          </div>
        </SummaryCardShell>

        <SummaryCardShell
          active={sameList(filters.engaged, STATUS_NOT_ENGAGED)}
          onClick={() => setFilters((prev) => ({ ...prev, engaged: STATUS_NOT_ENGAGED }))}
        >
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Not Engaged Donors</p>
            <SummaryIconBadge iconBg="bg-red-100 text-red-600" icon={IconXCircle} />
          </div>
          <p className="text-xs font-semibold text-red-600">FY {fy1}</p>
          <p className="font-display text-2xl font-bold text-red-600">{moneyCr(donorSummary.notEngagedFy1Amount)}</p>
          <p className="text-xs text-slate-400 mb-3">Total Amount</p>
          <div className="border-t border-slate-100 pt-3">
            <p className="text-xs uppercase tracking-wide text-slate-500 font-bold">Not Engaged Donors</p>
            <p className="font-display text-xl font-bold text-red-600">{donorSummary.notEngaged}</p>
            <p className="text-xs text-slate-400">donors</p>
          </div>
        </SummaryCardShell>
      </div>

      {/* Filter bar — donor name search only; every other filter now
          lives in its own column header, CRM-table style. */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4">
        <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1.5">Search Donor</p>
        <div className="relative max-w-sm">
          <SearchIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Type a donor name…"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-300"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-blue-500 text-white px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <IconClipboard className="w-4 h-4" />
            <p className="font-display font-semibold text-sm">Donor Wise Comparison</p>
          </div>
          <ExportButton
            variant="dark"
            disabled={filteredRows.length === 0}
            onClick={() =>
              downloadCsv(
                "engagement-status-donor-comparison.csv",
                [
                  "Donor Name",
                  "Category",
                  "Platform",
                  "SPOC",
                  "Mobile Number",
                  `FY ${fy1} Amount`,
                  `FY ${fy1} Type of Engagement`,
                  `FY ${fy1} Conversion Month`,
                  `FY ${fy2} Amount`,
                  `FY ${fy2} Type of Engagement`,
                  `FY ${fy2} Conversion Month`,
                  "Difference",
                  "Percentage (%)",
                  "Amount Difference (₹)",
                  "Pipeline Amount (₹)",
                  "Pipeline Month",
                  "Engagement Status",
                  "KAM",
                  "Donor Type",
                  "Remarks",
                  "Calls",
                ],
                filteredRows.map((r, idx) => {
                  // Difference / Percentage / Amount Difference / Pipeline
                  // / Remarks / Calls are per donor — written on the
                  // donor's first row only (as on screen), so summing a
                  // column in Excel doesn't count a donor's totals once
                  // per Type row.
                  const first = idx === 0 || filteredRows[idx - 1].account !== r.account;
                  const t = donorTotals.get(r.account) || {};
                  return [
                  r.account,
                  r.category || "",
                  r.platform || "",
                  r.spoc || "",
                  phonesForExport(phonesById[r.accountId]),
                  r.fy1Amount ?? "",
                  r.fy1Type || "",
                  // Every month with its amount ("March - 90000, April - 80000"),
                  // not just the single last-deal month in r.fy1Month.
                  monthsWithAmounts(r.fy1Month, r.fy1Deals, r.fy1Amount),
                  r.fy2Amount ?? "",
                  r.fy2Type || "",
                  monthsWithAmounts(r.fy2Month, r.fy2Deals, r.fy2Amount),
                  !first || t.diffAmount == null ? "" : t.diffAmount > 0 ? "Increase" : t.diffAmount < 0 ? "Decrease" : "No Change",
                  !first || t.diffPct == null ? "" : t.diffPct.toFixed(2),
                  !first ? "" : t.diffAmount ?? "",
                  !first || !t.hasPipeline ? "" : t.pipelineAmount,
                  !first ? "" : (t.pipelineMonths || []).join(", "),
                  COLUMN_DEFS.engaged(r, donorTotals),
                  r.kam || "",
                  r.donorType || "",
                  !first ? "" : remarksForExport(remarksById[r.accountId]),
                  !first ? "" : (callsById[r.accountId] || []).length,
                  ];
                })
              )
            }
          />
        </div>

        <ExtrasNote remarksNote={remarksNote} callsNote={callsNote} phonesNote={phonesNote} className="px-5 py-2 border-b border-slate-100" />

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[1990px]">
            <thead>
              <tr className="text-center text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
                <th
                  rowSpan={2}
                  style={{ position: "sticky", left: 0, width: SNO_W, minWidth: SNO_W, maxWidth: SNO_W }}
                  className="px-3 py-2.5 font-semibold text-left align-middle bg-white z-20"
                >
                  S.No
                </th>
                <th
                  rowSpan={2}
                  style={{
                    position: "sticky",
                    left: SNO_W,
                    width: DONOR_W,
                    minWidth: DONOR_W,
                    maxWidth: DONOR_W,
                    boxShadow: "inset -1px 0 0 #e2e8f0",
                  }}
                  className="px-3 py-2.5 font-semibold text-left align-middle bg-white z-20"
                >
                  Donor Name
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <ColumnFilterMenu {...filterMenuProps("category", "Category")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <ColumnFilterMenu {...filterMenuProps("platform", "Platform")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <ColumnFilterMenu {...filterMenuProps("spoc", "SPOC")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <HasValueToggle
                    label="Mobile Number"
                    active={phoneOnly}
                    onClick={() => setPhoneOnly((v) => !v)}
                    onTitle="Showing only donors with a mobile number — click to show everyone"
                    offTitle="Show only donors with a mobile number"
                  />
                </th>
                <th colSpan={3} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">FY {fy1}</th>
                <th colSpan={3} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">FY {fy2}</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">Difference</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">Percentage (%)</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">Amount Difference (₹)</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">Pipeline Amount (₹)</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <PipelineOnlyToggle active={pipelineOnly} onClick={() => setPipelineOnly((v) => !v)} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">
                  <ColumnFilterMenu {...filterMenuProps("engaged", "Engagement Status")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <ColumnFilterMenu {...filterMenuProps("kam", "KAM")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">
                  <ColumnFilterMenu {...filterMenuProps("donorType", "Donor Type")} />
                </th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle border-l border-slate-100">Remarks</th>
                <th rowSpan={2} className="px-3 py-2.5 font-semibold align-middle">Calls</th>
              </tr>
              <tr className="text-center text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
                <th className="px-3 py-2 font-medium align-middle border-l border-slate-100">
                  <ColumnSortMenu {...sortMenuProps("fy1Amount", "Amount (₹)")} />
                </th>
                <th className="px-3 py-2 font-medium align-middle">
                  <ColumnFilterMenu {...filterMenuProps("fy1Type", "Type of Engagement")} />
                </th>
                <th className="px-3 py-2 font-medium align-middle">
                  <ColumnFilterMenu {...filterMenuProps("fy1Month", "Conversion Month")} />
                </th>
                <th className="px-3 py-2 font-medium align-middle border-l border-slate-100">
                  <ColumnSortMenu {...sortMenuProps("fy2Amount", "Amount (₹)")} />
                </th>
                <th className="px-3 py-2 font-medium align-middle">
                  <ColumnFilterMenu {...filterMenuProps("fy2Type", "Type of Engagement")} />
                </th>
                <th className="px-3 py-2 font-medium align-middle">
                  <ColumnFilterMenu {...filterMenuProps("fy2Month", "Conversion Month")} />
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r, i) => {
                const span = rowSpanFor(i);
                const isContinuation = span === 0;
                // Frozen cells need their own solid background (the row's
                // stripe colour) so scrolled columns don't show through.
                const stickyBg = pageGroupIndices[i] % 2 === 1 ? "bg-slate-50" : "bg-white";
                const t = donorTotals.get(r.account) || {}; // this donor's totals
                return (
                  <tr key={`${r.account}-${r.fy1Type}-${r.fy2Type}-${i}`} className={pageGroupIndices[i] % 2 === 1 ? "bg-slate-50" : ""}>
                    {!isContinuation && (
                      <td
                        rowSpan={span}
                        style={{ position: "sticky", left: 0, width: SNO_W, minWidth: SNO_W, maxWidth: SNO_W }}
                        className={`px-3 py-2.5 text-slate-400 align-middle z-10 ${stickyBg}`}
                      >
                        {pageGroupIndices[i] + 1}
                      </td>
                    )}
                    {!isContinuation && (
                      <td
                        rowSpan={span}
                        style={{
                          position: "sticky",
                          left: SNO_W,
                          width: DONOR_W,
                          minWidth: DONOR_W,
                          maxWidth: DONOR_W,
                          boxShadow: "inset -1px 0 0 #e2e8f0",
                        }}
                        className={`px-3 py-2.5 font-medium text-navy-900 break-words align-middle z-10 ${stickyBg}`}
                      >
                        {r.account}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">
                        <CategoryBadge value={r.category} />
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">{r.platform || "—"}</td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">{r.spoc || "—"}</td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center align-middle">
                        <PhonesCell numbers={phonesById[r.accountId]} />
                      </td>
                    )}
                    <td className="px-3 py-2.5 text-right text-slate-700 border-l border-slate-100 whitespace-nowrap align-middle">
                      <AmountBreakdown amount={r.fy1Amount} donorType={r.donorType} />
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap align-middle">
                      {r.fy1Type || <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 text-center align-middle">
                      <MonthBreakdown month={r.fy1Month} deals={r.fy1Deals} amount={r.fy1Amount} donorType={r.donorType} />
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 border-l border-slate-100 whitespace-nowrap align-middle">
                      <AmountBreakdown amount={r.fy2Amount} donorType={r.donorType} />
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap align-middle">
                      {r.fy2Type || <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 text-center align-middle">
                      <MonthBreakdown month={r.fy2Month} deals={r.fy2Deals} amount={r.fy2Amount} donorType={r.donorType} />
                    </td>
                    {/* Per-donor cells: one merged cell for the donor's whole group of rows */}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center border-l border-slate-100 whitespace-nowrap align-middle">
                        {t.diffAmount != null ? (
                          t.diffAmount > 0 ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-600">
                              <ArrowUpIcon className="w-3.5 h-3.5" /> Increase
                            </span>
                          ) : t.diffAmount < 0 ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-500">
                              <ArrowDownIcon className="w-3.5 h-3.5" /> Decrease
                            </span>
                          ) : (
                            <span className="text-slate-500 font-medium">— No Change</span>
                          )
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-right whitespace-nowrap align-middle">
                        {t.diffPct != null ? (
                          <span
                            className={`font-semibold ${
                              t.diffPct > 0 ? "text-emerald-600" : t.diffPct < 0 ? "text-red-500" : "text-slate-500"
                            }`}
                          >
                            {t.diffPct > 0 ? "" : t.diffPct < 0 ? "-" : ""}{Math.abs(t.diffPct).toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-right whitespace-nowrap align-middle">
                        {t.diffAmount != null ? (
                          <span
                            className={`font-semibold ${
                              t.diffAmount > 0 ? "text-emerald-600" : t.diffAmount < 0 ? "text-red-500" : "text-slate-500"
                            }`}
                          >
                            {t.diffAmount > 0 ? "+" : t.diffAmount < 0 ? "-" : ""}{moneyCr(Math.abs(t.diffAmount))}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-right text-slate-700 border-l border-slate-100 whitespace-nowrap align-middle">
                        {t.hasPipeline ? moneyCr(t.pipelineAmount) : <span className="text-slate-300">—</span>}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">
                        {t.pipelineMonths && t.pipelineMonths.length > 0 ? t.pipelineMonths.join(", ") : <span className="text-slate-300">—</span>}
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center border-l border-slate-100 align-middle">
                        <EngagementPill status={COLUMN_DEFS.engaged(r, donorTotals)} />
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">{r.kam || "—"}</td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center align-middle">
                        <DonorTypeBadge value={r.donorType || "Unspecified"} />
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 border-l border-slate-100 align-middle">
                        <RemarksCell notes={remarksById[r.accountId]} />
                      </td>
                    )}
                    {!isContinuation && (
                      <td rowSpan={span} className="px-3 py-2.5 text-center whitespace-nowrap align-middle">
                        <CallsCell
                          calls={callsById[r.accountId]}
                          onOpen={() => setCallsDonor({ account: r.account, calls: callsById[r.accountId] || [] })}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={22} className="px-3 py-10 text-center text-slate-400 text-xs">
                    No donors match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 text-sm text-slate-500">
          <p>
            Showing {totalEntries === 0 ? 0 : firstEntryOnPage}
            {" "}to {lastEntryOnPage} of {totalEntries} entries
          </p>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-500">
              Rows per page:
              <select
                value={rowsPerPage}
                onChange={(e) => setRowsPerPage(Number(e.target.value))}
                className="border border-slate-200 rounded-lg px-2 py-1 text-sm"
              >
                {ROWS_PER_PAGE_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-2 py-1 rounded-md border border-slate-200 disabled:opacity-40 text-xs"
              >
                Prev
              </button>
              {pageNumbers[0] > 1 && <span className="px-1 text-xs text-slate-400">…</span>}
              {pageNumbers.map((n) => (
                <button
                  key={n}
                  onClick={() => setPage(n)}
                  className={`w-7 h-7 rounded-md text-xs font-semibold ${
                    n === page ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {n}
                </button>
              ))}
              {pageNumbers[pageNumbers.length - 1] < pageCount && <span className="px-1 text-xs text-slate-400">…</span>}
              <button
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page >= pageCount}
                className="px-2 py-1 rounded-md border border-slate-200 disabled:opacity-40 text-xs"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      <DonorCallsModal open={!!callsDonor} onClose={() => setCallsDonor(null)} donor={callsDonor} />
    </div>
  );
}