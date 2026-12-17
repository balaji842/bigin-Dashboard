import { useEffect, useState } from "react";
import MonthDonorBreakdownModal from "./MonthDonorBreakdownModal.jsx";
import MonthCashTargetCard from "./MonthCashTargetCard.jsx";
import DonorDrilldownModal from "./DonorDrilldownModal.jsx";
import ClearFiltersBar from "./ClearFiltersBar.jsx";
import MultiSelectDropdown from "./MultiSelectDropdown.jsx";
import { IconBuilding, IconCalendar, IconTag, IconUsers, IconLayers } from "./icons.jsx";
import { moneyCr } from "../lib/format.js";

// Color/icon pairing per table section — gives each panel a distinct
// identity instead of every header being the same flat navy bar.
const TABLE_THEMES = {
  type: { bar: "bg-gradient-to-r from-rose-500 to-orange-400", icon: IconTag },
  donorType: { bar: "bg-gradient-to-r from-indigo-600 to-blue-500", icon: IconUsers },
  kam: { bar: "bg-gradient-to-r from-orange-500 to-amber-400", icon: IconUsers },
  platform: { bar: "bg-gradient-to-r from-emerald-600 to-teal-500", icon: IconLayers },
  month: { bar: "bg-gradient-to-r from-blue-600 to-indigo-500", icon: IconCalendar },
};

// Donor Category is calculated, not a CRM field: from the donor's total in
// FY 2025-2026 — A above ₹1 Cr, B ₹50 L to ₹1 Cr, C below ₹50 L (see
// buildDonorCategories on the server).
const CATEGORY_OPTIONS = ["A", "B", "C"];

// Generic multi-select pill filter, reused for Type, KAM, SPOC, and
// Platform. `selected: null` means "everything" (no restriction, no
// pills highlighted as excluded); once the person deselects at least
// one option, `selected` becomes the explicit array of what's still on.
function FilterGroup({ label, options, selected, onToggle }) {
  if (!options || options.length === 0) return null;
  return (
    <div className="mb-3">
      <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const active = selected == null || selected.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onToggle(opt)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-colors ${
                active
                  ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white border-transparent shadow-sm"
                  : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// A small real trend chart built from actual monthly amounts (not
// decorative filler) — bars plus a connecting line, colored to match
// the card it sits in. Renders nothing if there isn't enough data yet.
function Sparkline({ values, stroke, fill }) {
  if (!values || values.filter((v) => v > 0).length < 2) return null;

  const w = 100;
  const h = 36;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const stepX = w / (values.length - 1 || 1);
  const points = values.map((v, i) => [i * stepX, h - ((v - min) / range) * h]);
  const barWidth = Math.max(stepX * 0.5, 2);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-14 mt-4" preserveAspectRatio="none">
      {points.map(([x, y], i) => (
        <rect key={i} x={x - barWidth / 2} y={y} width={barWidth} height={h - y} fill={fill} opacity={0.35} rx={1} />
      ))}
      <polyline
        points={points.map(([x, y]) => `${x},${y}`).join(" ")}
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.slice(0, -1).map(([x, y], i) => (
        <circle key={`d-${i}`} cx={x} cy={y} r={2} fill={stroke} />
      ))}
    </svg>
  );
}

// One of the three cumulative Conversion cards. `diff` (only passed on
// the FY 2026-2027 card) shows the ▼/▲ % plus the bold ₹ gap vs the
// same-period card right before it. `theme` colors the title, big
// number, badge, and sparkline consistently. `sparkValues` is the real
// month-by-month amount series behind this card's total.
const CARD_THEMES = {
  blue: {
    bg: "bg-gradient-to-b from-blue-50/70 to-white",
    title: "text-blue-700",
    number: "text-blue-700",
    badge: "bg-blue-100 text-blue-600",
    sparkStroke: "#3b82f6",
    sparkFill: "#60a5fa",
  },
  emerald: {
    bg: "bg-gradient-to-b from-emerald-50/70 to-white",
    title: "text-emerald-700",
    number: "text-emerald-700",
    badge: "bg-emerald-100 text-emerald-600",
    sparkStroke: "#10b981",
    sparkFill: "#34d399",
  },
  rose: {
    bg: "bg-gradient-to-b from-rose-50/70 to-white",
    title: "text-rose-600",
    number: "text-rose-600",
    badge: "bg-rose-100 text-rose-600",
    sparkStroke: "#f43f5e",
    sparkFill: "#fb7185",
  },
};

function ConversionCard({ title, sublabel, amount, donors, theme, diff, sparkValues, onDonorsClick }) {
  const t = CARD_THEMES[theme] || CARD_THEMES.blue;
  return (
    <div className={`rounded-2xl border border-slate-100 shadow-sm p-5 relative ${t.bg}`}>
      <span className={`absolute top-5 right-5 w-8 h-8 rounded-full flex items-center justify-center ${t.badge}`}>
        <IconCalendar className="w-4 h-4" />
      </span>
      <p className={`text-xs uppercase tracking-wide font-bold mb-1 pr-8 ${t.title}`}>{title}</p>
      {sublabel && <p className="text-xs text-slate-500 font-medium mb-3">{sublabel}</p>}
      <p className={`font-display text-2xl font-bold ${t.number}`}>{moneyCr(amount)}</p>
      {onDonorsClick ? (
        <button
          type="button"
          onClick={() => donors > 0 && onDonorsClick()}
          disabled={!donors}
          className={`text-xs font-semibold mt-1 ${donors > 0 ? `underline ${t.title} hover:opacity-70` : "text-slate-300"}`}
        >
          {donors} donors
        </button>
      ) : (
        <p className={`text-xs font-semibold mt-1 ${t.title}`}>{donors} donors</p>
      )}
      {diff && diff.pctChange != null && (
        <p className={`text-xs font-semibold mt-3 ${diff.pctChange >= 0 ? "text-emerald-600" : "text-red-500"}`}>
          {diff.pctChange >= 0 ? "▲" : "▼"} {Math.abs(diff.pctChange).toFixed(1)}%
          <span className="font-bold ml-1">
            ({moneyCr(diff.amount)})
          </span>
        </p>
      )}
      <Sparkline values={sparkValues} stroke={t.sparkStroke} fill={t.sparkFill} />
    </div>
  );
}

// 4th card, sitting in the same row as the 3 Conversion cards: this
// calendar month only (not cumulative) for both years, stacked with a
// dashed divider — last year's figure is the headline, this year's is
// the small comparison figure below it. Automatically shows September
// once the fiscal cutoff moves there.
function MonthComparisonCard({
  monthName,
  fy1,
  fy2,
  amountA,
  donorsA,
  amountB,
  donorsB,
  diffPct,
  diffAmount,
  onDonorsAClick,
  onDonorsBClick,
}) {
  return (
    <div className="rounded-2xl border border-slate-100 shadow-sm p-5 relative bg-gradient-to-b from-indigo-50/70 to-white">
      <span className="absolute top-5 right-5 w-8 h-8 rounded-full flex items-center justify-center bg-indigo-100 text-indigo-600">
        <IconCalendar className="w-4 h-4" />
      </span>
      <p className="text-xs uppercase tracking-wide text-slate-800 font-bold mb-3 pr-8">{monthName}</p>

      <p className="text-xs text-slate-500 font-semibold">FY {fy2}</p>
      <p className="font-display text-2xl font-bold text-pink-600">{moneyCr(amountB)}</p>
      {onDonorsBClick ? (
        <button
          type="button"
          onClick={() => donorsB > 0 && onDonorsBClick()}
          disabled={!donorsB}
          className={`text-xs font-semibold mt-1 ${donorsB > 0 ? "text-pink-600 underline hover:text-pink-700" : "text-slate-300"}`}
        >
          {donorsB} donors
        </button>
      ) : (
        <p className="text-xs text-pink-600 font-semibold mt-1">{donorsB} donors</p>
      )}

      <div className="border-t border-dashed border-slate-200 my-3" />

      <p className="text-xs text-slate-500 font-semibold">FY {fy1}</p>
      <p className="font-display text-lg font-bold text-indigo-600">{moneyCr(amountA)}</p>
      {onDonorsAClick ? (
        <button
          type="button"
          onClick={() => donorsA > 0 && onDonorsAClick()}
          disabled={!donorsA}
          className={`text-xs font-semibold mt-1 ${donorsA > 0 ? "text-indigo-600 underline hover:text-indigo-700" : "text-slate-300"}`}
        >
          {donorsA} donors
        </button>
      ) : (
        <p className="text-xs text-indigo-600 font-semibold mt-1">{donorsA} donors</p>
      )}

      {diffPct != null && (
        <>
          <div className="border-t border-dashed border-slate-200 my-3" />
          <p className={`text-xs font-semibold ${diffPct >= 0 ? "text-emerald-600" : "text-red-500"}`}>
            {diffPct >= 0 ? "▲" : "▼"} {Math.abs(diffPct).toFixed(1)}%
            <span className="font-bold ml-1">({moneyCr(diffAmount)})</span>
          </p>
        </>
      )}
    </div>
  );
}

function ComparisonTable({ title, rows, fy1, fy2, theme }) {
  const { bar, icon: Icon } = TABLE_THEMES[theme] || TABLE_THEMES.type;
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
      <div className={`${bar} text-white px-4 sm:px-5 py-3 flex items-center gap-2`}>
        <Icon className="w-4 h-4" />
        <p className="font-display font-semibold text-sm">{title}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[520px]">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
              <th className="px-4 py-2 font-semibold">SI.No</th>
              <th className="px-4 py-2 font-semibold">Name</th>
              <th className="px-4 py-2 font-semibold text-right">FY {fy1}</th>
              <th className="px-4 py-2 font-semibold text-right">FY {fy2}</th>
              <th className="px-4 py-2 font-semibold text-right">Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 12).map((r, i) => {
              const change =
                r.amountA > 0 ? ((r.amountB - r.amountA) / r.amountA) * 100 : r.amountB > 0 ? 100 : 0;
              return (
                <tr key={r.name} className={i % 2 === 1 ? "bg-slate-50" : ""}>
                  <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                  <td className="px-4 py-2 text-navy-900 font-medium whitespace-nowrap">{r.name}</td>
                  <td className="px-4 py-2 text-right text-slate-600">{moneyCr(r.amountA)}</td>
                  <td className="px-4 py-2 text-right text-slate-600">{moneyCr(r.amountB)}</td>
                  <td className={`px-4 py-2 text-right font-semibold ${change >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                    {change >= 0 ? "+" : ""}{change.toFixed(0)}%
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-4 text-center text-slate-400 text-xs">No data</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Month-by-month FY25-26 vs FY26-27 breakdown, in three column groups:
//   FY {fy1}    Amount, Donors
//   FY {fy2}    Amount, Donors
//   Comparison  Engaged Donors, Not Engaged Donors, Difference
// The two FY groups follow the Platform filter (P1 / P2 as selected; with
// P3, last year shows every platform and this year shows P3 — see
// lastYearPlatforms on the server). The Comparison group ignores the
// Platform filter. Months in FY2 that are still in the future show "—"
// in Difference instead of a misleading -100%.
//
// Click targets:
//   - a Donors count (either year)  -> simple donor list for that FY+month
//   - Engaged Donors count          -> just the Engaged Donors table
//     (Engaged / Not Engaged show "—" for months that haven't happened yet)
//   - Not Engaged Donors count      -> just the Not Engaged Donors table
//   - Difference (once the month has happened in both years) -> every table
function MonthlyTable({ rows, fy1, fy2, onBreakdownClick, onDonorCountClick }) {
  const { bar, icon: Icon } = TABLE_THEMES.month;

  const donorsCell = (count, fy, month) =>
    count > 0 ? (
      <button
        type="button"
        onClick={() => onDonorCountClick(fy, month)}
        className="text-navy-700 font-semibold hover:underline cursor-pointer w-full text-right"
      >
        {count}
      </button>
    ) : (
      <span className="text-slate-400">{count}</span>
    );

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
      <div className={`${bar} text-white px-4 sm:px-5 py-3 flex items-center gap-2`}>
        <Icon className="w-4 h-4" />
        <p className="font-display font-semibold text-sm">By Month</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[980px]">
          <thead>
            <tr className="text-center text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
              <th rowSpan={2} className="px-4 py-2 font-semibold text-left align-bottom">SI.No</th>
              <th rowSpan={2} className="px-4 py-2 font-semibold text-left align-bottom">Month</th>
              <th colSpan={2} className="px-4 py-2 font-semibold border-l border-slate-100">FY {fy1}</th>
              <th colSpan={2} className="px-4 py-2 font-semibold border-l border-slate-100">FY {fy2}</th>
              <th colSpan={3} className="px-4 py-2 font-semibold border-l border-slate-100">Comparison</th>
            </tr>
            <tr className="text-center text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
              <th className="px-4 py-1.5 font-medium border-l border-slate-100">Amount</th>
              <th className="px-4 py-1.5 font-medium">Donors</th>
              <th className="px-4 py-1.5 font-medium border-l border-slate-100">Amount</th>
              <th className="px-4 py-1.5 font-medium">Donors</th>
              <th
                className="px-4 py-1.5 font-medium border-l border-slate-100"
                title="FY 2025-2026 donors who gave again in FY 2026-2027 (any month, any platform)"
              >
                Engaged Donors
              </th>
              <th
                className="px-4 py-1.5 font-medium"
                title="FY 2025-2026 donors who haven't given at all in FY 2026-2027 yet (any platform)"
              >
                Not Engaged Donors
              </th>
              <th className="px-4 py-1.5 font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.name} className={i % 2 === 1 ? "bg-slate-50" : ""}>
                <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                <td className="px-4 py-2 text-navy-900 font-medium whitespace-nowrap">{r.name}</td>
                <td className="px-4 py-2 text-right text-slate-600 border-l border-slate-100">{moneyCr(r.amountA)}</td>
                <td className="px-4 py-2 text-right">{donorsCell(r.donorsA, fy1, r.name)}</td>
                <td className="px-4 py-2 text-right text-slate-600 border-l border-slate-100">{moneyCr(r.amountB)}</td>
                <td className="px-4 py-2 text-right">{donorsCell(r.donorsB, fy2, r.name)}</td>
                <td className="px-4 py-2 text-right border-l border-slate-100">
                  {r.matchingDonors == null ? (
                    <span className="text-slate-300">—</span>
                  ) : r.matchingDonors > 0 ? (
                    <button
                      type="button"
                      onClick={() => onBreakdownClick(r.name, "matching")}
                      className="text-emerald-600 font-semibold hover:underline cursor-pointer w-full text-right"
                      title={`See the ${r.matchingDonors} engaged donor(s) for ${r.name}`}
                    >
                      {r.matchingDonors}
                    </button>
                  ) : (
                    <span className="text-slate-400">{r.matchingDonors}</span>
                  )}
                </td>
                <td className="px-4 py-2 text-right">
                  {r.missingDonors == null ? (
                    <span className="text-slate-300">—</span>
                  ) : r.missingDonors > 0 ? (
                    <button
                      type="button"
                      onClick={() => onBreakdownClick(r.name, "missing")}
                      className="text-red-500 font-semibold hover:underline cursor-pointer w-full text-right"
                      title={`See the ${r.missingDonors} not engaged donor(s) for ${r.name}`}
                    >
                      {r.missingDonors}
                    </button>
                  ) : (
                    <span className="text-slate-400">{r.missingDonors}</span>
                  )}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {r.diffPct == null ? (
                    <span className="text-slate-300">—</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onBreakdownClick(r.name, "difference")}
                      className={`font-semibold hover:underline cursor-pointer ${r.diffPct >= 0 ? "text-emerald-600" : "text-red-500"}`}
                    >
                      {r.diffPct >= 0 ? "▲" : "▼"} {Math.abs(r.diffPct).toFixed(1)}%{" "}
                      <span className="font-bold">({moneyCr(r.diffAmount)})</span>
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function FYComparisonModule() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const fy1 = "2025-2026";
  const fy2 = "2026-2027";

  // Filter option lists (distinct values across all donors), fetched once.
  const [filterOptions, setFilterOptions] = useState({ types: [], kams: [], spocs: [], platforms: [], donorTypes: [] });

  // Each filter is either null ("everything") or an explicit array of
  // the values still selected. Toggling down to zero is blocked; toggling
  // back up to the full list collapses back to null.
  const [selectedTypes, setSelectedTypes] = useState(null);
  const [selectedKams, setSelectedKams] = useState(null);
  const [selectedSpocs, setSelectedSpocs] = useState(null);
  const [selectedPlatforms, setSelectedPlatforms] = useState(null);
  const [selectedDonorTypes, setSelectedDonorTypes] = useState(null);
  const [selectedCategories, setSelectedCategories] = useState(null);

  const toggleIn = (setter, allOptions) => (value) => {
    setter((current) => {
      const base = current == null ? allOptions : current;
      const next = base.includes(value) ? base.filter((v) => v !== value) : [...base, value];
      if (next.length === 0) return current; // never allow zero selected
      if (next.length === allOptions.length) return null; // back to "everything"
      return next;
    });
  };
  const toggleType = toggleIn(setSelectedTypes, filterOptions.types);
  const toggleKam = toggleIn(setSelectedKams, filterOptions.kams);
  const toggleSpoc = toggleIn(setSelectedSpocs, filterOptions.spocs);
  const togglePlatform = toggleIn(setSelectedPlatforms, filterOptions.platforms);
  const toggleDonorType = toggleIn(setSelectedDonorTypes, filterOptions.donorTypes);
  const toggleCategory = toggleIn(setSelectedCategories, CATEGORY_OPTIONS);
  const buildFilterParams = () => {
    const params = new URLSearchParams({ fy1, fy2 });
    // An empty array (from "Clear all") means "match nothing" — join()
    // on [] would send an empty query value, which the server's
    // parseListParam treats as "no filter" (i.e. "everything"), the
    // opposite of what Clear All means. This sentinel never matches a
    // real Type/KAM/SPOC/Platform, so it naturally filters everything
    // out without needing any server-side change.
    const setListParam = (key, arr) => {
      if (arr == null) return;
      params.set(key, arr.length === 0 ? "__NONE__" : arr.join(","));
    };
    setListParam("types", selectedTypes);
    setListParam("kams", selectedKams);
    setListParam("spocs", selectedSpocs);
    setListParam("platforms", selectedPlatforms);
    setListParam("donorTypes", selectedDonorTypes);
    setListParam("categories", selectedCategories);
    return params;
  };

  // Donor breakdown modal, opened from a month's Engaged Donors count,
  // Not Engaged Donors count, or Difference cell. `modalView` says which
  // of those it was ("matching" | "missing" | "difference") so the popup
  // only shows the table(s) that were asked for.
  const [modalMonth, setModalMonth] = useState(null);
  const [modalView, setModalView] = useState("difference");
  const [modalData, setModalData] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState(null);

  const openMonthModal = (monthName, view = "difference") => {
    setModalMonth(monthName);
    setModalView(view);
    setModalData(null);
    setModalError(null);
    setModalLoading(true);

    const params = buildFilterParams();
    params.set("month", monthName);
    fetch(`/api/crm-analysis/fy-comparison/month-donors?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setModalData)
      .catch((e) => setModalError(e.message))
      .finally(() => setModalLoading(false));
  };

  // Donor list modal for a clicked Donors count cell (one FY + month).
  const [donorListOpen, setDonorListOpen] = useState(false);
  const [donorListFy, setDonorListFy] = useState(null);
  const [donorListMonth, setDonorListMonth] = useState(null);
  const [donorListRows, setDonorListRows] = useState([]);

  const openDonorListModal = (fy, monthName) => {
    setDonorListFy(fy);
    setDonorListMonth(monthName);
    setDonorListRows([]);
    setDonorListOpen(true);

    const params = buildFilterParams();
    params.set("fy", fy);
    params.set("month", monthName);
    fetch(`/api/crm-analysis/fy-comparison/month-donor-list?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json) => setDonorListRows(json.donors || []))
      .catch(() => setDonorListRows([]));
  };

  useEffect(() => {
    fetch(`/api/crm-analysis/filter-options`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setFilterOptions)
      .catch(() => {
        /* Filter pills just won't render if this fails — non-fatal. */
      });
  }, []);

  useEffect(() => {
    // Each filter change starts a new request. If the filters change again
    // before it finishes, this one is cancelled (and its result ignored)
    // so a slow earlier response can never overwrite a newer one.
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params = buildFilterParams();
    fetch(`/api/crm-analysis/fy-comparison?${params.toString()}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch((e) => {
        if (!cancelled && e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedTypes, selectedKams, selectedSpocs, selectedPlatforms, selectedDonorTypes, selectedCategories]);

  const hasActiveFilters =
    selectedTypes != null ||
    selectedKams != null ||
    selectedSpocs != null ||
    selectedPlatforms != null ||
    selectedDonorTypes != null ||
    selectedCategories != null;
  const clearAllFilters = () => {
    setSelectedTypes(null);
    setSelectedKams(null);
    setSelectedSpocs(null);
    setSelectedPlatforms(null);
    setSelectedDonorTypes(null);
    setSelectedCategories(null);
  };
  const filterSummary = [
    selectedTypes != null ? `Type: ${selectedTypes.length ? selectedTypes.join(", ") : "none"}` : null,
    selectedKams != null ? `KAM: ${selectedKams.length ? selectedKams.join(", ") : "none"}` : null,
    selectedSpocs != null ? `SPOC: ${selectedSpocs.length ? selectedSpocs.join(", ") : "none"}` : null,
    selectedPlatforms != null ? `Platform: ${selectedPlatforms.length ? selectedPlatforms.join(", ") : "none"}` : null,
    selectedDonorTypes != null ? `Donor Type: ${selectedDonorTypes.length ? selectedDonorTypes.join(", ") : "none"}` : null,
    selectedCategories != null ? `Category: ${selectedCategories.length ? selectedCategories.join(", ") : "none"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const filterBar = (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4">
      <FilterGroup label="Type" options={filterOptions.types} selected={selectedTypes} onToggle={toggleType} />
      <div className="flex flex-wrap gap-2.5">
        <MultiSelectDropdown
          label="KAM"
          options={filterOptions.kams}
          selected={selectedKams}
          onToggle={toggleKam}
          onSelectAll={() => setSelectedKams(null)}
          onClearAll={() => setSelectedKams([])}
        />
        <MultiSelectDropdown
          label="SPOC"
          options={filterOptions.spocs}
          selected={selectedSpocs}
          onToggle={toggleSpoc}
          onSelectAll={() => setSelectedSpocs(null)}
          onClearAll={() => setSelectedSpocs([])}
        />
        <MultiSelectDropdown
          label="Platform"
          options={filterOptions.platforms}
          selected={selectedPlatforms}
          onToggle={togglePlatform}
          onSelectAll={() => setSelectedPlatforms(null)}
          onClearAll={() => setSelectedPlatforms([])}
        />
        <MultiSelectDropdown
          label="Donor Type"
          options={filterOptions.donorTypes}
          selected={selectedDonorTypes}
          onToggle={toggleDonorType}
          onSelectAll={() => setSelectedDonorTypes(null)}
          onClearAll={() => setSelectedDonorTypes([])}
        />
        <MultiSelectDropdown
          label="Category"
          options={CATEGORY_OPTIONS}
          selected={selectedCategories}
          onToggle={toggleCategory}
          onSelectAll={() => setSelectedCategories(null)}
          onClearAll={() => setSelectedCategories([])}
        />
      </div>
      {/* <p className="text-[11px] text-slate-400 mt-2.5">
        Category is based on the donor's FY 2025-2026 total: A above ₹1 Cr · B ₹50 L to ₹1 Cr · C below ₹50 L.
        Donors with no FY 2025-2026 giving have no category.
      </p>
      <p className="text-[11px] text-slate-400 mt-1">
        Platform: P1 and P2 filter both years. P3 shows last year's P1, P2 and P3 together against this year's P3.
        In the By Month table, the Comparison columns (Engaged, Not Engaged, Difference) ignore the Platform filter.
      </p> */}
    </div>
  );

  if (loading && !data) {
    return (
      <div className="space-y-5 sm:space-y-6">
        <ClearFiltersBar active={hasActiveFilters} summary={filterSummary} onClear={clearAllFilters} />
        {filterBar}
        <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-slate-400 text-sm">
          Loading FY comparison…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-5 sm:space-y-6">
        <ClearFiltersBar active={hasActiveFilters} summary={filterSummary} onClear={clearAllFilters} />
        {filterBar}
        <div className="bg-red-50 text-red-600 text-sm rounded-xl p-4 border border-red-100">
          Couldn't load FY comparison: {error}
        </div>
      </div>
    );
  }

  const conv = data.conversion || {};
  const monthLabel = conv.currentMonthLabel || "";
  // True while a filter change is loading and the previous numbers are
  // still on screen — they're dimmed (and a bar shows) so it's clear the
  // page is updating rather than frozen.
  const refreshing = loading;

  return (
    <div className="space-y-5 sm:space-y-6">
      <ClearFiltersBar active={hasActiveFilters} summary={filterSummary} onClear={clearAllFilters} />
      {filterBar}

      {refreshing && <div className="h-1 -mt-2 rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 animate-pulse" />}

      <div
        aria-busy={refreshing}
        className={`space-y-5 sm:space-y-6 transition-opacity ${refreshing ? "opacity-50 pointer-events-none" : ""}`}
      >
      <div>
        <div className="flex items-center gap-2 mb-3">
          <span className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center">
            <IconBuilding className="w-4 h-4" />
          </span>
          <p className="font-display font-bold text-sm text-navy-900">Conversion</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <ConversionCard
            title={`FY ${data.fy1}`}
            sublabel="Full year"
            amount={conv.fy1Full?.amount}
            donors={conv.fy1Full?.donors}
            theme="blue"
            sparkValues={data.byMonth?.map((r) => r.amountA)}
            onDonorsClick={() => openDonorListModal(data.fy1, "ALL")}
          />
          <ConversionCard
            title={`FY ${data.fy1}`}
            sublabel={`Apr\u2013${monthLabel} (same period)`}
            amount={conv.fy1YTD?.amount}
            donors={conv.fy1YTD?.donors}
            theme="emerald"
            sparkValues={data.byMonth?.filter((r) => r.diffPct != null).map((r) => r.amountA)}
            onDonorsClick={() => openDonorListModal(data.fy1, "YTD")}
          />
          <ConversionCard
            title={`FY ${data.fy2}`}
            sublabel={`Apr\u2013${monthLabel}`}
            amount={conv.fy2YTD?.amount}
            donors={conv.fy2YTD?.donors}
            theme="rose"
            sparkValues={data.byMonth?.filter((r) => r.diffPct != null).map((r) => r.amountB)}
            diff={{
              pctChange: conv.ytdPctChange,
              amount: conv.ytdDiffAmount,
              vsLabel: `FY ${data.fy1} same period`,
            }}
            onDonorsClick={() => openDonorListModal(data.fy2, "YTD")}
          />
          <MonthComparisonCard
            monthName={conv.currentMonth?.name}
            fy1={data.fy1}
            fy2={data.fy2}
            amountA={conv.currentMonth?.fy1Amount}
            donorsA={conv.currentMonth?.fy1Donors}
            amountB={conv.currentMonth?.fy2Amount}
            donorsB={conv.currentMonth?.fy2Donors}
            diffPct={conv.currentMonth?.diffPct}
            diffAmount={conv.currentMonth?.diffAmount}
            onDonorsAClick={() => openDonorListModal(data.fy1, conv.currentMonth?.name)}
            onDonorsBClick={() => openDonorListModal(data.fy2, conv.currentMonth?.name)}
          />
        </div>
      </div>

      {/* Month-wise cash targets (set by double-clicking a month) vs the cash achieved */}
      <MonthCashTargetCard fy={data.fy2} />

      <MonthlyTable
        rows={data.byMonth}
        fy1={data.fy1}
        fy2={data.fy2}
        onBreakdownClick={openMonthModal}
        onDonorCountClick={openDonorListModal}
      />

      <div className="grid sm:grid-cols-2 gap-5">
        <ComparisonTable title="By Type (Cash/Kind/SE)" rows={data.byType} fy1={data.fy1} fy2={data.fy2} theme="type" />
        <ComparisonTable title="By Donor Type" rows={data.byDonorType} fy1={data.fy1} fy2={data.fy2} theme="donorType" />
        <ComparisonTable title="By KAM" rows={data.byKAM} fy1={data.fy1} fy2={data.fy2} theme="kam" />
        <ComparisonTable title="By Platform" rows={data.byPlatform} fy1={data.fy1} fy2={data.fy2} theme="platform" />
      </div>
      </div>

      {/* Keyed by month + view so each time the popup is opened it starts
          with clean filters/sorting instead of carrying over whatever was
          set in the previous one. */}
      <MonthDonorBreakdownModal
        key={`${modalMonth}-${modalView}`}
        open={modalMonth != null}
        onClose={() => setModalMonth(null)}
        monthName={modalMonth}
        view={modalView}
        fy1={data.fy1}
        fy2={data.fy2}
        loading={modalLoading}
        error={modalError}
        data={modalData}
      />

      <DonorDrilldownModal
        open={donorListOpen}
        onClose={() => setDonorListOpen(false)}
        title={
          donorListMonth === "ALL"
            ? `FY ${donorListFy} — Full Year`
            : donorListMonth === "YTD"
            ? `FY ${donorListFy} — Year to Date`
            : undefined
        }
        monthName={donorListMonth}
        fy={donorListFy}
        donors={donorListRows}
      />
    </div>
  );
}