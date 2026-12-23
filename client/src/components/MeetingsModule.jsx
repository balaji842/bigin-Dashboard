import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { downloadCsv } from "../lib/csvExport.js";
import ExportButton from "./ExportButton.jsx";

// The Meetings page: Bigin Events (Activities -> Events) grouped by their
// "Meeting Update Tracker" — one tab per Bigin view. Data comes from
// /api/crm-analysis/meetings and is re-read every 30 seconds.
const TAB_STYLE = {
  "Collector Meetings": "from-indigo-600 to-blue-600",
  "Department Meetings": "from-violet-600 to-purple-600",
  "Donor Meetings": "from-emerald-600 to-teal-600",
  "School Visits": "from-amber-500 to-orange-500",
  "Grants": "from-rose-500 to-pink-600",
  "Internal Meetings": "from-slate-600 to-slate-800",
  "Follow ups": "from-cyan-500 to-sky-600",
};
const FOLLOW = "Follow ups";

const pad = (n) => String(n).padStart(2, "0");
function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const day = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  return `${day}, ${time}`;
}

// ------------------------------------------------------------------ date range (same filter as Daily Updates)
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (key, n) => {
  const d = new Date(`${key}T00:00:00`);
  d.setDate(d.getDate() + n);
  return keyOf(d);
};
const fmtDate = (key) => `${key.slice(8, 10)} ${MONTH_SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const dayKey = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "unknown" : keyOf(d);
};
function boundsOf(range) {
  const today = keyOf(new Date());
  switch (range.key) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "custom":
      return { from: range.from, to: range.to };
    default:
      return null; // all time
  }
}
const inBounds = (m, b) => {
  if (!b) return true;
  const k = dayKey(m.start);
  return k !== "unknown" && k >= b.from && k <= b.to;
};

const sv = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" };
const IconCalendar = (p) => (
  <svg {...sv} className={p.className}>
    <rect x="4" y="5" width="16" height="15" rx="2" />
    <path d="M4 10h16M9 3v4M15 3v4" />
  </svg>
);
const IconChevron = (p) => (
  <svg {...sv} className={p.className}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

function DateRangePicker({ range, label, presets, onChange }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] text-navy-900 shadow-sm hover:border-slate-300"
      >
        <IconCalendar className="w-4 h-4 text-slate-600" />
        <span className="font-medium">{label}</span>
        <IconChevron className="w-3.5 h-3.5 text-slate-500" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
          {presets.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                onChange({ key: p.key });
                setOpen(false);
              }}
              className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50 ${range.key === p.key ? "bg-indigo-50 font-semibold text-indigo-700" : "text-navy-900"}`}
            >
              <span className="block">{p.label}</span>
              {p.sub && <span className="block text-xs text-slate-400">{p.sub}</span>}
            </button>
          ))}
          <div className="mt-1 border-t border-slate-100 px-3 pt-3 pb-2 space-y-2">
            <p className="text-xs font-semibold text-slate-500">Custom range</p>
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">From</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <label className="block">
              <span className="block text-[11px] text-slate-400 mb-1">To</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <button
              type="button"
              disabled={!from || !to || from > to}
              onClick={() => {
                onChange({ key: "custom", from, to });
                setOpen(false);
              }}
              className="w-full rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const statusOf = (m) => {
  const end = new Date(m.end || m.start || 0).getTime();
  return end && end < Date.now() ? "Completed" : "Upcoming";
};

// A table cell that shows at most two lines of text (with "..." after them) and
// opens the full text in a popup while the mouse is over it.
function ClampCell({ text, bold = false }) {
  const ref = useRef(null);
  const timer = useRef(null);
  const [pos, setPos] = useState(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!text) return <span className="text-slate-300">—</span>;
  // The popup stays open while the mouse is on the text OR on the popup itself
  // (so it can be scrolled); it closes a moment after the mouse leaves both.
  const keep = () => clearTimeout(timer.current);
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), 150);
  };
  const show = () => {
    keep();
    const el = ref.current;
    if (!el || el.scrollHeight <= el.clientHeight + 1) return; // fits in two lines, nothing hidden
    const r = el.getBoundingClientRect();
    const width = 420;
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    const below = r.bottom + 8;
    setPos({ left, width, top: below, bottom: null, flip: below + 240 > window.innerHeight, rTop: r.top });
  };
  return (
    <>
      <div
        ref={ref}
        onMouseEnter={show}
        onMouseLeave={hide}
        className={`whitespace-pre-line break-words cursor-default ${bold ? "font-medium text-navy-900" : "text-slate-600"}`}
        style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
      >
        {text}
      </div>
      {pos &&
        createPortal(
          <div
            className="fixed z-[70] rounded-xl border border-slate-200 bg-white p-4 text-sm text-navy-900 shadow-2xl whitespace-pre-line break-words max-h-[60vh] overflow-auto"
            onMouseEnter={keep}
            onMouseLeave={hide}
            style={{ left: pos.left, width: pos.width, ...(pos.flip ? { bottom: window.innerHeight - pos.rTop + 8 } : { top: pos.top }) }}
          >
            {text}
          </div>,
          document.body
        )}
    </>
  );
}

const dash = (v) => (v ? v : <span className="text-slate-300">—</span>);

export default function MeetingsModule() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("Collector Meetings");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [spoc, setSpoc] = useState("All");
  const [refreshing, setRefreshing] = useState(false);
  const [follow, setFollow] = useState({ list: [], error: null });
  // "All time" by default, so upcoming meetings show too; the meeting's start date is what the range is applied to.
  const [range, setRange] = useState({ key: "all" });

  const load = (force = false) => {
    setRefreshing(true);
    fetch(`/api/crm-analysis/meetings${force ? "?refresh=1" : ""}`)
      .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || `HTTP ${r.status}`)))))
      .then((j) => {
        setData(j);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setRefreshing(false));
  };
  useEffect(() => {
    load();
    const t = setInterval(() => !document.hidden && load(), 30000);
    return () => clearInterval(t);
  }, []);
  // Follow ups come from Bigin notes titled "Followup - dd/mm/yyyy"; checked every 15 s.
  const loadFollow = () =>
    fetch("/api/crm-analysis/follow-ups")
      .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error || `HTTP ${r.status}`)))))
      .then((j) => setFollow({ list: j.followUps || [], error: null }))
      .catch((e) => setFollow((f) => ({ ...f, error: e.message })));
  useEffect(() => {
    loadFollow();
    const t = setInterval(() => !document.hidden && loadFollow(), 15000);
    return () => clearInterval(t);
  }, []);

  const types = [...(data?.types || Object.keys(TAB_STYLE)).filter((t) => t !== FOLLOW), FOLLOW];
  const bounds = useMemo(() => boundsOf(range), [range]);
  const inRange = useMemo(() => (data?.meetings || []).filter((m) => inBounds(m, bounds)), [data, bounds]);
  const today = keyOf(new Date());
  const presets = [
    { key: "today", label: "Today", sub: fmtDate(today) },
    { key: "yesterday", label: "Yesterday", sub: fmtDate(addDays(today, -1)) },
    { key: "7d", label: "Last 7 days", sub: `${fmtDate(addDays(today, -6))} - ${fmtDate(today)}` },
    { key: "30d", label: "Last 30 days", sub: `${fmtDate(addDays(today, -29))} - ${fmtDate(today)}` },
    { key: "all", label: "All time" },
  ];
  const rangeLabel = !bounds ? "All time" : bounds.from === bounds.to ? fmtDate(bounds.from) : `${fmtDate(bounds.from)} - ${fmtDate(bounds.to)}`;
  const counts = useMemo(() => {
    const out = {};
    for (const t of types) out[t] = 0;
    for (const m of inRange) out[m.type] = (out[m.type] || 0) + 1;
    out[FOLLOW] = follow.list.filter((f) => !bounds || (f.followDate >= bounds.from && f.followDate <= bounds.to)).length;
    return out;
  }, [inRange, types, follow, bounds]);

  const inTab = useMemo(() => inRange.filter((m) => m.type === tab), [inRange, tab]);
  const spocOptions = useMemo(() => [...new Set(inTab.flatMap((m) => m.spocs))].sort(), [inTab]);
  useEffect(() => {
    if (spoc !== "All" && !spocOptions.includes(spoc)) setSpoc("All");
  }, [spocOptions, spoc]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inTab.filter((m) => {
      if (status !== "All" && statusOf(m) !== status) return false;
      if (spoc !== "All" && !m.spocs.includes(spoc)) return false;
      if (q && !`${m.title} ${m.venue} ${m.spocs.join(" ")} ${m.agenda} ${m.actionItems}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [inTab, search, status, spoc]);

  const upcoming = inTab.filter((m) => statusOf(m) === "Upcoming").length;

  const handleExport = () =>
    downloadCsv(
      `${tab.toLowerCase().replace(/\s+/g, "-")}.csv`,
      ["Title", "SPOC", "Start", "End", "Status", "Venue", "Agenda", "Action Items", "Document/MoM"],
      rows.map((m) => [
        m.title,
        m.spocs.join(", "),
        fmtDateTime(m.start),
        fmtDateTime(m.end),
        statusOf(m),
        m.venue,
        (m.agenda || "").replace(/\s+/g, " "),
        (m.actionItems || "").replace(/\s+/g, " "),
        m.mom,
      ])
    );

  if (error && !data) {
    return (
      <div className="bg-red-50 text-red-600 text-sm rounded-xl p-4 border border-red-100">
        {error}
        <button type="button" onClick={() => load(true)} className="ml-3 underline font-semibold">
          Try again
        </button>
      </div>
    );
  }
  if (!data) {
    return <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-slate-400 text-sm">Loading meetings…</div>;
  }

  return (
    <div className="space-y-5">
      {/* The four Bigin views as tabs (left) and the date range (right), on one row */}
      <div className="flex flex-wrap items-center gap-1">
        {types.map((t) => {
          const active = t === tab;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`flex items-center gap-1 rounded-lg px-1.5 py-2 text-[11px] font-semibold whitespace-nowrap transition-all ${
                active
                  ? `bg-gradient-to-r ${TAB_STYLE[t] || "from-indigo-600 to-purple-600"} text-white shadow-md`
                  : "bg-white border border-slate-200 text-navy-900 hover:border-slate-300"
              }`}
            >
              {t}
              <span className={`rounded-full px-1 py-0.5 text-[10.5px] leading-none ${active ? "bg-white/25 text-white" : "bg-slate-100 text-slate-600"}`}>
                {counts[t] || 0}
              </span>
            </button>
          );
        })}
        <div className="shrink-0">
          <DateRangePicker range={range} label={rangeLabel} presets={presets} onChange={setRange} />
        </div>
      </div>

      {tab === FOLLOW ? (
        <FollowUpsCard list={follow.list} error={follow.error} bounds={bounds} rangeLabel={rangeLabel} onRefresh={loadFollow} />
      ) : (
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 border-b border-slate-100">
          <div>
            <p className="font-display font-bold text-navy-900 text-lg leading-tight">{tab}</p>
            <p className="text-xs text-slate-400">
              {rows.length} of {inTab.length} {inTab.length === 1 ? "meeting" : "meetings"} · {upcoming} upcoming · {rangeLabel}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, venue, SPOC…"
              className="w-56 text-sm px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400"
            />
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white">
              <option value="All">All status</option>
              <option value="Upcoming">Upcoming</option>
              <option value="Completed">Completed</option>
            </select>
            <select value={spoc} onChange={(e) => setSpoc(e.target.value)} className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white">
              <option value="All">All SPOCs</option>
              {spocOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <ExportButton onClick={handleExport} disabled={rows.length === 0} />
            <button
              type="button"
              onClick={() => load(true)}
              disabled={refreshing}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-navy-900 hover:border-slate-300 disabled:opacity-50"
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="overflow-auto">
          <table className="w-full text-sm min-w-[1400px] table-fixed">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wide">
                <th className="px-5 py-3 font-semibold w-[70px] sticky left-0 z-20 bg-slate-50">SI.No</th>
                <th className="px-5 py-3 font-semibold w-[300px] sticky left-[70px] z-20 bg-slate-50 shadow-[4px_0_6px_-4px_rgba(15,23,42,0.25)]">Title</th>
                <th className="px-5 py-3 font-semibold w-[150px]">SPOC</th>
                <th className="px-5 py-3 font-semibold w-[190px]">Date &amp; Time</th>
                <th className="px-5 py-3 font-semibold w-[120px]">Status</th>
                <th className="px-5 py-3 font-semibold w-[170px]">Venue</th>
                <th className="px-5 py-3 font-semibold w-[340px]">Agenda</th>
                <th className="px-5 py-3 font-semibold w-[340px]">Action Items</th>
                <th className="px-5 py-3 font-semibold w-[160px]">Document / MoM</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => {
                const st = statusOf(m);
                return (
                  <tr key={m.id} className={`align-top ${i % 2 === 1 ? "bg-slate-50" : ""}`}>
                    <td className={`px-5 py-3 text-slate-400 sticky left-0 z-10 ${i % 2 === 1 ? "bg-slate-50" : "bg-white"}`}>{i + 1}</td>
                    <td className={`px-5 py-3 sticky left-[70px] z-10 shadow-[4px_0_6px_-4px_rgba(15,23,42,0.25)] ${i % 2 === 1 ? "bg-slate-50" : "bg-white"}`}><ClampCell text={m.title} bold /></td>
                    <td className="px-5 py-3">
                      {m.spocs.length ? (
                        <div className="flex flex-wrap gap-1">
                          {m.spocs.map((s) => (
                            <span key={s} className="rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold px-2 py-0.5">
                              {s}
                            </span>
                          ))}
                        </div>
                      ) : (
                        dash("")
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600 whitespace-nowrap">
                      {fmtDateTime(m.start)}
                      {m.end && <span className="block text-xs text-slate-400">to {fmtDateTime(m.end)}</span>}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                          st === "Upcoming" ? "bg-sky-50 text-sky-700" : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {st}
                      </span>
                    </td>
                    <td className="px-5 py-3"><ClampCell text={m.venue} /></td>
                    <td className="px-5 py-3"><ClampCell text={m.agenda} /></td>
                    <td className="px-5 py-3"><ClampCell text={m.actionItems} /></td>
                    <td className="px-5 py-3"><ClampCell text={m.mom} /></td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-slate-400 text-sm">
                    No meetings found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Follow ups
const fmtFollow = (key) => (key ? fmtDate(key) : "");
function followStatus(f, today) {
  if (f.completed) return "Completed";
  const key = f.followDate;
  if (key < today) return "Overdue";
  if (key === today) return "Due today";
  return "Upcoming";
}
const FOLLOW_BADGE = { Completed: "bg-emerald-50 text-emerald-700", Overdue: "bg-red-50 text-red-600", "Due today": "bg-amber-50 text-amber-700", Upcoming: "bg-sky-50 text-sky-700" };

function FollowUpsCard({ list, error, bounds, rangeLabel, onRefresh }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [spoc, setSpoc] = useState("All");
  const [source, setSource] = useState("All");
  const today = keyOf(new Date());
  const inRangeList = useMemo(() => list.filter((f) => !bounds || (f.followDate >= bounds.from && f.followDate <= bounds.to)), [list, bounds]);
  const spocs = useMemo(() => [...new Set(inRangeList.map((f) => f.spoc).filter(Boolean))].sort(), [inRangeList]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inRangeList.filter((f) => {
      if (status !== "All" && followStatus(f, today) !== status) return false;
      if (spoc !== "All" && f.spoc !== spoc) return false;
      if (source !== "All" && f.source !== source) return false;
      if (q && !`${f.donor} ${f.remarks} ${f.spoc} ${f.by}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [inRangeList, search, status, spoc, source, today]);
  const overdue = inRangeList.filter((f) => followStatus(f, today) === "Overdue").length;

  const handleExport = () =>
    downloadCsv(
      "follow-ups.csv",
      ["Donor", "SPOC", "Follow-up date", "Status", "Remarks", "Added in", "Added by", "Note created"],
      rows.map((f) => [f.donor, f.spoc, fmtFollow(f.followDate), followStatus(f, today), (f.remarks || "").replace(/\s+/g, " "), f.source, f.by, fmtDateTime(f.createdTime)])
    );

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 border-b border-slate-100">
        <div>
          <p className="font-display font-bold text-navy-900 text-lg leading-tight">Follow ups</p>
          <p className="text-xs text-slate-400">
            {rows.length} of {inRangeList.length} follow ups · {overdue} overdue · {inRangeList.filter((f) => f.completed).length} completed · {rangeLabel} · from notes titled "Followup - dd/mm/yyyy"
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search donor, remarks, SPOC…" className="w-56 text-sm px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-400" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white">
            <option value="All">All status</option>
            <option value="Overdue">Overdue</option>
            <option value="Due today">Due today</option>
            <option value="Upcoming">Upcoming</option>
            <option value="Completed">Completed</option>
          </select>
          <select value={spoc} onChange={(e) => setSpoc(e.target.value)} className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white">
            <option value="All">All SPOCs</option>
            {spocs.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white">
            <option value="All">All modules</option>
            <option value="Company">Company</option>
            <option value="Contacts">Contacts</option>
            <option value="Pipeline">Pipeline</option>
          </select>
          <ExportButton onClick={handleExport} disabled={rows.length === 0} />
          <button type="button" onClick={onRefresh} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-navy-900 hover:border-slate-300">
            Refresh
          </button>
        </div>
      </div>
      {error && <p className="px-5 py-2 text-xs text-red-500 bg-red-50">{error}</p>}
      <div className="overflow-auto">
        <table className="w-full text-sm min-w-[1000px] table-fixed">
          <thead>
            <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wide">
              <th className="px-5 py-3 font-semibold w-[70px]">SI.No</th>
              <th className="px-5 py-3 font-semibold w-[260px]">Donor</th>
              <th className="px-5 py-3 font-semibold w-[140px]">SPOC</th>
              <th className="px-5 py-3 font-semibold w-[150px]">Follow-up date</th>
              <th className="px-5 py-3 font-semibold w-[120px]">Status</th>
              <th className="px-5 py-3 font-semibold w-[360px]">Remarks</th>
              <th className="px-5 py-3 font-semibold w-[120px]">Added in</th>
              <th className="px-5 py-3 font-semibold w-[130px]">Added by</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f, i) => {
              const st = followStatus(f, today);
              return (
                <tr key={f.id} className={`align-top ${i % 2 === 1 ? "bg-slate-50" : ""}`}>
                  <td className="px-5 py-3 text-slate-400">{i + 1}</td>
                  <td className="px-5 py-3"><ClampCell text={f.donor} bold /></td>
                  <td className="px-5 py-3">{dash(f.spoc)}</td>
                  <td className="px-5 py-3 text-slate-600 whitespace-nowrap">{fmtFollow(f.followDate)}</td>
                  <td className="px-5 py-3">
                    <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${FOLLOW_BADGE[st]}`}>{st}</span>
                  </td>
                  <td className="px-5 py-3"><ClampCell text={f.remarks} /></td>
                  <td className="px-5 py-3 text-slate-600">{f.source}</td>
                  <td className="px-5 py-3 text-slate-600">{dash(f.by)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-10 text-center text-slate-400 text-sm">
                  No follow ups found. Add a note titled "Followup-29/12/2026" in Bigin; add "-completed" to the title when done.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}