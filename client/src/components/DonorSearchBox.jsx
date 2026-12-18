// Global search box for the donor-count popups. One component + one matcher,
// shared by every popup, so they all search the same way.
//
// rowMatchesSearch(row, query): every word typed must appear somewhere in the
// row — donor, amount (plain digits or 1,00,000 style), donation type,
// platform, SPOC, KAM, stage, category, donor type and the per-FY fields.
// Ids and dates are left out on purpose.

const cache = new WeakMap();

const SEARCH_FIELDS = [
  "account", "amount", "type", "stage", "platform", "spoc", "kam", "donorType", "category",
  "fy1Amount", "fy2Amount", "fy1Type", "fy2Type",
];

function haystackOf(row) {
  let h = cache.get(row);
  if (h !== undefined) return h;
  const parts = [];
  // Only the fields the popup actually shows. Hidden fields (deal name,
  // ids, dates...) are left out, so a search never returns a row whose
  // visible columns don't contain what was typed.
  for (const k of SEARCH_FIELDS) {
    const v = row?.[k];
    if (v == null || v === "" || v === "—") continue;
    if (typeof v === "number") {
      parts.push(String(Math.round(v)), Math.round(v).toLocaleString("en-IN"));
    } else if (typeof v === "string") {
      parts.push(v);
    }
  }
  h = parts.join(" | ").toLowerCase();
  cache.set(row, h);
  return h;
}

export function rowMatchesSearch(row, query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  const h = haystackOf(row);
  // "1,00,000" typed with commas should still hit the plain-digit form
  return q.split(/\s+/).every((w) => h.includes(w) || h.includes(w.replace(/,/g, "")));
}

export default function DonorSearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative w-full">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="text"
        autoFocus
        autoComplete="off"
        data-donor-search
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
        }}
        placeholder={placeholder || "Search donor, SPOC, KAM…"}
        className="w-full rounded-md border border-white/20 bg-white py-1 pl-8 pr-7 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-white focus:ring-2 focus:ring-white/40"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-lg leading-none text-slate-400 hover:text-slate-700"
        >
          ×
        </button>
      )}
    </div>
  );
}
