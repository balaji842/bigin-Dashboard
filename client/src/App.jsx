import { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar.jsx";
import CRMOverview from "./components/CRMOverview.jsx";
import { IconMenu } from "./components/icons.jsx";
import { api } from "./api.js";
import ClosedDealsModule from "./components/ClosedDealsModule.jsx";
import StandardPipelineModule from "./components/StandardPipelineModule.jsx";
import FYComparisonModule from "./components/FYComparisonModule.jsx";
import EngagementStatusModule from "./components/EngagementStatusModule.jsx";
import OverallComparisonModule from "./components/OverallComparisonModule.jsx";
import CERDashboardModule from "./components/CERDashboardModule.jsx";
import OtherDashboardsModule from "./components/OtherDashboardsModule.jsx";
import LoginGate, { isUnlocked } from "./components/LoginGate.jsx";
import MeetingsModule from "./components/MeetingsModule.jsx";
import DailyUpdatesModule from "./components/DailyUpdatesModule.jsx";
import AIChatbot from "./components/AIChatbot.jsx";

const PAGE_TITLES = {
  "closed-donors": {
    title: "FY 2026–27 Conversion",
    sub: "",
  },
  "standard-pipeline": {
  title: "FY 2026–27 Pipeline",
  sub: "",
},
  "fy-comparison": {
    title: "FY 2025-26 vs FY 2026-27",
    // sub: "Side-by-side comparison of closed donors and standard pipeline across both fiscal years.",
  },
  "engagement-status": {
    title: "Engagement Status",
    // sub: "Donor-wise retention comparison: who gave in FY 2025-26, and whether they're still engaged in FY 2026-27.",
  },
  "overall-comparison": {
    title: "Overall Comparison",
    // sub: "Every donor across all financial years: amounts and conversion months by year, with a category based on their cumulative total.",
  },
  "crm-overview": {
    title: "CRM Analysis · Overview",
    // sub: "Closed donors, standard pipeline, and donor breakdowns pulled fresh from Bigin.",
  },
  "cer-dashboard": {
    title: "CER Dashboard",
    sub: "Track and manage Corporate and Individual donations for education and community development.",
  },
  "daily-updates": {
    title: "Daily Updates",
    sub: "",
  },
     meetings: {
    title: "Meetings",
    sub: "Collector, department and donor meetings and school visits logged in Bigin (Activities → Events).",
  },
     "other-dashboards": {
     title: "Other Dashboards",
     sub: "Dashboards for the Rhapsody and IGCC donation categories, which are not part of the NSNOP numbers on the other pages.",
   },
};

// Page id -> address-bar path. Paths are matched without caring about
// upper/lower case, so /Overview and /overview both work.
const PAGE_PATHS = {
  "crm-overview": "/overview",
  "closed-donors": "/conversion",
  "standard-pipeline": "/pipeline",
  "fy-comparison": "/comparison",
  "engagement-status": "/engagementstatus",
  "overall-comparison": "/overallcomparison",
  "cer-dashboard": "/cerdashboard",
  "other-dashboards": "/otherdashboards",
  meetings: "/meetings",
  "daily-updates": "/dailyupdates",
};

function pageFromPath(pathname) {
  const clean = (pathname || "/").toLowerCase().replace(/\/+$/, "") || "/";
  const hit = Object.entries(PAGE_PATHS).find(([, p]) => p === clean);
  return hit ? hit[0] : "crm-overview"; // "/" or unknown path -> Overview
}

export default function App() {
  // Opening the site does NOT force a re-download from Zoho any more —
  // each page just asks the server for its data, and the server answers
  // from its in-memory copy (see server/src/lib/pipelinesCache.js). Only
  // the "Refresh live data" button forces a fresh pull.
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(() => new Date().toLocaleTimeString());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // desktop: the sidebar can be hidden with the three-line button (remembered)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("sidebarCollapsed") === "1"; } catch { return false; }
  });
  const setCollapsedSaved = (v) => {
    setCollapsed(v);
    try { localStorage.setItem("sidebarCollapsed", v ? "1" : "0"); } catch { /* not important */ }
  };
  const [activePage, setActivePage] = useState(() => pageFromPath(window.location.pathname));
  const [unlocked, setUnlocked] = useState(isUnlocked());

  // keep the address bar in step with the page, and follow Back / Forward
  const goToPage = (page) => {
    setActivePage(page);
    const path = PAGE_PATHS[page] || "/overview";
    if (window.location.pathname.toLowerCase() !== path) {
      window.history.pushState({}, "", path);
    }
  };

  useEffect(() => {
    // tidy "/" or an unknown path to the real page URL (no extra history entry)
    const path = PAGE_PATHS[pageFromPath(window.location.pathname)];
    if (window.location.pathname.toLowerCase() !== path) {
      window.history.replaceState({}, "", path);
    }
    const onPop = () => setActivePage(pageFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshData = () => {
    setLoading(true);
    setError(null);
    api
      .refreshPipelines()
      .then(() => {
        setLastUpdated(new Date().toLocaleTimeString());
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  const pageInfo = PAGE_TITLES[activePage] || PAGE_TITLES["crm-overview"];

  return (
    <div className="flex min-h-screen bg-slate-50">
      {!unlocked && <LoginGate onUnlock={() => setUnlocked(true)} />}
      <div className={`flex w-full ${!unlocked ? "blur-sm pointer-events-none select-none" : ""}`}>
      <Sidebar
        lastUpdated={lastUpdated}
        onRefresh={refreshData}
        loading={loading}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        collapsed={collapsed}
        onCollapse={() => setCollapsedSaved(true)}
        activePage={activePage}
        onNavigate={(page) => {
          goToPage(page);
          setSidebarOpen(false);
        }}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <div className={`${collapsed ? "" : "md:hidden"} flex items-center gap-3 px-4 py-3 border-b border-slate-200 bg-white`}>
          <button
            onClick={() => (window.matchMedia("(min-width: 768px)").matches ? setCollapsedSaved(false) : setSidebarOpen(true))}
            className="text-navy-900 p-1.5 -ml-1.5"
            aria-label="Open menu"
          >
            <IconMenu className="w-5 h-5" />
          </button>
          <p className="font-display font-bold text-navy-900">
            Bigin<span className="text-pink-500">.</span>Analysis
          </p>
        </div>

        <main className="flex-1 p-4 sm:p-6 md:p-8 max-w-6xl mx-auto w-full">
          <header className="mb-5 sm:mb-6 hidden md:block">
            <h1 className="font-display text-2xl font-bold text-navy-900">{pageInfo.title}</h1>
            {pageInfo.sub && <p className="text-sm text-slate-500">{pageInfo.sub}</p>}
          </header>

          {activePage === "crm-overview" && <CRMOverview />}
          {activePage === "standard-pipeline" && <StandardPipelineModule />}
          {activePage === "fy-comparison" && <FYComparisonModule />}
          {activePage === "engagement-status" && <EngagementStatusModule />}
          {activePage === "overall-comparison" && <OverallComparisonModule />}
          {activePage === "closed-donors" && <ClosedDealsModule />}
          {activePage === "cer-dashboard" && <CERDashboardModule />}
          {activePage === "other-dashboards" && <OtherDashboardsModule />}
          {activePage === "meetings" && <MeetingsModule />}
          {activePage === "daily-updates" && <DailyUpdatesModule />}
        </main>

        <footer className="border-t border-slate-200 px-4 sm:px-6 md:px-8 py-3 max-w-6xl mx-auto w-full flex flex-col sm:flex-row gap-1 sm:gap-0 items-start sm:items-center justify-between text-xs text-slate-400">
          <span>
            {lastUpdated ? `Last updated: ${lastUpdated}` : "Not yet loaded"}
          </span>

          <span>NSNOP Bigin Analysis Dashboard</span>
        </footer>
      </div>
      </div>

      {unlocked && <AIChatbot />}

    </div>
  );
}