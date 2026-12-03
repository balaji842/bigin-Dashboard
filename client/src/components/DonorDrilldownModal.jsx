import { useEffect, useMemo, useState } from "react";
import { moneyCr, fullMoney } from "../lib/format.js";
import HeaderFilterMenu, { optionsFor, matchesFilter, makeFilterHandlers } from "./HeaderFilterMenu.jsx";
import { facetOptions } from "../lib/facetOptions.js";
import ColumnSortMenu from "./ColumnSortMenu.jsx";
import ExportButton from "./ExportButton.jsx";
import { downloadCsv } from "../lib/csvExport.js";
import DonorCallsModal from "./DonorCallsModal.jsx";
import MailComposeModal from "./MailComposeModal.jsx";
import { RemarksCell, CallsCell, remarksForExport } from "./DonorExtras.jsx";
import { useDonorExtras } from "../lib/useDonorExtras.js";
import { useStageHistory } from "../lib/useStageHistory.js";
import { daysBetween, fmtDate, stageSinceOf } from "../lib/stageDates.js";
import { CreatedCell } from "./StageDates.jsx";

const DEFAULT_FILTERS = { platform: null, kam: null, spoc: null, type: null, donorType: null, category: null, stageName: null };


// Frozen columns: the "#" column and the Donor name stay in place while
// every other column scrolls sideways underneath them.
const NUM_W = 48;
const CK_W = 48; // the tick-box column (Pipeline popups only)
const DONOR_W = 220;

// A / B / C donor category — calculated from the donor's FY 2025-2026
// total (A above ₹1 Cr, B ₹50 L to ₹1 Cr, C below ₹50 L). "—" = the donor
// gave nothing in that year, so has no category.
const CATEGORY_STYLES = {
  A: "bg-emerald-50 text-emerald-700",
  B: "bg-sky-50 text-sky-700",
  C: "bg-slate-100 text-slate-600",
};
function CategoryBadge({ value }) {
  if (!value || value === "—") return <span className="text-slate-300">—</span>;
  return (
    <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold ${CATEGORY_STYLES[value] || "bg-slate-100 text-slate-600"}`}>
      {value}
    </span>
  );
}

// `title` overrides the monthName+fy combo entirely — lets every donor
// count across the dashboard (KPI cards, FY cards, breakdown-table rows,
// not just the Month-wise table) reuse this same modal with whatever
// heading fits what was clicked.
//
// Platform / KAM / SPOC / Type (Donation Type) / Donor Type each get the
// same multi-select checkbox filter (with Select all / Clear all) used
// everywhere else on the dashboard — donor rows here already carry
// those fields the same way every /crm-analysis/* table does. Donor and
// Amount get the same sort control used on every Donor History table.
//
// Lists of PIPELINE deals (the Pipeline page — rows carry `createdTime` and
// `dealId`) also get a Created column after Amount: the date and how many days
// ago, in red; hover it for the Creation Timeline — every stage the deal has been
// through, with its date. It sorts. The history is loaded from the server when
// the popup opens (useStageHistory). They also get a Stages column right after
// it — the stage each deal is in right now — which can be filtered like KAM or
// Platform.
//
// Each row also shows the donor's Bigin Remarks (Notes) and Calls (loaded
// when the popup opens, matched by the row's `accountId`); clicking a call
// count opens the Calls popup (`onSelectCalls`).
// Tick box in the blue of the design; `indeterminate` shows a dash (some, not all, ticked).
function TickBox({ checked, indeterminate, onChange, label }) {
  const on = checked || indeterminate;
  return (
    <label className="inline-grid cursor-pointer place-items-center align-middle">
      <input type="checkbox" className="peer sr-only" checked={checked} ref={(el) => el && (el.indeterminate = !!indeterminate)} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span className={`grid h-5 w-5 place-items-center rounded-[5px] border-2 transition-colors peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9db8f5] ${on ? "border-[#0b57d0] bg-[#0b57d0]" : "border-[#b6c0d3] bg-white"}`}>
        {checked && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
        {!checked && indeterminate && <span className="block h-0.5 w-2.5 rounded bg-white" />}
      </span>
    </label>
  );
}

const SPOC_BLANK = (v) => !v || v === "Unspecified" || v === "—" || v === "-None-";

function DonorDrilldownModalView({ open, onClose, monthName, fy, title, donors, onSelectCalls }) {
  const { remarksById, callsById } = useDonorExtras(open);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [sortColumn, setSortColumn] = useState(null); // "account" | "amount" | "created" | null
  const [sortDir, setSortDir] = useState(null); // "asc" | "desc" | null
  // dummy setter — this modal has no pagination, but makeFilterHandlers
  // expects one to call after every toggle/select-all/clear-all.
  const [, setPageNoop] = useState(0);
  // "Send mail": tick donors (by deal id), then mail their SPOCs
  const [selected, setSelected] = useState(() => new Set());
  const [composeOpen, setComposeOpen] = useState(false);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!open) {
      setSelected(new Set());
      setComposeOpen(false);
    }
  }, [open]);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const heading = title || `${monthName} ${fy}`;

  // The Category column only appears for lists whose rows carry a
  // category (the FY Comparison donor lists). Every other page's rows
  // have none, so this popup looks exactly as before there. A donor with
  // no category shows as "—", which also makes "—" a pickable filter option.
  const hasCategory = useMemo(() => donors.some((d) => "category" in d), [donors]);
  const hasCreated = useMemo(() => donors.some((d) => d.createdTime), [donors]);
  // Pipeline lists (they carry the deal's stage): a Stages column, the stage each deal is in now.
  const hasStages = useMemo(() => hasCreated && donors.some((d) => d.stage), [donors, hasCreated]);
  // With a Stages column, SPOC sits right after it (Stages, SPOC, Platform, KAM); other popups keep Platform, KAM, SPOC.
  const spocFirst = hasStages;
  // tick boxes only where the rows are pipeline deals we can look up on the server
  const selectable = hasStages && donors.some((d) => d.dealId);
  const ckW = selectable ? CK_W : 0;
  const hasDealIds = useMemo(() => donors.some((d) => d.dealId), [donors]);
  const dealIds = useMemo(() => (hasDealIds ? donors.map((d) => d.dealId).filter(Boolean) : []), [donors, hasDealIds]);
  const stage = useStageHistory(dealIds, open && hasCreated && hasDealIds);
  // The history of one row — or the reason there is none (the whole request failed).
  const historyOf = (d) => stage.byId[d.dealId] || (stage.status === "error" ? { error: stage.error || "Stage history unavailable" } : undefined);
  // Days the deal has been in the stage it is in now (the same number the Creation Timeline
  // shows as "N days so far"); null until the stage history has loaded or when it isn't available.
  const daysInStage = (d) => {
    const since = stageSinceOf({ stage: d.stage, createdTime: d.createdTime }, historyOf(d));
    return since ? daysBetween(since.at) : null;
  };
  const rows = useMemo(
    () => (hasCategory ? donors.map((d) => (d.category ? d : { ...d, category: "—" })) : donors),
    [donors, hasCategory]
  );

  // Fresh filters/sort every time a new drilldown is opened, so a
  // filter left on from the last popup never silently hides everything
  // in this one.
  useEffect(() => {
    if (open) {
      setFilters(DEFAULT_FILTERS);
      setSortColumn(null);
      setSortDir(null);
    }
  }, [open, title]);

  // Each column's list holds only the values in the rows the popup can show —
  // the rows left by the OTHER columns' filters (see lib/facetOptions.js).
  const facets = useMemo(
    () =>
      facetOptions({
        rows,
        fieldOf: {
          platform: "platform",
          kam: "kam",
          spoc: "spoc",
          type: "type",
          donorType: "donorType",
          ...(hasCategory ? { category: "category" } : {}),
          ...(hasStages ? { stageName: "stage" } : {}),
        },
        filters,
        matches: matchesFilter,
        optionsFor,
      }),
    [rows, filters, hasCategory, hasStages]
  );
  const platformOptions = facets.platform;
  const kamOptions = facets.kam;
  const spocOptions = facets.spoc;
  const typeOptions = facets.type;
  const donorTypeOptions = facets.donorType;
  const categoryOptions = facets.category || [];
  const stageOptions = facets.stageName || [];
  const optionsByField = {
    platform: platformOptions,
    kam: kamOptions,
    spoc: spocOptions,
    type: typeOptions,
    donorType: donorTypeOptions,
    category: categoryOptions,
    stageName: stageOptions,
  };
  const { toggleOption, selectAll, clearAll } = makeFilterHandlers(setFilters, setPageNoop, optionsByField);

  const setSortFor = (column) => (dir) => {
    setSortColumn(dir == null ? null : column);
    setSortDir(dir);
  };

  const filtered = useMemo(() => {
    let out = rows.filter(
      (d) =>
        matchesFilter(d.platform, filters.platform) &&
        matchesFilter(d.kam, filters.kam) &&
        matchesFilter(d.spoc, filters.spoc) &&
        matchesFilter(d.type, filters.type) &&
        matchesFilter(d.donorType, filters.donorType) &&
        (!hasCategory || matchesFilter(d.category, filters.category)) &&
        (!hasStages || matchesFilter(d.stage, filters.stageName))
    );
    if (sortColumn && sortDir) {
      // Dates: oldest first = ascending. A deal with no date goes last either way.
      const time = (v) => (v ? Date.parse(v) : NaN);
      const byDate = (x, y) => {
        const a = time(x);
        const b = time(y);
        if (Number.isNaN(a) && Number.isNaN(b)) return 0;
        if (Number.isNaN(a)) return 1;
        if (Number.isNaN(b)) return -1;
        return sortDir === "asc" ? a - b : b - a;
      };
      out = [...out].sort((a, b) => {
        if (sortColumn === "created") return byDate(a.createdTime, b.createdTime);
        if (sortColumn === "amount") {
          return sortDir === "asc" ? (a.amount || 0) - (b.amount || 0) : (b.amount || 0) - (a.amount || 0);
        }
        return sortDir === "asc" ? a.account.localeCompare(b.account) : b.account.localeCompare(a.account);
      });
    }
    return out;
  }, [rows, hasCategory, hasStages, filters, sortColumn, sortDir]);

  // Sums whatever's currently shown, so this updates as the column
  // filters narrow the list — same idea as the donor count next to it.
  const totalAmount = useMemo(() => filtered.reduce((sum, d) => sum + (d.amount || 0), 0), [filtered]);

  const handleExport = () => {
    downloadCsv(
      `${heading.replace(/[^\w\- ]+/g, "").trim() || "donor-list"}.csv`,
      [
        "#",
        "Donor",
        "Amount",
        ...(hasCreated ? ["Created", "Days since created"] : []),
        ...(hasStages ? ["Stages"] : []),
        ...(spocFirst ? ["SPOC", "Platform", "KAM"] : ["Platform", "KAM", "SPOC"]),
        "Donation Type",
        "Donor Type",
        ...(hasCategory ? ["Category"] : []),
        "Remarks",
        "Calls",
      ],
      filtered.map((d, i) => [
        i + 1,
        d.account,
        d.amount,
        ...(hasCreated ? [d.createdTime ? fmtDate(d.createdTime) : "", d.createdTime ? daysBetween(d.createdTime) : ""] : []),
        ...(hasStages ? [d.stage || ""] : []),
        ...(spocFirst ? [d.spoc, d.platform, d.kam] : [d.platform, d.kam, d.spoc]),
        d.type,
        d.donorType,
        ...(hasCategory ? [d.category === "—" ? "" : d.category] : []),
        remarksForExport(remarksById[d.accountId]),
        (callsById[d.accountId] || []).length,
      ])
    );
  };

  // only ticked donors that are in view count (a filter can hide ticked rows)
  const tickable = filtered.filter((d) => d.dealId);
  const selectedRows = tickable.filter((d) => selected.has(d.dealId));
  const allTicked = tickable.length > 0 && selectedRows.length === tickable.length;
  const someTicked = selectedRows.length > 0 && !allTicked;
  const toggleAll = (on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const d of tickable) on ? next.add(d.dealId) : next.delete(d.dealId);
      return next;
    });
  const toggleOne = (id, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      on ? next.add(id) : next.delete(id);
      return next;
    });
  // one mail per SPOC, with only that SPOC's ticked donors
  const mailGroups = (() => {
    const bySpoc = new Map();
    let noSpoc = 0;
    for (const d of selectedRows) {
      if (SPOC_BLANK(d.spoc)) {
        noSpoc += 1;
        continue;
      }
      if (!bySpoc.has(d.spoc)) bySpoc.set(d.spoc, { spoc: d.spoc, dealIds: [], donors: [] });
      const g = bySpoc.get(d.spoc);
      g.dealIds.push(d.dealId);
      g.donors.push(d);
    }
    return { recipients: [...bySpoc.values()], noSpoc };
  })();

  if (!open) return null;

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-lg max-w-5xl w-full max-h-[80vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy-900 text-white px-5 py-3 flex items-center justify-between shrink-0 gap-3">
          <p className="font-display font-semibold text-sm min-w-0">
            {heading} — {moneyCr(totalAmount)} · {filtered.length} donor{filtered.length !== 1 ? "s" : ""}
          </p>
          <div className="flex items-center gap-3 shrink-0">
            {selectable && selectedRows.length > 0 && (
              <button
                type="button"
                data-send-mail
                onClick={() => setComposeOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-white bg-white px-3 py-1.5 text-sm font-semibold text-navy-900 hover:bg-[#e8eefc]"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m3 7 9 6 9-6" />
                </svg>
                Send mail
                <span className="rounded-full bg-navy-900/10 px-1.5 text-xs">{selectedRows.length}</span>
              </button>
            )}
            <ExportButton variant="dark" onClick={handleExport} disabled={filtered.length === 0} />
            <button onClick={onClose} className="text-white/70 hover:text-white text-lg leading-none">
              ×
            </button>
          </div>
        </div>
        <div className="overflow-y-auto flex-1">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 1220 + (hasCategory ? 80 : 0) + (hasCreated ? 150 : 0) + (hasStages ? 210 : 0) + ckW }}>
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-400 border-b border-slate-100 sticky top-0 bg-white">
                {selectable && (
                  <th style={{ position: "sticky", left: 0, width: CK_W, minWidth: CK_W, maxWidth: CK_W }} className="px-4 py-2 bg-white z-20">
                    <TickBox checked={allTicked} indeterminate={someTicked} onChange={toggleAll} label="Select all donors" />
                  </th>
                )}
                <th
                  style={{ position: "sticky", left: ckW, width: NUM_W, minWidth: NUM_W, maxWidth: NUM_W }}
                  className="px-4 py-2 font-semibold bg-white z-20"
                >
                  #
                </th>
                <th
                  style={{
                    position: "sticky",
                    left: ckW + NUM_W,
                    width: DONOR_W,
                    minWidth: DONOR_W,
                    maxWidth: DONOR_W,
                    boxShadow: "inset -1px 0 0 #e2e8f0",
                  }}
                  className="px-4 py-2 font-semibold bg-white z-20"
                >
                  <ColumnSortMenu
                    variant="light"
                    label="Donor"
                    sortDir={sortColumn === "account" ? sortDir : null}
                    onSort={setSortFor("account")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold text-right">
                  <ColumnSortMenu
                    variant="light"
                    label="Amount"
                    sortDir={sortColumn === "amount" ? sortDir : null}
                    onSort={setSortFor("amount")}
                  />
                </th>
                {hasCreated && (
                  <th className="px-4 py-2 font-semibold">
                    <ColumnSortMenu
                      variant="light"
                      label="Created"
                      sortDir={sortColumn === "created" ? sortDir : null}
                      onSort={setSortFor("created")}
                    />
                  </th>
                )}
                {hasStages && (
                  <th className="px-4 py-2 font-semibold">
                    <HeaderFilterMenu
                      variant="light"
                      label="Stages"
                      options={stageOptions}
                      selected={filters.stageName}
                      onToggle={toggleOption("stageName")}
                      onSelectAll={selectAll("stageName")}
                      onClearAll={clearAll("stageName")}
                    />
                  </th>
                )}
                {spocFirst ? (
                  <>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="SPOC"
                    options={spocOptions}
                    selected={filters.spoc}
                    onToggle={toggleOption("spoc")}
                    onSelectAll={selectAll("spoc")}
                    onClearAll={clearAll("spoc")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="Platform"
                    options={platformOptions}
                    selected={filters.platform}
                    onToggle={toggleOption("platform")}
                    onSelectAll={selectAll("platform")}
                    onClearAll={clearAll("platform")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="KAM"
                    options={kamOptions}
                    selected={filters.kam}
                    onToggle={toggleOption("kam")}
                    onSelectAll={selectAll("kam")}
                    onClearAll={clearAll("kam")}
                  />
                </th>
                  </>
                ) : (
                  <>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="Platform"
                    options={platformOptions}
                    selected={filters.platform}
                    onToggle={toggleOption("platform")}
                    onSelectAll={selectAll("platform")}
                    onClearAll={clearAll("platform")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="KAM"
                    options={kamOptions}
                    selected={filters.kam}
                    onToggle={toggleOption("kam")}
                    onSelectAll={selectAll("kam")}
                    onClearAll={clearAll("kam")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="SPOC"
                    options={spocOptions}
                    selected={filters.spoc}
                    onToggle={toggleOption("spoc")}
                    onSelectAll={selectAll("spoc")}
                    onClearAll={clearAll("spoc")}
                  />
                </th>
                  </>
                )}
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="Donation Type"
                    options={typeOptions}
                    selected={filters.type}
                    onToggle={toggleOption("type")}
                    onSelectAll={selectAll("type")}
                    onClearAll={clearAll("type")}
                  />
                </th>
                <th className="px-4 py-2 font-semibold">
                  <HeaderFilterMenu
                    variant="light"
                    label="Donor Type"
                    options={donorTypeOptions}
                    selected={filters.donorType}
                    onToggle={toggleOption("donorType")}
                    onSelectAll={selectAll("donorType")}
                    onClearAll={clearAll("donorType")}
                  />
                </th>
                {hasCategory && (
                  <th className="px-4 py-2 font-semibold">
                    <HeaderFilterMenu
                      variant="light"
                      label="Category"
                      options={categoryOptions}
                      selected={filters.category}
                      onToggle={toggleOption("category")}
                      onSelectAll={selectAll("category")}
                      onClearAll={clearAll("category")}
                    />
                  </th>
                )}
                <th className="px-4 py-2 font-semibold">Remarks</th>
                <th className="px-4 py-2 font-semibold text-center">Calls</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d, i) => {
                const ticked = !!d.dealId && selected.has(d.dealId);
                const rowBg = ticked ? "bg-[#e8efff]" : i % 2 === 1 ? "bg-slate-50" : "bg-white";
                return (
                <tr key={i} data-ticked={ticked ? "true" : undefined} className={ticked ? "bg-[#e8efff]" : i % 2 === 1 ? "bg-slate-50" : ""}>
                  {selectable && (
                    <td style={{ position: "sticky", left: 0, width: CK_W, minWidth: CK_W, maxWidth: CK_W }} className={`px-4 py-2 z-10 ${rowBg}`}>
                      {d.dealId && <TickBox checked={ticked} onChange={(on) => toggleOne(d.dealId, on)} label={`Select ${d.account}`} />}
                    </td>
                  )}
                  <td
                    style={{ position: "sticky", left: ckW, width: NUM_W, minWidth: NUM_W, maxWidth: NUM_W }}
                    className={`px-4 py-2 text-slate-400 z-10 ${rowBg}`}
                  >
                    {i + 1}
                  </td>
                  <td
                    style={{
                      position: "sticky",
                      left: ckW + NUM_W,
                      width: DONOR_W,
                      minWidth: DONOR_W,
                      maxWidth: DONOR_W,
                      boxShadow: "inset -1px 0 0 #e2e8f0",
                    }}
                    className={`px-4 py-2 font-medium text-navy-900 break-words z-10 ${rowBg}`}
                  >
                    {d.account}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">{fullMoney(d.amount)}</td>
                  {hasCreated && (
                    <td className="px-4 py-2 whitespace-nowrap align-middle">
                      <CreatedCell deal={d} history={historyOf(d)} loading={stage.status === "loading"} />
                    </td>
                  )}
                  {hasStages && (
                    <td className="px-4 py-2 whitespace-nowrap">
                      {d.stage ? `${d.stage}${daysInStage(d) != null ? ` - ${daysInStage(d)} ${daysInStage(d) === 1 ? "day" : "days"}` : ""}` : "—"}
                    </td>
                  )}
                  {(() => {
                    const platformTd = <td className="px-4 py-2 whitespace-nowrap">{d.platform}</td>;
                    const kamTd = <td className="px-4 py-2 whitespace-nowrap">{d.kam}</td>;
                    const spocTd = <td className="px-4 py-2 whitespace-nowrap">{d.spoc || "—"}</td>;
                    return spocFirst ? (
                      <>
                        {spocTd}
                        {platformTd}
                        {kamTd}
                      </>
                    ) : (
                      <>
                        {platformTd}
                        {kamTd}
                        {spocTd}
                      </>
                    );
                  })()}
                  <td className="px-4 py-2 whitespace-nowrap">{d.type || "—"}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{d.donorType || "—"}</td>
                  {hasCategory && (
                    <td className="px-4 py-2 whitespace-nowrap">
                      <CategoryBadge value={d.category} />
                    </td>
                  )}
                  <td className="px-4 py-2 align-middle">
                    <RemarksCell notes={remarksById[d.accountId]} />
                  </td>
                  <td className="px-4 py-2 text-center whitespace-nowrap align-middle">
                    <CallsCell
                      calls={callsById[d.accountId]}
                      onOpen={() => onSelectCalls?.({ account: d.account, calls: callsById[d.accountId] || [] })}
                    />
                  </td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={10 + (hasCategory ? 1 : 0) + (hasCreated ? 1 : 0) + (hasStages ? 1 : 0) + (selectable ? 1 : 0)} className="px-4 py-6 text-center text-slate-400 text-xs">
                    No donors found for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      </div>
    </div>
    {selectable && (
      <MailComposeModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        recipients={mailGroups.recipients}
        skipped={mailGroups.noSpoc}
        onSent={({ sent }) => {
          setSelected(new Set());
          setToast(`Mail sent to ${sent} SPOC${sent === 1 ? "" : "s"}`);
        }}
      />
    )}
    {toast && (
      <div role="status" className="fixed bottom-7 left-1/2 z-[80] -translate-x-1/2 rounded-lg bg-[#202124] px-5 py-3 text-sm text-white shadow-lg">
        {toast}
      </div>
    )}
    </>
  );
}

// The popup plus the Calls popup that opens from a donor's call count. The
// Calls popup sits NEXT TO the donor list (not inside it) so closing it
// doesn't also close the list underneath.
export default function DonorDrilldownModal(props) {
  const [callsDonor, setCallsDonor] = useState(null); // { account, calls } | null
  return (
    <>
      <DonorDrilldownModalView {...props} onSelectCalls={setCallsDonor} />
      <DonorCallsModal open={!!callsDonor} onClose={() => setCallsDonor(null)} donor={callsDonor} />
    </>
  );
}