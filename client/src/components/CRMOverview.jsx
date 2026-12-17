import { useEffect, useMemo, useRef, useState } from "react";
import DonorDrilldownModal from "./DonorDrilldownModal.jsx";
import DonorHistoryTable from "./DonorHistoryTable.jsx";
import DonorHistoryModal from "./DonorHistoryModal.jsx";
import DonorCallsModal from "./DonorCallsModal.jsx";
import ClearFiltersBar from "./ClearFiltersBar.jsx";
import { isApprovedOpenPipelineRow, filterRows } from "../lib/donorRows.js";
import { moneyCr } from "../lib/format.js";
import { useDonorPhones } from "../lib/useDonorExtras.js";

// `onDonorsClick` (optional) makes just the donor-count line open a
// drilldown, independent of the card's own onClick (which toggles this
// card in/out of the FY/Donor Type selection) — the outer element is a
// div rather than a button so the two click targets don't nest one
// button inside another.
function DonorsLine({ donors, onDonorsClick }) {
  if (!onDonorsClick) {
    return <p className="text-xs text-emerald-600 font-semibold mt-1">{donors} Donors</p>;
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (donors > 0) onDonorsClick();
      }}
      disabled={donors === 0}
      className={`text-xs font-semibold mt-1 ${
        donors > 0 ? "text-emerald-600 underline hover:text-emerald-700" : "text-slate-300"
      }`}
    >
      {donors} Donors
    </button>
  );
}

function KpiCard({ label, amount, donors, accent = "pink", active, onClick, onDonorsClick }) {
  const theme = { pink: "text-pink-600", navy: "text-navy-700", emerald: "text-emerald-600" }[accent];
  const clickable = typeof onClick === "function";
  return (
    <div
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onClick : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") onClick();
            }
          : undefined
      }
      className={`text-left rounded-2xl border shadow-sm p-5 transition-colors w-full ${
        active
          ? "border-pink-300 bg-pink-50/60 ring-1 ring-pink-200"
          : "border-slate-100 bg-white " + (clickable ? "hover:border-slate-200 cursor-pointer" : "")
      }`}
    >
      <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-2">{label}</p>
      <p className={`font-display text-2xl font-bold ${active ? "text-pink-600" : theme}`}>{moneyCr(amount)}</p>
      <DonorsLine donors={donors} onDonorsClick={onDonorsClick} />
    </div>
  );
}

function FYCard({ year, amount, donors, active, onClick, onDonorsClick }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onClick();
      }}
      className={`text-left rounded-2xl border shadow-sm p-4 transition-colors cursor-pointer ${
        active ? "border-pink-300 bg-pink-50/60 ring-1 ring-pink-200" : "border-slate-100 bg-white hover:border-slate-200"
      }`}
    >
      <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-2">FY {year}</p>
      <p className={`font-display text-xl font-bold ${active ? "text-pink-600" : "text-navy-700"}`}>{moneyCr(amount)}</p>
      <DonorsLine donors={donors} onDonorsClick={onDonorsClick} />
    </div>
  );
}

function MiniStatCard({ name, amount, donors, active, onClick, onDonorsClick }) {
  const clickable = typeof onClick === "function";
  return (
    <div
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onClick : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") onClick();
            }
          : undefined
      }
      className={`text-left rounded-xl border shadow-sm p-4 min-w-0 w-full transition-colors ${
        active
          ? "border-pink-300 bg-pink-50/60 ring-1 ring-pink-200"
          : "border-slate-100 bg-white " + (clickable ? "hover:border-slate-200 cursor-pointer" : "")
      }`}
    >
      <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold mb-2 break-words" title={name}>
        {name}
      </p>
      <p className={`font-display text-lg font-bold ${active ? "text-pink-600" : "text-navy-900"}`}>
        {moneyCr(amount)}
      </p>
      <DonorsLine donors={donors} onDonorsClick={onDonorsClick} />
    </div>
  );
}

function TypeFilterPills({ label, options, selected, onToggle }) {
  if (!options || options.length === 0) return null;
  return (
    <div>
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

// A / B / C donor category, from the Total Amount the table shows (the same
// thresholds as the Engagement Status page): A above ₹1 Cr, B ₹50 L to ₹1 Cr,
// C below ₹50 L. null when the donor has nothing closed in the current scope.
const CATEGORY_A_ABOVE = 10000000; // ₹1 Cr
const CATEGORY_B_FROM = 5000000; // ₹50 L
function categoryForAmount(total) {
  if (!(total > 0)) return null;
  if (total > CATEGORY_A_ABOVE) return "A";
  if (total >= CATEGORY_B_FROM) return "B";
  return "C";
}

// Collapses the raw per-deal table into one row per donor (Account_Name)
// for the Donor History table: total amount across the donor's deals, plus the
// distinct Donor Type(s)/KAM(s)/SPOC(s)/Donor(s) that appear across those
// deals — joined with ", " when a donor has more than one of any of these.
//
// `fys` (the fiscal-year card(s) selected above; null = every year) decides
// WHICH deals feed the row: only deals of those years count toward its Total
// Amount, Category and attribute columns, and a donor with no deal in those
// years has no row. Each donor's FULL list of deals is kept as `donors`
// whatever `fys` is, so the drilldown modal can always show every fiscal year,
// month and engagement type without a second network call. `accountIds` are
// the Bigin company id(s) behind the donor — used to look up its Remarks
// (Bigin Notes).
function buildDonorHistory(table, fys = null) {
  const wanted = fys && fys.length > 0 ? new Set(fys) : null;
  const byAccount = {};
  for (const row of table) {
    if (!row.account || row.account === "Unspecified") continue;
    if (!byAccount[row.account]) {
      byAccount[row.account] = {
        account: row.account,
        totalAmount: 0,
        inScope: 0,
        donorTypes: new Set(),
        kams: new Set(),
        spocs: new Set(),
        platforms: new Set(),
        donorNames: new Set(),
        accountIds: new Set(),
        donors: [],
      };
    }
    const entry = byAccount[row.account];
    if (row.accountId) entry.accountIds.add(row.accountId);
    entry.donors.push(row);
    if (wanted && !wanted.has(row.fiscalYear)) continue;
    entry.inScope += 1;
    // Only closed/converted deals count toward the table's Total
    // Amount — pipeline (not-yet-closed) amounts are intentionally left
    // out here. They're still visible per-donor via the FY-split popup
    // (click the donor's name), which already shows converted vs.
    // pipeline separately — this just stops pipeline from silently
    // inflating the headline total shown in this table.
    if (row.subPipeline !== "Standard Pipeline") entry.totalAmount += row.amount || 0;
    if (row.donorType && row.donorType !== "Unspecified") entry.donorTypes.add(row.donorType);
    if (row.kam && row.kam !== "Unspecified") entry.kams.add(row.kam);
    if (row.spoc && row.spoc !== "Unspecified") entry.spocs.add(row.spoc);
    if (row.platform && row.platform !== "Unspecified") entry.platforms.add(row.platform);
    // Bigin's "Donor" field — distinct values across the donor's deals, like SPOC.
    if (row.donor && row.donor !== "Unspecified") entry.donorNames.add(row.donor);
  }

  return Object.values(byAccount)
    .filter((d) => d.inScope > 0)
    .map((d) => ({
      account: d.account,
      totalAmount: d.totalAmount,
      category: categoryForAmount(d.totalAmount),
      donorType: [...d.donorTypes].join(", ") || "—",
      kam: [...d.kams].join(", ") || "—",
      spoc: [...d.spocs].join(", ") || "—",
      platform: [...d.platforms].join(", ") || "—",
      donor: [...d.donorNames].join(", ") || "—",
      // the same values as a list — a donor name can itself contain a comma ("Bank Of America, N.A.")
      donorList: [...d.donorNames],
      accountIds: [...d.accountIds],
      donors: d.donors,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
}

function monthNameOf(closingDate) {
  const d = new Date(closingDate);
  return isNaN(d) ? null : d.toLocaleString("en-US", { month: "long" });
}

// fys can be "ALL" here too — in that case donors aren't scoped to a
// particular fiscal year for the clicked month, and the "history" list
// for each donor excludes only that exact deal (by reference) rather
// than excluding "the currently selected FY(s)". Otherwise fys is an
// array of one or more selected fiscal years.
function buildMonthDonors(table, monthName, fys) {
  const isAll = fys === "ALL";
  const rowsThisMonth = table.filter(
    (r) =>
      r.subPipeline !== "Standard Pipeline" &&
      r.closingDate &&
      monthNameOf(r.closingDate) === monthName &&
      (isAll || fys.includes(r.fiscalYear))
  );

  return rowsThisMonth.map((r) => {
    const history = table
      .filter(
        (h) =>
          h.account === r.account &&
          h.subPipeline !== "Standard Pipeline" &&
          h.closingDate &&
          (isAll ? h !== r : !fys.includes(h.fiscalYear))
      )
      .map((h) => ({ fiscalYear: h.fiscalYear, amount: h.amount, month: monthNameOf(h.closingDate) }))
      .sort((a, b) => (b.fiscalYear || "").localeCompare(a.fiscalYear || ""));
    return { ...r, history };
  });
}

// Short display label for whichever FY(s) are currently selected —
// "All Years" when nothing's selected, "FY 2026-2027" for one, or
// "FY 2025-2026, 2026-2027" when several are combined.
function fyLabel(fys) {
  return fys === "ALL" || !fys || fys.length === 0 ? "All Years" : `FY ${fys.join(", ")}`;
}

// `category` (optional): "rhapsody" | "igcc" shows this same dashboard for
// that Category of Donation's deals (the "Other Dashboards" page); without it
// it's the normal NSNOP dashboard.
//
// `hideFilters` removes the "No filters applied" bar and the Type / Platform
// pills at the top. `afterFiscalYear` (a React node) replaces everything below
// the "Closed donors by Fiscal Year" cards — the Month-wise table, the Donor
// Type cards and the Donor History table — with that content (the Rhapsody
// dashboard uses it for its cards). `showTotalConversion={false}` drops the
// "Total Conversion FY 2022-2027" card and shows the FY 2026-2027 card first,
// then the Pipeline 2026-2027 card. `showTopCards={false}` drops that whole row of
// cards (nothing between the filters and "Closed donors by Fiscal Year").
export default function CRMOverview({ category = null, hideFilters = false, afterFiscalYear = null, showTotalConversion = true, showTopCards = true } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [modalMonth, setModalMonth] = useState(null);
  const [modalDonor, setModalDonor] = useState(null);
  // Generic donor-list popup for every OTHER donor count on this page
  // (KPI cards, FY cards, Donor Type cards) — the Month-wise table's
  // count keeps its own modalMonth/monthDonors path above since that
  // one already worked before this was added.
  const [drilldown, setDrilldown] = useState(null); // { title, rows } | null
  const openDrilldown = (title, rows) => setDrilldown({ title, rows });

  const [typeOptions, setTypeOptions] = useState([]);
  const [selectedTypes, setSelectedTypes] = useState(null);
  const [platformOptions, setPlatformOptions] = useState([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState(null);

  // Donor Remarks = the Bigin Notes on each donor's company record, keyed
  // by company id. They don't depend on any filter, so they're loaded once.
  // If Bigin can't provide them (e.g. the Zoho token lacks the notes
  // permission) `remarksNote` carries a short message for the table.
  const [remarksById, setRemarksById] = useState({});
  const [remarksNote, setRemarksNote] = useState(null);

  // Donor Calls = the calls logged in Bigin (Activities -> Calls) about each
  // donor's company, keyed by company id. Also loaded once, independent of
  // the filters; `callsNote` carries a message if Bigin couldn't provide them.
  const [callsById, setCallsById] = useState({});
  const [callsNote, setCallsNote] = useState(null);
  const [modalCallsDonor, setModalCallsDonor] = useState(null); // donor whose calls popup is open

  // Donor mobile numbers (Bigin company record + its contacts), keyed by company id — for the Mobile Number column.
  const { phonesById, phonesNote } = useDonorPhones();

  // Multi-select: null means nothing picked (FY side = "every year
  // combined", Donor Type side = "every type"). Clicking a card toggles
  // it in/out of the array; clicking the last remaining one resets back
  // to null rather than leaving an empty array around.
  const [selectedFYs, setSelectedFYs] = useState(null);
  const [selectedDonorTypes, setSelectedDonorTypes] = useState(null);

  const toggleFY = (year) => {
    setSelectedFYs((prev) => {
      const base = prev || [];
      const next = base.includes(year) ? base.filter((y) => y !== year) : [...base, year];
      return next.length === 0 ? null : next;
    });
  };

  const toggleDonorType = (name) => {
    setSelectedDonorTypes((prev) => {
      const base = prev || [];
      const next = base.includes(name) ? base.filter((n) => n !== name) : [...base, name];
      return next.length === 0 ? null : next;
    });
  };

  // The Donor History table below manages its own search/column-filter/
  // sort state internally — this just tracks whether any of THAT is
  // currently active, and holds a ref to it, so the page-level "Clear
  // all filters" bar can reflect and reset it too instead of only
  // knowing about the FY/Type/Platform/Donor-Type selections above.
  const donorTableRef = useRef(null);
  const [tableFiltersActive, setTableFiltersActive] = useState(false);

  const hasActiveFilters =
    selectedFYs != null ||
    selectedDonorTypes != null ||
    selectedTypes != null ||
    selectedPlatforms != null ||
    tableFiltersActive;
  const clearAllFilters = () => {
    setSelectedFYs(null);
    setSelectedDonorTypes(null);
    setSelectedTypes(null);
    setSelectedPlatforms(null);
    donorTableRef.current?.clearFilters();
  };

  useEffect(() => {
    fetch(`/api/crm-analysis/filter-options${category ? `?category=${category}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => {
        setTypeOptions(json.types || []);
        setPlatformOptions(json.platforms || []);
      })
      .catch(() => {});
  }, [category]);

  useEffect(() => {
    fetch("/api/crm-analysis/donor-remarks")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => {
        setRemarksById(json.remarks || {});
        setRemarksNote(json.error || null);
      })
      .catch((e) => setRemarksNote(`Remarks couldn't be loaded (${e.message}).`));
  }, []);

  useEffect(() => {
    fetch("/api/crm-analysis/donor-calls")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((json) => {
        setCallsById(json.calls || {});
        setCallsNote(json.error || null);
      })
      .catch((e) => setCallsNote(`Calls couldn't be loaded (${e.message}).`));
  }, []);

  const toggleType = (value) => {
    setSelectedTypes((prev) => {
      const base = prev == null ? typeOptions : prev;
      const next = base.includes(value) ? base.filter((v) => v !== value) : [...base, value];
      if (next.length === 0) return prev;
      if (next.length === typeOptions.length) return null;
      return next;
    });
  };

  const togglePlatform = (value) => {
    setSelectedPlatforms((prev) => {
      const base = prev == null ? platformOptions : prev;
      const next = base.includes(value) ? base.filter((v) => v !== value) : [...base, value];
      if (next.length === 0) return prev;
      if (next.length === platformOptions.length) return null;
      return next;
    });
  };

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    params.set("fy", selectedFYs && selectedFYs.length > 0 ? selectedFYs.join(",") : "ALL");
    if (selectedTypes != null) params.set("types", selectedTypes.join(","));
    if (selectedPlatforms != null) params.set("platforms", selectedPlatforms.join(","));
    if (selectedDonorTypes && selectedDonorTypes.length > 0) params.set("donorTypes", selectedDonorTypes.join(","));
    if (category) params.set("category", category);
    fetch(`/api/crm-analysis/overview?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedFYs, selectedTypes, selectedPlatforms, selectedDonorTypes, category]);

  const monthDonors = useMemo(() => {
    if (!data || !modalMonth) return [];
    return buildMonthDonors(data.table, modalMonth, data.fy);
  }, [data, modalMonth]);

  // The Donor History table follows the fiscal-year card(s) selected above (and
  // the Donor Type cards / Type / Platform filters, which narrow `data.table`
  // on the server): a donor's row shows only the deals of the selected
  // year(s). With no year card selected it covers every year.
  //
  // Clicking a donor's name still opens their FULL history — every year — so
  // each row carries `fullHistory`, built from all of the donor's deals.
  // Each donor also gets its `remarks` (the Bigin Notes on its company
  // record(s)) and its `calls` (the Bigin calls about it), both newest first.
  const donorHistory = useMemo(() => {
    if (!data) return [];
    const fullByAccount = Object.fromEntries(buildDonorHistory(data.table, null).map((d) => [d.account, d]));
    return buildDonorHistory(data.table, selectedFYs).map((d) => {
      const remarks = d.accountIds.flatMap((id) => remarksById[id] || []);
      remarks.sort((a, b) => String(b.createdTime || "").localeCompare(String(a.createdTime || "")));
      const calls = d.accountIds.flatMap((id) => callsById[id] || []);
      calls.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      const phones = [...new Set(d.accountIds.flatMap((id) => phonesById[id] || []))];
      return { ...d, remarks, calls, phones, fullHistory: fullByAccount[d.account] || d };
    });
  }, [data, selectedFYs, remarksById, callsById, phonesById]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-slate-400 text-sm">
        Loading CRM analysis…
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 text-red-600 text-sm rounded-xl p-4 border border-red-100">
        Couldn't load CRM analysis: {error}
      </div>
    );
  }

  const fy2027 = data.byFiscalYear.find((y) => y.name === "2026-2027") || {
    name: "2026-2027",
    amount: 0,
    donors: 0,
  };
  const otherYears = data.byFiscalYear.filter((y) => y.name !== "2026-2027");

  // The three cards at the top, defined once so they can be shown in either order.
  const totalConversionCard = (
    <KpiCard
      label="Total Conversion FY 2022-2027"
      amount={data.closed.allTime.amount}
      donors={data.closed.allTime.donors}
      accent="emerald"
      active={selectedFYs == null}
      onClick={() => setSelectedFYs(null)}
      onDonorsClick={() =>
        openDrilldown(
          "Total Conversion FY 2022-2027",
          filterRows(data.table, (r) => r.subPipeline !== "Standard Pipeline")
        )
      }
    />
  );
  const pipelineCard = (
    <KpiCard
      label="Pipeline 2026-2027"
      amount={data.pipeline2027Approved.amount}
      donors={data.pipeline2027Approved.donors}
      accent="navy"
      onDonorsClick={() =>
        openDrilldown(
          "Pipeline 2026-2027",
          filterRows(
            data.table,
            (r) => r.subPipeline === "Standard Pipeline" && r.fiscalYear === "2026-2027" && isApprovedOpenPipelineRow(r)
          )
        )
      }
    />
  );
  const fy2027Card = (
    <FYCard
      year={fy2027.name}
      amount={fy2027.amount}
      donors={fy2027.donors}
      active={selectedFYs != null && selectedFYs.includes(fy2027.name)}
      onClick={() => toggleFY(fy2027.name)}
      onDonorsClick={() =>
        openDrilldown(
          `FY ${fy2027.name}`,
          filterRows(data.table, (r) => r.subPipeline !== "Standard Pipeline" && r.fiscalYear === fy2027.name)
        )
      }
    />
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      {!hideFilters && (
      <>
      <ClearFiltersBar
        active={hasActiveFilters}
        onClear={clearAllFilters}
        // emptyText="No filters applied — showing every fiscal year and donor type"
        summary={[
          selectedFYs != null ? `FY ${selectedFYs.join(", ")}` : null,
          selectedDonorTypes != null ? `Donor Type: ${selectedDonorTypes.join(", ")}` : null,
          selectedTypes != null ? `Type: ${selectedTypes.join(", ")}` : null,
          selectedPlatforms != null ? `Platform: ${selectedPlatforms.join(", ")}` : null,
          tableFiltersActive ? "Donor History table filters" : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      />

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 space-y-3">
        <TypeFilterPills label="Type" options={typeOptions} selected={selectedTypes} onToggle={toggleType} />
        <TypeFilterPills label="Platform" options={platformOptions} selected={selectedPlatforms} onToggle={togglePlatform} />
      </div>
      </>
      )}

      {showTopCards && (
      <div className={`grid grid-cols-1 gap-4 ${showTotalConversion ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {showTotalConversion ? (
          <>
            {totalConversionCard}
            {pipelineCard}
            {fy2027Card}
          </>
        ) : (
          <>
            {fy2027Card}
            {pipelineCard}
          </>
        )}
      </div>
      )}

      <div>
        <p className="font-display font-semibold text-navy-900 mb-3 text-sm">Closed donors by Fiscal Year</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {otherYears.map((y) => (
            <FYCard
              key={y.name}
              year={y.name}
              amount={y.amount}
              donors={y.donors}
              active={selectedFYs != null && selectedFYs.includes(y.name)}
              onClick={() => toggleFY(y.name)}
              onDonorsClick={() =>
                openDrilldown(
                  `FY ${y.name}`,
                  filterRows(data.table, (r) => r.subPipeline !== "Standard Pipeline" && r.fiscalYear === y.name)
                )
              }
            />
          ))}
          {otherYears.length === 0 && <p className="text-xs text-slate-400 col-span-full">No data</p>}
        </div>
      </div>

      {afterFiscalYear != null ? (
        afterFiscalYear
      ) : (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 items-start">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="bg-navy-900 text-white px-5 py-3">
            <p className="font-display font-semibold text-sm">
              {selectedFYs == null
                ? "Month-wise (All Fiscal Years, 2022-2027 combined)"
                : `Month-wise (FY ${selectedFYs.join(", ")}) — April to March`}
              {selectedDonorTypes != null ? ` · ${selectedDonorTypes.join(", ")}` : ""}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[500px]">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100">
                  <th className="px-4 py-2 font-semibold">SI.No</th>
                  <th className="px-4 py-2 font-semibold">Month</th>
                  <th className="px-4 py-2 font-semibold text-right">Amount</th>
                  <th className="px-4 py-2 font-semibold text-right">Donors</th>
                </tr>
              </thead>
              <tbody>
                {data.monthWise.map((m, i) => (
                  <tr key={m.name} className={i % 2 === 1 ? "bg-slate-50" : ""}>
                    <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-4 py-2 text-navy-900 font-medium">{m.name}</td>
                    <td className="px-4 py-2 text-right">{moneyCr(m.amount)}</td>
                    <td className="px-4 py-2 text-right">
                      <button
                        onClick={() => m.donors > 0 && setModalMonth(m.name)}
                        disabled={m.donors === 0}
                        className={`font-semibold ${
                          m.donors > 0
                            ? "text-emerald-600 underline hover:text-emerald-700"
                            : "text-slate-300"
                        }`}
                      >
                        {m.donors}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-1">
          <div className="flex items-center justify-between mb-1">
            <p className="font-display font-semibold text-navy-900 text-sm">By Donor Type</p>
            {selectedDonorTypes != null && (
              <button
                type="button"
                onClick={() => setSelectedDonorTypes(null)}
                className="text-xs text-pink-600 font-semibold hover:underline"
              >
                Clear
              </button>
            )}
          </div>
          <p className="text-xs text-slate-400 mb-3">
            {selectedFYs == null ? "Across all fiscal years (2022-2027)" : `FY ${selectedFYs.join(", ")}`}
            {" · click a card to filter"}
          </p>
          <div className="grid grid-cols-2 gap-3">
            {data.byDonorType.map((r) => (
              <MiniStatCard
                key={r.name}
                name={r.name}
                amount={r.amount}
                donors={r.donors}
                active={selectedDonorTypes != null && selectedDonorTypes.includes(r.name)}
                onClick={() => toggleDonorType(r.name)}
                onDonorsClick={() =>
                  openDrilldown(
                    `Donor Type: ${r.name}`,
                    filterRows(
                      data.table,
                      (row) =>
                        row.subPipeline !== "Standard Pipeline" &&
                        row.donorType === r.name &&
                        (selectedFYs == null || selectedFYs.includes(row.fiscalYear))
                    )
                  )
                }
              />
            ))}
            {data.byDonorType.length === 0 && <p className="text-xs text-slate-400 col-span-full">No data</p>}
          </div>
        </div>
      </div>

      <DonorHistoryTable
        ref={donorTableRef}
        donors={donorHistory}
        scopeLabel={fyLabel(selectedFYs)}
        onSelectDonor={(d) => setModalDonor(d.fullHistory || d)}
        onSelectCalls={setModalCallsDonor}
        onFiltersActiveChange={setTableFiltersActive}
        remarksNote={remarksNote}
        callsNote={callsNote}
        phonesNote={phonesNote}
      />
      </>
      )}

      <DonorDrilldownModal
        open={!!modalMonth}
        onClose={() => setModalMonth(null)}
        monthName={modalMonth}
        fy={fyLabel(data.fy)}
        donors={monthDonors}
      />

      <DonorDrilldownModal
        open={!!drilldown}
        onClose={() => setDrilldown(null)}
        title={drilldown?.title}
        donors={drilldown?.rows || []}
      />

      <DonorCallsModal
        open={!!modalCallsDonor}
        onClose={() => setModalCallsDonor(null)}
        donor={modalCallsDonor}
      />

      <DonorHistoryModal
        open={!!modalDonor}
        onClose={() => setModalDonor(null)}
        donor={modalDonor}
      />
    </div>
  );
}