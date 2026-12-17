import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// The donor's name in Donor History. Hover it (or focus / tap it) for the company's full
// activity across the financial years: every change made in Bigin (e.g. "SPOC: Divya →
// Mubithaa"), when the company was created, related records and notes — newest first,
// grouped by financial year. Click still opens the donor's history.

const SHOW_ACTIVITY_POPUP = false;
const CARD_W = 400;
const cache = new Map(); // ids -> { at, data }
const FRESH_MS = 60 * 1000;

const fyOf = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return "Earlier";
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `FY ${y}-${String(y + 1).slice(2)}`;
};
const when = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
};

const DOT = { change: "bg-indigo-500", created: "bg-emerald-500", note: "bg-amber-500", related: "bg-violet-500", deleted: "bg-rose-500", other: "bg-slate-400" };

function Card({ donor, state, anchor, onEnter, onLeave }) {
  const left = Math.min(Math.max(8, anchor.left), Math.max(8, window.innerWidth - CARD_W - 8));
  const spaceBelow = window.innerHeight - anchor.bottom;
  const below = spaceBelow >= 300 || spaceBelow >= anchor.top;
  const maxHeight = Math.max(200, Math.min(560, (below ? spaceBelow : anchor.top) - 16));
  const placement = below ? { top: anchor.bottom + 6 } : { bottom: window.innerHeight - anchor.top + 6 };
  const events = state.data?.events || [];

  // group by financial year, keeping the newest-first order
  const groups = [];
  for (const e of events) {
    const fy = e.at ? fyOf(e.at) : "Earlier";
    let g = groups[groups.length - 1];
    if (!g || g.fy !== fy) groups.push((g = { fy, items: [] }));
    g.items.push(e);
  }

  return createPortal(
    <div
      role="tooltip"
      style={{ position: "fixed", left, width: CARD_W, maxHeight, zIndex: 80, ...placement }}
      className="overflow-y-auto rounded-xl border border-slate-200 bg-white text-sm shadow-2xl"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div className="sticky top-0 border-b border-slate-100 bg-white px-4 pb-2 pt-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Company activity</p>
        <p className="font-semibold leading-snug text-navy-900">{donor.account}</p>
      </div>
      <div className="px-4 py-3">
        {state.status === "loading" && <p className="text-xs text-slate-400">Loading the activity…</p>}
        {state.status === "error" && <p className="text-xs text-red-500">{state.error}</p>}
        {state.status === "ready" && events.length === 0 && (
          <p className="text-xs text-slate-500">
            No activity found for this company.
          </p>
        )}
        {groups.map((g) => (
          <div key={g.fy} className="mb-3 last:mb-0">
            <p className="mb-2 inline-block rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-600">{g.fy}</p>
            <ol>
              {g.items.map((e, i) => {
                const last = i === g.items.length - 1;
                return (
                  <li key={`${e.at}-${i}`} className={`relative flex gap-3 ${last ? "" : "pb-3"}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[e.kind] || DOT.other}`} />
                    {!last && <span className="absolute left-[3px] top-4 h-full w-px bg-slate-200" aria-hidden="true" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-slate-400">
                        {when(e.at)}
                        {e.by ? ` · ${e.by}` : ""}
                      </p>
                      <p className="text-[13px] font-medium leading-snug text-navy-900">{e.title}</p>
                      {e.changes?.map((c, k) => (
                        <p key={k} className="mt-0.5 text-xs leading-snug text-slate-600">
                          <span className="font-semibold text-slate-700">{c.field}:</span>{" "}
                          {c.from ? <span className="text-red-500 line-through decoration-red-300">{c.from}</span> : <span className="text-slate-400">(empty)</span>}
                          {" → "}
                          {c.to ? <span className="font-semibold text-emerald-600">{c.to}</span> : <span className="text-slate-400">(empty)</span>}
                        </p>
                      ))}
                      {e.text && <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-snug text-slate-600">{e.text}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
        {state.status === "ready" && state.data?.notice && (
          <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] leading-snug text-slate-400">{state.data.notice}</p>
        )}
      </div>
    </div>,
    document.body
  );
}

export default function CompanyActivityName({ donor, onClick }) {
  const [anchor, setAnchor] = useState(null);
  const [state, setState] = useState({ status: "idle" });
  const trigger = useRef(null);
  const timer = useRef(null);
  const openTimer = useRef(null);
  const ids = (donor.accountIds || []).join(",");

  const load = () => {
    if (!ids) return setState({ status: "ready", data: { events: [] } });
    const hit = cache.get(ids);
    if (hit && Date.now() - hit.at < FRESH_MS) return setState({ status: "ready", data: hit.data });
    setState({ status: "loading" });
    fetch(`/api/crm-analysis/company-activity?ids=${encodeURIComponent(ids)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Server answered ${r.status}`);
        cache.set(ids, { at: Date.now(), data: j });
        setState({ status: "ready", data: j });
      })
      .catch((err) => setState({ status: "error", error: err.message }));
  };

  const open = () => {
    if (!SHOW_ACTIVITY_POPUP) return;
    window.clearTimeout(timer.current);
    if (anchor) return;
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => {
      if (trigger.current) {
        setAnchor(trigger.current.getBoundingClientRect());
        load();
      }
    }, 250); // a short pause, so sweeping the mouse down the table doesn't open every card
  };
  const close = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAnchor(null), 150);
  };
  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(openTimer.current); }, []);

  useEffect(() => {
    if (!anchor) return undefined;
    const dismiss = () => setAnchor(null);
    const onKey = (e) => e.key === "Escape" && dismiss();
    const onScroll = (e) => {
      if (e.target instanceof Element && e.target.closest('[role="tooltip"]')) return;
      dismiss();
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={onClick}
        onMouseEnter={open}
        onMouseLeave={close}
        onFocus={open}
        onBlur={close}
        className="font-medium text-navy-900 hover:text-pink-600 hover:underline text-left"
      >
        {donor.account}
      </button>
      {anchor && <Card donor={donor} state={state} anchor={anchor} onEnter={() => window.clearTimeout(timer.current)} onLeave={close} />}
    </>
  );
}