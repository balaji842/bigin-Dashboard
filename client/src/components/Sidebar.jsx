import { IconMenu, IconChartBars, IconDot, IconX, IconRefresh, IconTarget, IconWallet, IconTrendingUp, IconCalendar, IconCheckCircle } from "./icons.jsx";
const NAV_ITEMS = [
  //{ id: "bigin-overview", label: "Bigin Overview", ready: true },
  { id: "crm-overview", label: "Overview", ready: true, icon: IconTarget },
  { id: "closed-donors", label: "Conversion", ready: true, icon: IconWallet },
  { id: "standard-pipeline", label: "Pipeline", ready: true, icon: IconTrendingUp },
  { id: "fy-comparison", label: "Comparison 2025-26 & 2026-27", ready: true, icon: IconCalendar },
    { id: "engagement-status", label: "Engagement Status 2025-26 & 2026-27", ready: true, icon: IconCheckCircle },
  { id: "overall-comparison", label: "Overall Comparison", ready: true, icon: IconChartBars },
  { id: "cer-dashboard", label: "CER Dashboard", ready: true, icon: IconDonation },
     { id: "other-dashboards", label: "Other Dashboards", ready: true, icon: IconGrid },
  { id: "meetings", label: "Meetings", ready: true, icon: IconMeetings },
  { id: "daily-updates", label: "Daily Updates", ready: true, icon: IconNews },

];
   function IconGrid(props) {
     return (
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={props.className}>
         <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
         <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
         <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
         <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
       </svg>
     );
   }
   // an icon for the CER Dashboard (a hand holding a heart)
   function IconDonation(props) {
     return (
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
         <path d="M12 12.5s-3.8-2.3-3.8-4.9A2.1 2.1 0 0112 6.5a2.1 2.1 0 013.8 1.1c0 2.6-3.8 4.9-3.8 4.9z" />
         <path d="M3 17h3.2l2.6 1.8h5.4l5.3-2.6a1.3 1.3 0 00-1.2-2.3L15 15" />
       </svg>
     );
   }
// an icon for the Meetings page (two people)
function IconMeetings(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.500 2 5.500 5" />
      <circle cx="17" cy="9" r="2.3" />
      <path d="M16.500 14.200c2.300 0 4 1.500 4 3.800" />
    </svg>
  );
}
// an icon for the Daily Updates page (a newspaper)
function IconNews(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  );
}
export default function Sidebar({ lastUpdated, onRefresh, loading, open, onClose, activePage, onNavigate, collapsed, onCollapse }) {
  return (
    <>
      {open && (
        <div className="fixed inset-0 bg-black/40 z-30 md:hidden" onClick={onClose} />
      )}

      <aside
        className={`fixed md:sticky inset-y-0 left-0 md:top-0 z-40 w-64 shrink-0 text-white flex flex-col h-screen overflow-y-auto
          bg-gradient-to-b from-indigo-950 via-[#241a52] to-violet-900
          transform transition-transform duration-200
          ${open ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 ${collapsed ? "md:hidden" : ""}`}
      >
        <div className="px-4 py-6 border-b border-white/10 flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-white flex items-center justify-center shrink-0 shadow-sm shadow-black/20 overflow-hidden">
            <img src="/logo-mbyom.png" alt="mByom logo" className="w-full h-full object-cover" />
          </span>
          <div className="min-w-0">
            <p className="font-display font-bold text-[17px] tracking-tight leading-none whitespace-nowrap">
              CRM<span className="text-pink-400">.</span>Analysis
            </p>
            <p className="text-[10.5px] text-white/40 mt-1 whitespace-nowrap">NSNOP · Live CRM data</p>
          </div>
          <button
            onClick={onCollapse}
            className="ml-auto hidden md:block shrink-0 text-white/60 hover:text-white hover:bg-white/10 rounded-lg p-1 transition-colors"
            aria-label="Hide sidebar"
            title="Hide sidebar"
          >
            <IconMenu className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={onClose}
            className="ml-auto md:hidden text-white/50 hover:text-white p-1"
            aria-label="Close menu"
          >
            <IconX className="w-5 h-5" />
          </button>
        </div>

        <nav className="px-4 py-6 space-y-1">
          <p className="text-xs uppercase tracking-wide text-white/30 font-semibold mb-2 px-2">
            Dashboard
          </p>
          {NAV_ITEMS.map((item) => {
            const isActive = activePage === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                disabled={!item.ready}
                onClick={() => item.ready && onNavigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium text-left transition-colors
                  ${
                    isActive
                      ? "bg-gradient-to-r from-indigo-600 to-purple-600 shadow-sm shadow-black/20"
                      : item.ready
                      ? "hover:bg-white/5"
                      : "opacity-40 cursor-not-allowed"
                  }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-white" : "text-white/40"}`} />
                <span>{item.label}</span>
                {isActive && (
                  <span className="ml-auto flex items-center gap-1.5 text-[10px] text-emerald-300 font-semibold uppercase tracking-wide">
                    <IconDot className="w-1.5 h-1.5" />
                    Live
                  </span>
                )}
                {!item.ready && (
                  <span className="ml-auto text-[10px] text-white/30 uppercase tracking-wide">Soon</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex-1 px-6 py-2">
          <p className="text-sm text-white/50 leading-relaxed">
          </p>
        </div>

        {/* <div className="px-4 py-5 border-t border-white/10 text-xs text-white/40">
          <button
            onClick={onRefresh}
            disabled={loading}
            className="w-full mb-2 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-purple-500 hover:from-pink-400 hover:to-purple-400 disabled:opacity-50 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm shadow-black/20"
          >
            <IconRefresh className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            {loading ? "Refreshing…" : "Refresh live data"}
          </button>
          {lastUpdated && <p>Last pulled: {lastUpdated}</p>}
        </div> */}
      </aside>
    </>
  );
}