import { Router } from "express";
import { getPipelines, invalidatePipelinesCache, pipelinesCacheInfo } from "../lib/pipelinesCache.js";
import {
  pick,
  pickNumber,
  isStandardPipeline,
  isClosed,
  uniqueDonorKey,
  groupSummary,
  monthWiseSummary,
  monthWiseFromPicklist,
  monthNameOf,
  mergeBreakdowns,
  totalsFor,
  fiscalMonthIndex,
  ytdTotals,
  buildMonthDonorBreakdown,
  buildEngagementComparison,
  buildTypePlatformBreakdown,
  STANDARD_TYPES,
  isApprovedOpenPipeline,
  isOpenPipelineStage,
  buildDonorCategories,
  donorCategory,
  buildMonthEngagementCounts,
  buildOverallComparison,
  buildDonorRemarks,
  buildDonorCalls,
  buildDonorPhones,
  accountIdOf,
  parseDonationCategoryParam,
  donationCategoryOf,
  isExcludedDonationCategory,
  donationTypeOf,
  donorFieldOf,
} from "../lib/dealHelpers.js";
import { getNotes, invalidateNotesCache } from "../lib/notesCache.js";
import { buildFollowUps } from "../lib/followUps.js";
import { runReminders, startReminderScheduler } from "../lib/followUpReminders.js";
import { runMeetingReminders } from "../lib/meetingReminders.js";
import crypto from "crypto";
import { getCompanyActivity } from "../lib/companyActivity.js";
import { getContactToAccount } from "../lib/contactsCache.js";
import { getEvents } from "../lib/eventsCache.js";
import { getCalls, invalidateCallsCache } from "../lib/callsCache.js";
import { getPhones, invalidatePhonesCache } from "../lib/phonesCache.js";
import { getStageHistories, invalidateStageHistoryCache } from "../lib/stageHistoryCache.js";
import { debugStageHistory } from "../zohoClient.js";
import { getCategoryTargets, setCategoryTarget } from "../lib/categoryTargetsStore.js";
import { getMonthTargets, setMonthTarget, TARGET_TYPES } from "../lib/monthCashTargetsStore.js";
import {
  LIMITS as MAIL_LIMITS,
  mailStatus,
  getSpocEmails,
  saveSpocEmail,
  addressProblem,
  isEmail,
  buildEmail,
  sendViaBrevo,
  dailyAllowance,
  logMail,
} from "../lib/mailer.js";
import { getTargetsFor, getSummedTargetsFor, getAllTargetsForType, setTarget } from "../lib/targetsStore.js";


// Parses a comma-separated query param into a trimmed array, or null if
// the param wasn't supplied at all (meaning "no filter, include everything").
function parseListParam(raw) {
  return raw ? raw.split(",").map((t) => t.trim()).filter(Boolean) : null;
}

// Applies the Type/KAM/SPOC/Platform/Donor Type/Category multi-select
// filters (any of which may be null = not filtering on that field) to a
// list of donors.
//
// Category isn't a CRM field — it's the calculated A/B/C from
// buildDonorCategories (the donor's FY 2025-2026 total), so filtering by
// it needs that map. A donor with no category (gave nothing in the basis
// year) is left out whenever a Category filter is active.
function applyFilters(donors, { types, kams, spocs, platforms, donorTypes, categories }, categoryMap = null) {
  let out = donors;
  if (types && types.length > 0) out = out.filter((d) => types.includes(pick(d, "Type")));
  if (kams && kams.length > 0) out = out.filter((d) => kams.includes(pick(d, "Pipeline_KAM")));
  if (spocs && spocs.length > 0) out = out.filter((d) => spocs.includes(pick(d, "Spoc")));
  if (platforms && platforms.length > 0) out = out.filter((d) => platforms.includes(pick(d, "Platform")));
  if (donorTypes && donorTypes.length > 0) out = out.filter((d) => donorTypes.includes(pick(d, "Type_of_donor")));
  if (categories && categories.length > 0) {
    out = out.filter((d) => {
      const c = donorCategory(categoryMap, uniqueDonorKey(d));
      return c != null && categories.includes(c);
    });
  }
  return out;
}

// The FY Comparison page's filter bar, read off the query string. Any
// filter left out (no query param) means "no restriction" on that field.
function parseFyComparisonFilters(query) {
  return {
    types: parseListParam(query.types),
    kams: parseListParam(query.kams),
    spocs: parseListParam(query.spocs),
    platforms: parseListParam(query.platforms),
    donorTypes: parseListParam(query.donorTypes),
    categories: parseListParam(query.categories),
  };
}

// Platform filter, last year vs this year (FY Comparison page).
//   - P1 / P2 selected: both years are filtered to that platform.
//   - P3 selected: last year's P1, P2 and P3 all count as P3, so last
//     year is NOT narrowed by platform at all (every platform's deals
//     show), while this year is narrowed to the selected platform(s).
// Returns the platform list to apply to LAST YEAR's deals (null = no
// platform filtering). This year always uses the list as selected.
function lastYearPlatforms(platforms) {
  if (!platforms || platforms.length === 0) return null;
  return platforms.includes("P3") ? null : platforms;
}

// The closed / open split and the donor category map only depend on the
// data snapshot, not on the filters — so compute them once per snapshot
// (getPipelines() hands back the same array until the next refresh)
// instead of on every request.
const snapshotViews = new WeakMap();
function datasetViews(donors) {
  let views = snapshotViews.get(donors);
  if (!views) {
    const closed = donors.filter(isClosed);
    views = {
      closed,
      standard: donors.filter(isStandardPipeline),
      categoryMap: buildDonorCategories(closed),
    };
    snapshotViews.set(donors, views);
  }
  return views;
}

const router = Router();

// the built-in 10:00 AM IST timer that mails SPOCs about their follow-ups (see lib/followUpReminders.js)
startReminderScheduler();

// GET /api/crm-analysis/filter-options
// Distinct Type/KAM/SPOC/Platform values across every deal (closed and
// standard pipeline both), for populating the FY Comparison filter pills.
// POST /api/crm-analysis/refresh
// Forces the next data request on ANY /crm-analysis/* route to pull
// fresh from Zoho instead of reusing the cached snapshot — this is what
// the "Refresh live data" button in the sidebar should call. Pre-warms
// the cache immediately (rather than just invalidating and letting the
// next page request pay the cost) so the button's own loading spinner
// reflects the actual Zoho round-trip.
router.post("/crm-analysis/refresh", async (_req, res) => {
  try {
    invalidatePipelinesCache();
    invalidateNotesCache();
    invalidateCallsCache();
    invalidatePhonesCache();
    invalidateStageHistoryCache();
    const donors = await getPipelines({ force: true });
    // Notes refresh in the background — they're optional, so the Refresh
    // button never waits on them and never fails because of them.
    getNotes({ force: true }).catch((err) => console.error("[notes] refresh failed:", err.message));
    getCalls({ force: true }).catch((err) => console.error("[calls] refresh failed:", err.message));
    getPhones({ force: true }).catch((err) => console.error("[phones] refresh failed:", err.message));
    res.json({ ok: true, count: donors.length, ...pipelinesCacheInfo() });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Kept as its own lightweight call so the filter lists stay complete even
// while the person has other filters narrowed down elsewhere in the UI.
// GET /api/crm-analysis/data-scope
//
// Which deals the whole dashboard counts. Only NSNOP deals are kept: deals
// whose Category of Donation is Rhapsody or IGCC are left out of every page.
// This shows, for the data currently loaded, how many deals (and how much
// money) there are per Category of Donation value — split into closed deals
// and open pipeline deals — and which of them were left out. Add
// ?list=pipeline to also list the deals behind the Overview Pipeline card, or
// ?list=blank to list the companies whose open deals have no category.
router.get("/crm-analysis/data-scope", async (req, res) => {
  try {
    await getPipelines();
    const all = await getPipelines({ category: "all" }); // every deal, before the filter

    // How the deals split by Category of Donation, separately for closed
    // deals and for open pipeline deals (a blank category is kept, so a
    // Rhapsody / IGCC deal that was never given a category shows up here
    // as "(blank)" and is NOT left out).
    const byStage = { closedDeals: {}, openPipelineDeals: {} };
    for (const d of all) {
      const group = isStandardPipeline(d) ? byStage.openPipelineDeals : byStage.closedDeals;
      const cat = donationCategoryOf(d) || "(blank)";
      const row = (group[cat] ||= { deals: 0, amount: 0, excluded: isExcludedDonationCategory(d) });
      row.deals += 1;
      row.amount += pickNumber(d, "Amount");
    }

    // The same split by Donation Type (the field the CER Dashboard uses), so it
    // can be compared with Bigin's own filter "Donation Type Is CER" on the
    // Closed Leads tab. fieldLoaded = false means the field didn't come through
    // from Bigin at all.
    const byDonationType = {};
    for (const d of all) {
      const key = donationTypeOf(d) || "(blank)";
      const row = (byDonationType[key] ||= { closedDeals: 0, closedAmount: 0, openDeals: 0, openAmount: 0 });
      if (isStandardPipeline(d)) {
        row.openDeals += 1;
        row.openAmount += pickNumber(d, "Amount");
      } else {
        row.closedDeals += 1;
        row.closedAmount += pickNumber(d, "Amount");
      }
    }
    const out = {
      ...pipelinesCacheInfo(),
      byStage,
      donationType: { fieldLoaded: all.some((d) => d.Donation_Type !== undefined), byDonationType },
      // false = the pipeline's Donor field didn't come through from Bigin (the Donor column is then empty)
      donorField: { loaded: all.some((d) => d.Donor_Field !== undefined), dealsWithAValue: all.filter((d) => donorFieldOf(d)).length },
    };

    // ?list=pipeline -> the deals behind the Overview "Pipeline 2026-2027"
    // card (approved, open, FY 2026-27), biggest first, with the category
    // each one carries — to spot which ones are really Rhapsody / IGCC.
    if (req.query.list === "pipeline") {
      out.pipelineCardDeals = all
        .filter((d) => isStandardPipeline(d) && pick(d, "Fiscal_year", "") === "2026-2027" && isApprovedOpenPipeline(d))
        .map((d) => ({
          deal: pick(d, "Deal_Name"),
          account: pick(d, "Account_Name"),
          categoryOfDonation: donationCategoryOf(d) || "(blank)",
          counted: !isExcludedDonationCategory(d),
          expectedMonth: pick(d, "Expected_Conversion_Month", "(blank)"),
          stage: pick(d, "Stage"),
          amount: pickNumber(d, "Amount"),
          type: pick(d, "Type"),
          platform: pick(d, "Platform"),
          kam: pick(d, "Pipeline_KAM"),
          pipeline: pick(d, "Pipeline"),
          subPipeline: pick(d, "Sub_Pipeline"),
        }))
        .sort((x, y) => y.amount - x.amount);
    }
    // ?list=blank -> every company that has OPEN deals with no Category of
    // Donation and no (Rhapsody) / (IGCC) tag in its name (any fiscal year),
    // biggest first. Like Bigin's own dashboards these are NOT counted as
    // NSNOP, and they appear on no dashboard until the category is filled in
    // on Bigin. Names are as in Bigin.
    if (req.query.list === "blank") {
      const byCompany = {};
      for (const d of all) {
        if (!isStandardPipeline(d) || donationCategoryOf(d)) continue;
        const name = pick(d, "Account_Name");
        const row = (byCompany[name] ||= { company: name, deals: 0, amount: 0, types: new Set(), stages: new Set(), fiscalYears: new Set() });
        row.deals += 1;
        row.amount += pickNumber(d, "Amount");
        row.types.add(pick(d, "Type"));
        row.stages.add(pick(d, "Stage"));
        row.fiscalYears.add(pick(d, "Fiscal_year", ""));
      }
      out.openDealsWithBlankCategory = Object.values(byCompany)
        .map((r) => ({ ...r, types: [...r.types], stages: [...r.stages], fiscalYears: [...r.fiscalYears] }))
        .sort((a, b) => b.amount - a.amount);
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/crm-analysis/filter-options", async (req, res) => {
  try {
    // ?category=rhapsody|igcc -> that category's options (Other Dashboards page)
    const donors = await getPipelines({ category: parseDonationCategoryParam(req.query.category) });
    const distinct = (field) =>
      [...new Set(donors.map((d) => pick(d, field)))].sort((a, b) => a.localeCompare(b));

    res.json({
      types: distinct("Type").filter((v) => v !== "Unspecified"),
      kams: distinct("Pipeline_KAM"),
      spocs: distinct("Spoc"),
      platforms: distinct("Platform"),
      donorTypes: distinct("Type_of_donor"),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});
// GET /api/crm-analysis/overview?fy=2025-2026,2026-2027&types=Cash,Kind&donorTypes=NPO,Corporate
// fy is "ALL" (or omitted) meaning "every fiscal year combined", or a
// comma-separated list of one or more specific fiscal years to combine —
// used by the clickable "Total Conversion FY 2022-2027" card (resets to
// "ALL") and the multi-select FY cards below it.
// donorTypes is a comma-separated list from the "By Donor Type" cards
// (e.g. "NPO,Corporate") — selecting one or more of those cards scopes
// every other card/table on the page to just those donor types, the
// same way the Type pills already do for "Type".
router.get("/crm-analysis/overview", async (req, res) => {
  const rawFy = req.query.fy;
  // null = "ALL" (every fiscal year combined); otherwise an array of the
  // specific fiscal years currently selected.
  const selectedFYs = !rawFy || rawFy === "ALL" ? null : parseListParam(rawFy);
  const selectedTypes = parseListParam(req.query.types);
  const selectedPlatforms = parseListParam(req.query.platforms);
  const selectedDonorTypes = parseListParam(req.query.donorTypes);

  try {
    // ?category=rhapsody|igcc -> the same dashboard for that category's deals
    // (Other Dashboards page); without it, the normal NSNOP data.
    const category = parseDonationCategoryParam(req.query.category);
    const donors = await getPipelines({ category });

    let filtereddonors = donors;
    if (selectedTypes && selectedTypes.length > 0) {
      filtereddonors = filtereddonors.filter((d) => selectedTypes.includes(pick(d, "Type")));
    }
    if (selectedPlatforms && selectedPlatforms.length > 0) {
      filtereddonors = filtereddonors.filter((d) => selectedPlatforms.includes(pick(d, "Platform")));
    }

    const closeddonorsAll = filtereddonors.filter(isClosed);
    const standarddonors = filtereddonors.filter(isStandardPipeline);

    // Two single-dimension views, each respecting only the OTHER
    // dimension's selection — this is what keeps every FY card and every
    // Donor Type card visible and clickable no matter what's currently
    // selected, instead of the active selection collapsing its own
    // card list down to just itself.
    //
    // closedByDonorTypeOnly: respects the donor-type selection, ignores
    // the FY selection — always spans every fiscal year, which is
    // exactly what powers the FY cards (each one's total is scoped by
    // donor type but never by which FY(s) are currently selected).
    const closedByDonorTypeOnly =
      selectedDonorTypes && selectedDonorTypes.length > 0
        ? closeddonorsAll.filter((d) => selectedDonorTypes.includes(pick(d, "Type_of_donor")))
        : closeddonorsAll;

    // closedByFYOnly: respects the FY selection, ignores the donor-type
    // selection — powers the Donor Type cards (each one's total is
    // scoped to the selected FY(s), or every year when "ALL", but never
    // narrowed by which donor type(s) are currently selected).
    const closedByFYOnly =
      selectedFYs && selectedFYs.length > 0
        ? closeddonorsAll.filter((d) => selectedFYs.includes(pick(d, "Fiscal_year", "")))
        : closeddonorsAll;

    // Both dimensions combined — this is the actual current scope: what
    // the KPI totals, Month-wise table, and Donor History table show.
    const closedThisFY =
      selectedFYs && selectedFYs.length > 0
        ? closedByDonorTypeOnly.filter((d) => selectedFYs.includes(pick(d, "Fiscal_year", "")))
        : closedByDonorTypeOnly;

    const filtereddonorsForData =
      selectedDonorTypes && selectedDonorTypes.length > 0
        ? filtereddonors.filter((d) => selectedDonorTypes.includes(pick(d, "Type_of_donor")))
        : filtereddonors;

    // NSNOP: approved by Rajesh and not Lost / On Hold. A Rhapsody / IGCC dashboard
    // has no Rajesh approval, so it counts every open deal that isn't Lost / On Hold.
    const pipelineRule = category ? isOpenPipelineStage : isApprovedOpenPipeline;
    const pipeline2027Approved = standarddonors.filter(
      (d) => pick(d, "Fiscal_year", "") === "2026-2027" && pipelineRule(d)
    );

    res.json({
      fy: selectedFYs && selectedFYs.length > 0 ? selectedFYs : "ALL",
      donorTypes: selectedDonorTypes && selectedDonorTypes.length > 0 ? selectedDonorTypes : null,
      closed: {
        // "allTime" ignores the FY selection by design — it's the basis
        // for the "Total Conversion FY 2022-2027" card, which always
        // means every year, only ever scoped by donor type.
        allTime: totalsFor(closedByDonorTypeOnly),
        thisFY: totalsFor(closedThisFY),
      },
      pipeline2027Approved: totalsFor(pipeline2027Approved),

      // Totals per fiscal year found in the closed donors — powers the
      // clickable FY cards on the Overview page. "Unspecified" (donors
      // with no Fiscal_year set) is dropped since it isn't a real year
      // to click into; sorted chronologically (the "YYYY-YYYY" format
      // sorts correctly as plain strings). Computed from
      // closedByDonorTypeOnly so every FY card stays visible/clickable
      // regardless of which FY(s) are currently selected.
      byFiscalYear: groupSummary(closedByDonorTypeOnly, "Fiscal_year")
        .filter((r) => r.name !== "Unspecified")
        .sort((a, b) => a.name.localeCompare(b.name)),

      // Both of these follow the fully-combined scope (FY selection AND
      // donor-type selection).
      monthWise: monthWiseSummary(closedThisFY, "Closing_Date"),

      // Computed from closedByFYOnly so every Donor Type card stays
      // visible/clickable regardless of which donor type(s) are
      // currently selected.
      byDonorType: groupSummary(closedByFYOnly, "Type_of_donor"),

      // Raw rows for the filterable table at the bottom of the module.
      // Kept lean — just what the table needs to display + filter on.
      table: filtereddonorsForData.map((d) => ({
        dealName: pick(d, "Deal_Name"),
        account: pick(d, "Account_Name"),
        accountId: d.Account_Name?.id != null ? String(d.Account_Name.id) : null,
        amount: Number(d.Amount) || 0,
        subPipeline: pick(d, "Sub_Pipeline"),
        stage: pick(d, "Stage"),
        type: pick(d, "Type"),
        donorType: pick(d, "Type_of_donor"),
        kam: pick(d, "Pipeline_KAM"),
        platform: pick(d, "Platform"),
        spoc: pick(d, "Spoc"),
        // Bigin's "Donor" field on the pipeline (the Donor History table's Donor column)
        donor: donorFieldOf(d),
        fiscalYear: pick(d, "Fiscal_year"),
        closingDate: d.Closing_Date || null,
        expectedMonth: pick(d, "Expected_Conversion_Month", null),
        approved: pick(d, "Approved_by_Rajesh"),
      })),

      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/closed-donors?fy=2026-2027&types=Cash,Kind
// fy defaults to the current "FY 2026-27 Conversion" page's only year.
// types is an optional comma-separated Cash/Kind/School Engagement filter.
router.get("/crm-analysis/closed-donors", async (req, res) => {
  const currentFY = req.query.fy || "2026-2027";
  const selectedTypes = parseListParam(req.query.types);
  const selectedPlatforms = parseListParam(req.query.platforms);

  try {
    const donors = await getPipelines();
    let closeddonors = donors.filter(isClosed);
    let standarddonors = donors.filter(isStandardPipeline);
    if (selectedTypes && selectedTypes.length > 0) {
      closeddonors = closeddonors.filter((d) => selectedTypes.includes(pick(d, "Type")));
      standarddonors = standarddonors.filter((d) => selectedTypes.includes(pick(d, "Type")));
    }
    if (selectedPlatforms && selectedPlatforms.length > 0) {
      closeddonors = closeddonors.filter((d) => selectedPlatforms.includes(pick(d, "Platform")));
      standarddonors = standarddonors.filter((d) => selectedPlatforms.includes(pick(d, "Platform")));
    }

    const closedThisFY = closeddonors.filter(
      (d) => pick(d, "Fiscal_year", "") === currentFY
    );
    // Same "approved by Rajesh, not Lost/On Hold" rule as the Overview
    // page's Pipeline card (see isApprovedOpenPipeline) — this is what
    // the "Total Pipeline" KPI card on the Conversion page shows, so it
    // needs to agree with Overview's number rather than counting every
    // open deal regardless of approval/stage.
    const standardThisFY = standarddonors.filter(
      (d) => pick(d, "Fiscal_year", "") === currentFY && isApprovedOpenPipeline(d)
    );

    // Every FY present in the closed data, kept for reference even though
    // the FY selector itself was removed from this page.
    const availableFYs = [
      ...new Set(closeddonors.map((d) => pick(d, "Fiscal_year", "Unspecified"))),
    ].sort();

    const monthWise = monthWiseSummary(closedThisFY, "Closing_Date");

    // "Current month" card: always the real calendar month we're in right
    // now, mapped onto its April->March fiscal position — so this rolls
    // from September to October automatically with no code change.
    const now = new Date();
    const cutoffIndex = fiscalMonthIndex(now);
    const currentMonth = monthWise[cutoffIndex];

    res.json({
      fy: currentFY,
      availableFYs,
      totals: totalsFor(closedThisFY),
      pipelineTotals: totalsFor(standardThisFY),
      currentMonth: {
        name: currentMonth.name,
        amount: currentMonth.amount,
        donors: currentMonth.donors,
      },
      allTimeTotals: totalsFor(closeddonors),

      monthWise,

      byType: groupSummary(closedThisFY, "Type"),
      byDonorType: groupSummary(closedThisFY, "Type_of_donor"),
      byKAM: groupSummary(closedThisFY, "Pipeline_KAM"),
      byPlatform: groupSummary(closedThisFY, "Platform"),
      byStage: groupSummary(closedThisFY, "Stage"),

      table: closedThisFY.map((d) => ({
        dealName: pick(d, "Deal_Name"),
        account: pick(d, "Account_Name"),
        accountId: accountIdOf(d),
        amount: Number(d.Amount) || 0,
        stage: pick(d, "Stage"),
        type: pick(d, "Type"),
        donorType: pick(d, "Type_of_donor"),
        kam: pick(d, "Pipeline_KAM"),
        platform: pick(d, "Platform"),
        spoc: pick(d, "Spoc"),
        closingDate: d.Closing_Date || null,
        approved: pick(d, "Approved_by_Rajesh"),
      })),

      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/standard-pipeline?fy=2026-2027&types=Cash,Kind
router.get("/crm-analysis/standard-pipeline", async (req, res) => {
  const currentFY = req.query.fy || "2026-2027";
  const selectedTypes = parseListParam(req.query.types);
  const selectedPlatforms = parseListParam(req.query.platforms);

  try {
    const donors = await getPipelines();
    let standarddonors = donors.filter(isStandardPipeline);
    if (selectedTypes && selectedTypes.length > 0) {
      standarddonors = standarddonors.filter((d) => selectedTypes.includes(pick(d, "Type")));
    }
    if (selectedPlatforms && selectedPlatforms.length > 0) {
      standarddonors = standarddonors.filter((d) => selectedPlatforms.includes(pick(d, "Platform")));
    }
    // Same "approved by Rajesh, not Lost/On Hold" rule as the Overview
    // page's Pipeline card (see isApprovedOpenPipeline) — applied here so
    // every card, breakdown table, and the Donor History table on this
    // page all agree with Overview's "Pipeline 2026-2027" number instead
    // of each computing its own definition of "pipeline".
    standarddonors = standarddonors.filter(isApprovedOpenPipeline);
    const standardThisFY = standarddonors.filter(
      (d) => pick(d, "Fiscal_year", "") === currentFY
    );

    const availableFYs = [
      ...new Set(standarddonors.map((d) => pick(d, "Fiscal_year", "Unspecified"))),
    ].sort();

    // Projected conversion month, not actual — these donors haven't
    // closed yet.
    const monthWise = monthWiseFromPicklist(standardThisFY, "Expected_Conversion_Month");

    // Same rolling "current month" card as the Conversion page: maps
    // today's real calendar month onto its April->March fiscal
    // position, so it advances on its own every month.
    const now = new Date();
    const cutoffIndex = fiscalMonthIndex(now);
    const currentMonth = monthWise[cutoffIndex];

    res.json({
      fy: currentFY,
      availableFYs,
      totals: totalsFor(standardThisFY),
      allTimeTotals: totalsFor(standarddonors),
      currentMonth: {
        name: currentMonth.name,
        amount: currentMonth.amount,
        donors: currentMonth.donors,
      },

      monthWise,

      byStage: groupSummary(standardThisFY, "Stage"),
      byType: groupSummary(standardThisFY, "Type"),
      byDonorType: groupSummary(standardThisFY, "Type_of_donor"),
      byKAM: groupSummary(standardThisFY, "Pipeline_KAM"),
      byPlatform: groupSummary(standardThisFY, "Platform"),

      table: standardThisFY.map((d) => ({
        dealName: pick(d, "Deal_Name"),
        account: pick(d, "Account_Name"),
        accountId: accountIdOf(d),
        amount: Number(d.Amount) || 0,
        stage: pick(d, "Stage"),
        type: pick(d, "Type"),
        donorType: pick(d, "Type_of_donor"),
        kam: pick(d, "Pipeline_KAM"),
        platform: pick(d, "Platform"),
        spoc: pick(d, "Spoc"),
        expectedMonth: pick(d, "Expected_Conversion_Month"),
        approved: pick(d, "Approved_by_Rajesh"),
        // for the stage popups: which Bigin deal this is, and when it was created
        dealId: d.id != null ? String(d.id) : null,
        createdTime: d.Created_Time || null,
      })),

      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});
// GET /api/crm-analysis/stage-history?ids=111,222
// The stage history of the listed deals (the ones a stage popup shows):
//   { histories: { [dealId]: { entries: [{ stage, at }] | null, error: string | null } } }
// `entries` is oldest first; `at` is when the deal moved INTO that stage. One
// Bigin call per deal, a few at a time, cached for 30 minutes (stageHistoryCache.js).
// Only ids of deals this dashboard already knows are looked up, and at most 150
// per request, so the route can't be used to burn Bigin API credits.
router.get("/crm-analysis/stage-history", async (req, res) => {
  try {
    const asked = (parseListParam(req.query.ids) || []).filter((id) => /^\d+$/.test(id)).slice(0, 150);
    const known = new Set((await getPipelines({ category: "all" })).map((d) => String(d.id)));
    const ids = asked.filter((id) => known.has(id));
    const histories = ids.length ? await getStageHistories(ids) : {};
    res.json({ histories, generatedAt: new Date().toISOString() });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/stage-history-debug?dealId=111
// Diagnostics: asks Bigin for one deal's stage history and shows every step it
// tried, which route worked, and the first raw rows — for when a popup's
// "In stage since" column comes up empty.
router.get("/crm-analysis/stage-history-debug", async (req, res) => {
  const dealId = String(req.query.dealId || "").trim();
  if (!/^\d+$/.test(dealId)) return res.status(400).json({ error: "Pass ?dealId=<the Bigin record id of a pipeline deal>." });
  try {
    res.json(await debugStageHistory(dealId));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── Monthwise Cash / Kind Target (the card between the Conversion cards and the By
// Month table on the Comparison page) ──────────────────────────────────────────────
const FY_MONTHS = ["April", "May", "June", "July", "August", "September", "October", "November", "December", "January", "February", "March"];

// "Cash", "Kind" or "Cash,Kind" -> the chosen types in a fixed order (Cash first), or null
// when something unknown is asked for.
function parseTargetTypes(raw) {
  const asked = (Array.isArray(raw) ? raw : String(raw ?? "Cash").split(","))
    .map((t) => String(t).trim())
    .filter(Boolean);
  if (asked.length === 0 || asked.some((t) => !TARGET_TYPES.includes(t))) return null;
  return TARGET_TYPES.filter((t) => asked.includes(t));
}

// One fiscal year, month by month, for the chosen type(s): what was converted next to the
// targets set for the month. It follows the Bigin "Monthwise Cash / Kind Target" reports
// except for the month (see below):
//   - the deals: Fiscal year is the one asked for, Type is Cash / Kind, Sub-Pipeline is
//     Closed Leads, Stage isn't On Hold or Lost (On Hold (SE), Lost Lead, Lost 2026-2027),
//     Category of Donation is NSNOP (the dashboard's deals already are);
//   - the month: each deal's ACTUAL CONVERSION MONTH — the month of its Closing Date — not
//     its Expected Conversion Month. A deal closed on 30 October counts in October even if
//     its Expected Conversion Month said November. A deal with no Closing Date isn't in any month.
// It ignores the page's own filters, because a target is for the whole programme.
//   With both Cash and Kind chosen, `achieved` and `target` are the two added together
//   and `donors` counts each donor once, even one who gave both. `byType` always has
//   each chosen type's own figures. `status` says whether the month is behind us, is
//   the current one, or hasn't started.
async function monthTargetPayload(fy, types) {
  const donors = await getPipelines();
  const { closed } = datasetViews(donors);
  const counts = (d) => {
    const stage = pick(d, "Stage", "").toLowerCase();
    return pick(d, "Sub_Pipeline", "") === "Closed Leads" && !stage.startsWith("lost") && !stage.includes("on hold");
  };
  const inFy = closed.filter((d) => pick(d, "Fiscal_year", "") === fy && counts(d));
  const ofType = (t) => inFy.filter((d) => pick(d, "Type", "") === t);
  const summaryOf = (list) => monthWiseSummary(list, "Closing_Date");
  const perType = Object.fromEntries(types.map((t) => [t, { summary: summaryOf(ofType(t)), targets: getMonthTargets(fy, t) }]));
  const combined = types.length > 1 ? summaryOf(inFy.filter((d) => types.includes(pick(d, "Type", "")))) : null;

  const startYear = Number(String(fy).slice(0, 4));
  const now = new Date();
  const nowIndex = now.getFullYear() * 12 + now.getMonth();
  const months = FY_MONTHS.map((name, i) => {
    const calendarMonth = (3 + i) % 12; // April = 3
    const year = startYear + (i >= 9 ? 1 : 0);
    const at = year * 12 + calendarMonth;
    const byType = {};
    for (const t of types) {
      const row = perType[t].summary.find((m) => m.name === name) || { amount: 0, donors: 0 };
      const target = perType[t].targets[name];
      byType[t] = { achieved: row.amount, donors: row.donors, target: target > 0 ? target : null };
    }
    const all = combined ? combined.find((m) => m.name === name) || { amount: 0, donors: 0 } : null;
    const targetSum = types.reduce((sum, t) => sum + (byType[t].target || 0), 0);
    return {
      name,
      achieved: all ? all.amount : byType[types[0]].achieved,
      donors: all ? all.donors : byType[types[0]].donors,
      target: targetSum > 0 ? targetSum : null,
      byType,
      status: at < nowIndex ? "past" : at === nowIndex ? "current" : "upcoming",
    };
  });
  return { fy, types, months, generatedAt: new Date().toISOString() };
}

// GET /api/crm-analysis/month-cash-target?fy=2026-2027&types=Cash,Kind
// `types` is Cash, Kind or Cash,Kind (default Cash); the older `type=` is accepted too.
router.get("/crm-analysis/month-cash-target", async (req, res) => {
  const fy = String(req.query.fy || "2026-2027");
  const types = parseTargetTypes(req.query.types ?? req.query.type);
  if (!/^\d{4}-\d{4}$/.test(fy)) return res.status(400).json({ error: "fy must look like 2026-2027" });
  if (!types) return res.status(400).json({ error: `types must be Cash, Kind or Cash,Kind` });
  try {
    res.json(await monthTargetPayload(fy, types));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// PUT /api/crm-analysis/month-cash-target
//   body: { fy: "2026-2027", month: "November", targets: { Cash: 80000000, Kind: 20000000 } }
//   (or one type the older way: { fy, type: "Kind", month, target: 20000000 })
// Amounts are in rupees, 0 clears that type's target for the month. All of them are checked
// first and saved together. `types` (default: the ones in `targets`) says which view to answer
// with — the refreshed card data.
router.put("/crm-analysis/month-cash-target", async (req, res) => {
  const { fy, month } = req.body || {};
  const targets = req.body?.targets && typeof req.body.targets === "object" ? req.body.targets : { [req.body?.type ?? "Cash"]: req.body?.target };
  if (!/^\d{4}-\d{4}$/.test(String(fy))) return res.status(400).json({ error: "fy must look like 2026-2027" });
  if (!FY_MONTHS.includes(month)) return res.status(400).json({ error: `month must be one of ${FY_MONTHS.join(", ")}` });
  const entries = Object.entries(targets);
  if (entries.length === 0) return res.status(400).json({ error: "no targets given" });
  for (const [type, target] of entries) {
    if (!TARGET_TYPES.includes(type)) return res.status(400).json({ error: `type must be one of ${TARGET_TYPES.join(", ")}` });
    const value = Number(target);
    if (!Number.isFinite(value) || value < 0 || value > 1e12) return res.status(400).json({ error: "target must be an amount in rupees, 0 or more" });
  }
  const view = parseTargetTypes(req.body?.types ?? entries.map(([t]) => t));
  if (!view) return res.status(400).json({ error: "types must be Cash, Kind or Cash,Kind" });
  try {
    for (const [type, target] of entries) setMonthTarget(String(fy), type, month, Math.round(Number(target)));
    res.json(await monthTargetPayload(String(fy), view));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── Mail the SPOCs about donors stuck in a stage ───────────────────────────────────────
// (the "Send mail" button in the Pipeline popups; settings and limits: see lib/mailer.js)
// One email per SPOC, containing only that SPOC's donors. The donor rows in the table are
// NOT taken from the browser: the browser sends deal ids, and the server looks the deals up
// in its own data, dropping any that don't belong to that SPOC.
const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const dealIndexes = new WeakMap();
function dealIndex(donors) {
  let index = dealIndexes.get(donors);
  if (!index) {
    index = new Map(donors.map((d) => [String(d.id), d]));
    dealIndexes.set(donors, index);
  }
  return index;
}
const mailRowOf = (d) => ({
  account: (d.Account_Name && d.Account_Name.name) || pick(d, "Deal_Name", "(unnamed)"),
  amount: pickNumber(d, "Amount"),
  createdTime: d.Created_Time || null,
  stage: pick(d, "Stage", ""),
  platform: pick(d, "Platform", ""),
  spoc: pick(d, "Spoc", ""),
});
// the deals of one recipient that really belong to that SPOC, oldest first (the longest-waiting on top)
function resolveMailRows(donors, recipient) {
  const index = dealIndex(donors);
  const rows = [];
  let dropped = 0;
  for (const id of recipient.dealIds) {
    const deal = index.get(String(id));
    if (!deal || !sameName(pick(deal, "Spoc", ""), recipient.spoc)) {
      dropped += 1;
      continue;
    }
    rows.push(mailRowOf(deal));
  }
  rows.sort((a, b) => (a.createdTime ? Date.parse(a.createdTime) : Infinity) - (b.createdTime ? Date.parse(b.createdTime) : Infinity));
  return { rows, dropped };
}

// Checks a request body; returns { error } or the cleaned values.
function readMailRequest(body, { needEmails }) {
  const b = body || {};
  const subject = typeof b.subject === "string" ? b.subject.trim() : "";
  const bodyHtml = typeof b.body === "string" ? b.body : "";
  if (!subject) return { error: "Enter a subject." };
  if (subject.length > MAIL_LIMITS.subject) return { error: `The subject is too long (most ${MAIL_LIMITS.subject} characters).` };
  if (bodyHtml.length > MAIL_LIMITS.body) return { error: "The message is too long." };
  if (!bodyHtml.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim()) return { error: "Write a message, or pick a template." };
  if (!Array.isArray(b.recipients) || b.recipients.length === 0) return { error: "Add at least one recipient." };
  if (b.recipients.length > MAIL_LIMITS.recipients) return { error: `At most ${MAIL_LIMITS.recipients} SPOCs per send.` };
  const recipients = [];
  for (const r of b.recipients) {
    const spoc = typeof r?.spoc === "string" ? r.spoc.trim() : "";
    const dealIds = Array.isArray(r?.dealIds) ? r.dealIds.map(String) : [];
    if (!spoc) return { error: "A recipient has no SPOC name." };
    if (dealIds.length === 0 || dealIds.length > MAIL_LIMITS.dealsPerRecipient) return { error: `${spoc}: choose between 1 and ${MAIL_LIMITS.dealsPerRecipient} donors.` };
    const email = typeof r?.email === "string" ? r.email.trim() : "";
    if (needEmails) {
      const problem = addressProblem(email);
      if (problem) return { error: `${spoc}: ${problem}.` };
    }
    recipients.push({ spoc, email, dealIds });
  }
  const cc = (Array.isArray(b.cc) ? b.cc : []).map((x) => String(x).trim()).filter(Boolean);
  if (cc.length > MAIL_LIMITS.cc) return { error: `At most ${MAIL_LIMITS.cc} Cc addresses.` };
  for (const address of cc) {
    const problem = addressProblem(address);
    if (problem) return { error: `Cc: ${problem}.` };
  }
  return { subject, bodyHtml, recipients, cc, includeTable: b.includeTable !== false };
}

// GET /api/crm-analysis/mail/setup  → is mail set up, who it is sent as, the saved SPOC addresses
router.get("/crm-analysis/mail/setup", (_req, res) => {
  res.json({ ...mailStatus(), emails: getSpocEmails(), limits: MAIL_LIMITS });
});

// PUT /api/crm-analysis/mail/spoc-email   body: { spoc: "Sanjeev", email: "sanjeev@…" }  (empty email forgets it)
router.put("/crm-analysis/mail/spoc-email", (req, res) => {
  try {
    res.json({ emails: saveSpocEmail(req.body?.spoc, req.body?.email) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// POST /api/crm-analysis/mail/preview   body: { subject, body, includeTable, recipients: [{ spoc, dealIds }] }
// What the first SPOC's email would look like — built exactly as it will be sent, but not sent.
router.post("/crm-analysis/mail/preview", async (req, res) => {
  const read = readMailRequest({ ...req.body, recipients: (req.body?.recipients || []).slice(0, 1) }, { needEmails: false });
  if (read.error) return res.status(400).json({ error: read.error });
  try {
    const donors = await getPipelines();
    const { rows } = resolveMailRows(donors, read.recipients[0]);
    if (rows.length === 0) return res.status(400).json({ error: `None of the selected donors belong to ${read.recipients[0].spoc} any more.` });
    const mail = buildEmail({ subject: read.subject, bodyHtml: read.bodyHtml, includeTable: read.includeTable, spoc: read.recipients[0].spoc, rows, fromName: mailStatus().fromName });
    res.json({ subject: mail.subject, html: mail.html, donors: rows.length });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// POST /api/crm-analysis/mail/send   body: { subject, body, includeTable, cc: [], recipients: [{ spoc, email, dealIds }] }
// Answers { sent, failed, results: [{ spoc, email, ok, error?, messageId?, donors }] } — a SPOC that
// fails doesn't stop the others.
router.post("/crm-analysis/mail/send", async (req, res) => {
  const status = mailStatus();
  if (!status.configured) return res.status(503).json({ setup: true, error: `Mail isn't set up yet: add ${status.missing.join(" and ")} to server/.env and restart the server.` });
  const read = readMailRequest(req.body, { needEmails: true });
  if (read.error) return res.status(400).json({ error: read.error });
  const allowance = dailyAllowance(read.recipients.length);
  if (!allowance.ok) return res.status(429).json({ error: `That would pass today's limit of ${allowance.limit} emails (${allowance.used} already sent). Try again tomorrow, or raise MAIL_DAILY_LIMIT.` });

  try {
    const donors = await getPipelines();
    const results = [];
    let stop = null; // a problem that would hit every remaining SPOC too (bad key, mail not set up)
    for (const r of read.recipients) {
      if (stop) {
        results.push({ spoc: r.spoc, email: r.email, ok: false, error: stop });
        continue;
      }
      const { rows, dropped } = resolveMailRows(donors, r);
      if (rows.length === 0) {
        results.push({ spoc: r.spoc, email: r.email, ok: false, error: `None of the selected donors belong to ${r.spoc} any more.` });
        continue;
      }
      const mail = buildEmail({ subject: read.subject, bodyHtml: read.bodyHtml, includeTable: read.includeTable, spoc: r.spoc, rows, fromName: status.fromName });
      try {
        const sent = await sendViaBrevo({ to: r.email, toName: r.spoc, cc: read.cc, subject: mail.subject, html: mail.html, text: mail.text });
        results.push({ spoc: r.spoc, email: r.email, ok: true, messageId: sent.messageId, donors: rows.length, dropped });
        logMail({ ok: true, spoc: r.spoc, to: r.email, cc: read.cc, subject: mail.subject, donors: rows.length, messageId: sent.messageId });
        try {
          saveSpocEmail(r.spoc, r.email); // remember it for next time
        } catch {
          // not worth failing a sent mail
        }
      } catch (err) {
        results.push({ spoc: r.spoc, email: r.email, ok: false, error: err.message });
        logMail({ ok: false, spoc: r.spoc, to: r.email, subject: mail.subject, donors: rows.length, error: err.message });
        if (err.status === 401 || err.status === 503) stop = err.message;
      }
      await new Promise((done) => setTimeout(done, 120));
    }
    const sent = results.filter((x) => x.ok).length;
    res.json({ sent, failed: results.length - sent, results });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/fy-comparison?fy1=2025-2026&fy2=2026-2027
router.get("/crm-analysis/fy-comparison", async (req, res) => {
  const fy1 = req.query.fy1 || "2025-2026";
  const fy2 = req.query.fy2 || "2026-2027";

  // Optional multi-select filters — comma-separated lists, e.g.
  // "Cash,Kind" or "Prakash,Rajesh". Any filter left out (no query
  // param) means "no restriction" on that field. Every card/table
  // downstream is computed only from donors matching all supplied filters.
  const filters = parseFyComparisonFilters(req.query);

  try {
    const donors = await getPipelines();
    // Category comes from ALL closed deals (not the filtered list), so a
    // donor's A/B/C never changes with the other filters.
    const { closed: allClosed, standard: allStandard, categoryMap } = datasetViews(donors);

    // Platform is applied differently to each part of the page:
    //   - FY columns / cards / breakdown tables, LAST year: platform rule
    //     for last year (P3 = everything, see lastYearPlatforms)
    //   - FY columns / cards / breakdown tables, THIS year: platform as
    //     selected
    //   - Comparison (Engaged / Not Engaged / Difference): Platform is
    //     ignored completely; every other filter still applies
    const lastYearFilters = { ...filters, platforms: lastYearPlatforms(filters.platforms) };
    const comparisonFilters = { ...filters, platforms: null };

    const closedFY1 = applyFilters(allClosed, lastYearFilters, categoryMap).filter(
      (d) => pick(d, "Fiscal_year", "") === fy1
    );
    const closedFY2 = applyFilters(allClosed, filters, categoryMap).filter(
      (d) => pick(d, "Fiscal_year", "") === fy2
    );
    const standardFY1 = applyFilters(allStandard, lastYearFilters, categoryMap).filter(
      (d) => pick(d, "Fiscal_year", "") === fy1
    );
    const standardFY2 = applyFilters(allStandard, filters, categoryMap).filter(
      (d) => pick(d, "Fiscal_year", "") === fy2
    );

    // Comparison scope: all platforms.
    const closedCompare = applyFilters(allClosed, comparisonFilters, categoryMap);
    const closedCompareFY1 = closedCompare.filter((d) => pick(d, "Fiscal_year", "") === fy1);
    const closedCompareFY2 = closedCompare.filter((d) => pick(d, "Fiscal_year", "") === fy2);

    const closedTotalsA = totalsFor(closedFY1);
    const closedTotalsB = totalsFor(closedFY2);
    const pctChange =
      closedTotalsA.amount > 0
        ? ((closedTotalsB.amount - closedTotalsA.amount) / closedTotalsA.amount) * 100
        : null;

    // "Same period so far" comparison: whatever month it is right now,
    // both fiscal years are only totalled from April up to that month.
    // This rolls forward automatically — no code change needed when the
    // calendar moves from August to September.
    const now = new Date();
    const cutoffIndex = fiscalMonthIndex(now);
    const currentMonthLabel = now.toLocaleString("en-US", { month: "short" });

    const closedFY1YTD = ytdTotals(closedFY1, "Closing_Date", cutoffIndex);
    const closedFY2YTD = ytdTotals(closedFY2, "Closing_Date", cutoffIndex);
    const ytdDiffAmount = closedFY2YTD.amount - closedFY1YTD.amount;
    const ytdPctChange =
      closedFY1YTD.amount > 0
        ? (ytdDiffAmount / closedFY1YTD.amount) * 100
        : closedFY2YTD.amount > 0
        ? 100
        : null;

    // Month-by-month breakdown for the "By Month" table. FY2's months
    // after the current month haven't happened yet, so their difference
    // is meaningless — those rows get diffPct/diffAmount = null and the
    // UI shows "—" (and isn't clickable) instead of a misleading -100%.
    const monthWiseFY1 = monthWiseSummary(closedFY1, "Closing_Date");
    const monthWiseFY2 = monthWiseSummary(closedFY2, "Closing_Date");
    // Same months, but over the all-platform comparison scope — used only
    // for the Difference column.
    const compareMonthFY1 = monthWiseSummary(closedCompareFY1, "Closing_Date");
    const compareMonthFY2 = monthWiseSummary(closedCompareFY2, "Closing_Date");
    // Engaged / Not Engaged counts for every month, in one pass.
    const engagementCounts = buildMonthEngagementCounts(closedCompare, fy1, fy2);
    const byMonth = monthWiseFY1.map((m1, i) => {
      const m2 = monthWiseFY2[i];
      const c1 = compareMonthFY1[i];
      const c2 = compareMonthFY2[i];
      const isFuture = i > cutoffIndex;
      // Difference belongs to the Comparison group, so it ignores the
      // Platform filter (it's c2 - c1, not the m2 - m1 shown in the FY
      // columns).
      let diffPct = null;
      let diffAmount = null;
      if (!isFuture) {
        diffAmount = c2.amount - c1.amount;
        diffPct =
          c1.amount > 0 ? (diffAmount / c1.amount) * 100 : c2.amount > 0 ? 100 : null;
      }
      // Engaged / Not Engaged donor counts for this month (the same
      // buckets the popups list), over the all-platform comparison scope.
      // A month that hasn't happened yet this fiscal year has no engaged
      // or not engaged donors, so both stay null (the table shows "—").
      let matchingDonors = null;
      let missingDonors = null;
      if (!isFuture) {
        matchingDonors = engagementCounts[m1.name].matching;
        missingDonors = engagementCounts[m1.name].missing;
      }
      return {
        name: m1.name,
        amountA: m1.amount,
        donorsA: m1.donors,
        amountB: m2.amount,
        donorsB: m2.donors,
        matchingDonors,
        missingDonors,
        diffPct,
        diffAmount,
      };
    });

    // Single-month comparison for the 4th card: just this month's number
    // for both years, not cumulative. Reuses byMonth's row at the current
    // fiscal index, so it moves to September automatically next month.
    const currentMonthFY1 = monthWiseFY1[cutoffIndex];
    const currentMonthFY2 = monthWiseFY2[cutoffIndex];
    const monthDiffAmount = currentMonthFY2.amount - currentMonthFY1.amount;
    const monthDiffPct =
      currentMonthFY1.amount > 0
        ? (monthDiffAmount / currentMonthFY1.amount) * 100
        : currentMonthFY2.amount > 0
        ? 100
        : null;

    res.json({
      fy1,
      fy2,
      closed: {
        [fy1]: closedTotalsA,
        [fy2]: closedTotalsB,
        pctChange,
      },
      conversion: {
        fy1Full: closedTotalsA,
        fy1YTD: closedFY1YTD,
        fy2YTD: closedFY2YTD,
        currentMonthLabel,
        ytdRangeLabel: `Apr\u2013${currentMonthLabel}`,
        ytdDiffAmount,
        ytdPctChange,
        currentMonth: {
          name: currentMonthFY1.name,
          fy1Amount: currentMonthFY1.amount,
          fy1Donors: currentMonthFY1.donors,
          fy2Amount: currentMonthFY2.amount,
          fy2Donors: currentMonthFY2.donors,
          diffAmount: monthDiffAmount,
          diffPct: monthDiffPct,
        },
      },
      standardPipeline: {
        [fy1]: totalsFor(standardFY1),
        [fy2]: totalsFor(standardFY2),
      },

      byMonth,

      byType: mergeBreakdowns(
        groupSummary(closedFY1, "Type"),
        groupSummary(closedFY2, "Type")
      ),
      byDonorType: mergeBreakdowns(
        groupSummary(closedFY1, "Type_of_donor"),
        groupSummary(closedFY2, "Type_of_donor")
      ),
      byKAM: mergeBreakdowns(
        groupSummary(closedFY1, "Pipeline_KAM"),
        groupSummary(closedFY2, "Pipeline_KAM")
      ),
      byPlatform: mergeBreakdowns(
        groupSummary(closedFY1, "Platform"),
        groupSummary(closedFY2, "Platform")
      ),
      byStage: mergeBreakdowns(
        groupSummary(closedFY1, "Stage"),
        groupSummary(closedFY2, "Stage")
      ),

      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/fy-comparison/month-donors?fy1=2025-2026&fy2=2026-2027&month=August&types=Cash,Kind
//
// Donor-level drilldown for one month's Engaged / Not Engaged / Difference
// cells in the By Month table. Buckets every donor active around that
// month into 5 groups (see buildMonthDonorBreakdown in dealHelpers.js):
//   - matching:  (shown as "Engaged Donors") gave in this month in fy1
//                and gave again somewhere in fy2
//   - missing:   (shown as "Not Engaged Donors") gave in this month in
//                fy1, gave nothing anywhere in fy2 (to date)
//   - returning: gave in this month in fy2, and gave in fy1 in a
//                different month
//   - newDonors: gave in this month in fy2 with no giving history at all
//   - past:      gave in this month in fy2, nothing in fy1, but did give
//                in some earlier fiscal year (a lapsed donor returning)
// Every row carries the donor's calculated `category` (A/B/C, or null).
router.get("/crm-analysis/fy-comparison/month-donors", async (req, res) => {
  const fy1 = req.query.fy1 || "2025-2026";
  const fy2 = req.query.fy2 || "2026-2027";
  const month = req.query.month;

  if (!month) {
    return res.status(400).json({ error: "month query param is required" });
  }

  const filters = parseFyComparisonFilters(req.query);

  try {
    const donors = await getPipelines();
    const { closed, categoryMap } = datasetViews(donors);
    // Same scope as the Comparison columns in the By Month table: every
    // filter applies EXCEPT Platform, so these lists always match the
    // Engaged / Not Engaged counts that were clicked.
    const closeddonors = applyFilters(closed, { ...filters, platforms: null }, categoryMap);

    const breakdown = buildMonthDonorBreakdown(closeddonors, fy1, fy2, month, categoryMap);

    res.json({
      fy1,
      fy2,
      month,
      ...breakdown,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/fy-comparison/month-donor-list?fy=2025-2026&month=August&types=&kams=&spocs=&platforms=
// month can also be "ALL" (every donor in that FY — powers the "Full
// Year" ConversionCard) or "YTD" (April through the current real
// calendar month, same cutoff the YTD cards themselves use).
//
// One row per unique donor (not per deal) for the given scope — powers
// the drilldown popup when any Donors count is clicked (By Month table,
// or the Full Year / YTD cards above it). A donor with multiple gifts
// in scope is merged into a single row (amounts summed, Platform/KAM/
// SPOC joined) so the popup's row count always matches the unique-donor
// count shown wherever it was clicked from. Each row also carries the
// donor's calculated `category` (A/B/C, or null).
router.get("/crm-analysis/fy-comparison/month-donor-list", async (req, res) => {
  const fy = req.query.fy;
  const fy1 = req.query.fy1 || "2025-2026";
  const month = req.query.month;

  if (!fy || !month) {
    return res.status(400).json({ error: "fy and month query params are required" });
  }

  const filters = parseFyComparisonFilters(req.query);

  try {
    const donors = await getPipelines();
    const { closed, categoryMap } = datasetViews(donors);
    // Same platform rule as the FY columns this list was opened from:
    // last year follows lastYearPlatforms (P3 = every platform), this
    // year uses the platform filter as selected.
    const scopeFilters = fy === fy1 ? { ...filters, platforms: lastYearPlatforms(filters.platforms) } : filters;
    const closeddonors = applyFilters(closed, scopeFilters, categoryMap);
    const fyDonors = closeddonors.filter((d) => pick(d, "Fiscal_year", "") === fy);

    let donorsInScope;
    if (month === "ALL") {
      donorsInScope = fyDonors;
    } else if (month === "YTD") {
      const cutoffIndex = fiscalMonthIndex(new Date());
      donorsInScope = fyDonors.filter((d) => {
        if (!d.Closing_Date) return false;
        const date = new Date(d.Closing_Date);
        if (isNaN(date)) return false;
        return fiscalMonthIndex(date) <= cutoffIndex;
      });
    } else {
      donorsInScope = fyDonors.filter((d) => monthNameOf(d.Closing_Date) === month);
    }

    // Group by donor so a donor with multiple gifts in scope appears
    // once (matching the unique-donor count shown wherever this was
    // clicked from) instead of once per deal.
    const byDonor = {};
    for (const d of donorsInScope) {
      const key = uniqueDonorKey(d);
      if (!key) continue;
      if (!byDonor[key]) {
        byDonor[key] = {
          account: pick(d, "Account_Name"),
          accountId: accountIdOf(d),
          category: donorCategory(categoryMap, key),
          amount: 0,
          platforms: new Set(),
          kams: new Set(),
          spocs: new Set(),
          types: new Set(),
          donorTypes: new Set(),
        };
      }
      byDonor[key].amount += pickNumber(d, "Amount");
      byDonor[key].platforms.add(pick(d, "Platform"));
      byDonor[key].kams.add(pick(d, "Pipeline_KAM"));
      byDonor[key].spocs.add(pick(d, "Spoc"));
      byDonor[key].types.add(pick(d, "Type"));
      byDonor[key].donorTypes.add(pick(d, "Type_of_donor"));
    }

    const rows = Object.values(byDonor)
      .map((r) => ({
        account: r.account,
        accountId: r.accountId,
        category: r.category,
        amount: r.amount,
        platform: [...r.platforms].join(" / "),
        kam: [...r.kams].join(" / "),
        spoc: [...r.spocs].join(" / "),
        type: [...r.types].join(" / "),
        donorType: [...r.donorTypes].join(" / "),
      }))
      .sort((a, b) => b.amount - a.amount);

    res.json({
      fy,
      month,
      donors: rows,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/engagement-status?fy1=2025-2026&fy2=2026-2027
//
// Donor-wise retention view: every donor who gave in fy1, one row per
// (donor, Type) combo, showing whether/what they gave in fy2. See
// buildEngagementComparison in dealHelpers.js for the exact row logic.
router.get("/crm-analysis/engagement-status", async (req, res) => {
  const fy1 = req.query.fy1 || "2025-2026";
  const fy2 = req.query.fy2 || "2026-2027";

  try {
    const donors = await getPipelines();
    // categoryMap = each donor's calculated A / B / C (FY 2025-2026 total).
    const { closed: closeddonors, standard, categoryMap } = datasetViews(donors);
    const standarddonors = standard.filter(isApprovedOpenPipeline);
    const rows = buildEngagementComparison(closeddonors, standarddonors, fy1, fy2, categoryMap);

    res.json({
      fy1,
      fy2,
      rows,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/donor-remarks
//
// The "Remarks" column of the Overview page's Donor History table: the
// Bigin Notes on each donor's company record, newest first, grouped by
// company id. Notes are optional — if Bigin can't give them (typically the
// Zoho token lacks the ZohoBigin.modules.notes.READ scope) this still
// answers 200 with an empty list and an `error` message the page shows,
// so the rest of the dashboard is unaffected.
router.get("/crm-analysis/donor-remarks", async (_req, res) => {
  try {
    const donors = await getPipelines({ category: "all" });
    const accountIds = new Set();
    const dealToAccount = new Map(); // notes can sit on a pipeline record instead of the company
    for (const d of donors) {
      const accId = d.Account_Name?.id != null ? String(d.Account_Name.id) : null;
      if (!accId) continue;
      accountIds.add(accId);
      if (d.id != null) dealToAccount.set(String(d.id), accId);
    }
    // A note can also sit on a CONTACT: map contact id -> company id as well
    // (ids are unique across modules, so one map serves deals and contacts).
    const contactIds = new Set();
    try {
      const contactToAccount = await getContactToAccount();
      for (const [cid, accId] of contactToAccount) {
        if (accountIds.has(accId)) { dealToAccount.set(cid, accId); contactIds.add(cid); }
      }
    } catch (e) {
      console.warn("[donor-remarks] contacts unavailable, contact notes skipped:", e.message);
    }
    const notes = await getNotes();
    res.json({ remarks: buildDonorRemarks(notes, accountIds, dealToAccount, contactIds), generatedAt: new Date().toISOString() });
  } catch (err) {
    const code = err?.body?.code || "";
    const scopeProblem = err?.status === 401 || err?.status === 403 || /SCOPE|AUTHORIZ|PERMISSION/i.test(code);
    console.error("[donor-remarks]", err.message);
    res.json({
      remarks: {},
      error: scopeProblem
        ? "Remarks unavailable: the Zoho token doesn't have permission to read Notes (needs the ZohoBigin.modules.notes.READ scope)."
        : `Remarks unavailable: ${err.message}`,
      generatedAt: new Date().toISOString(),
    });
  }
});

// GET /api/crm-analysis/follow-ups — notes titled "Followup - dd/mm/yyyy" (Company, Contact or Pipeline).
router.get("/crm-analysis/follow-ups", async (_req, res) => {
  try {
    res.json({ followUps: await buildFollowUps(), generatedAt: new Date().toISOString() });
  } catch (err) {
    console.error("[follow-ups]", err.message);
    res.status(500).json({ error: `Couldn't load follow ups: ${err.message}` });
  }
});

// GET /api/crm-analysis/follow-ups/send-reminders?key=<REMINDER_KEY>[&dry=1][&force=1]
// Runs the follow-up reminder job now (for a free outside timer such as cron-job.org, which
// also wakes a sleeping Render). Only sends between 10:00 AM and 12:00 noon IST, and never
// the same reminder twice. dry=1 -> only shows what WOULD be sent. force=1 -> ignore the time window.
router.get("/crm-analysis/follow-ups/send-reminders", async (req, res) => {
  const secret = String(process.env.REMINDER_KEY || "");
  if (!secret) return res.status(503).json({ error: "Reminders by link are switched off: add REMINDER_KEY to the server settings." });
  const given = Buffer.from(String(req.query.key || ""));
  const want = Buffer.from(secret);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(401).json({ error: "Wrong key." });
  try {
    const opts = { dry: req.query.dry === "1", ignoreWindow: req.query.force === "1" };
    // ?job=soon -> only the "meeting starts in 1 hour / 30 minutes" mails (the every-10-minutes cron job)
    if (req.query.job === "soon") {
      return res.json({ job: "soon", meetings: await runMeetingReminders({ ...opts, mode: "soon" }) });
    }
    // otherwise the 10:00 AM job: follow-up reminders + meeting reminders (day before and meeting day)
    const followUps = await runReminders(opts);
    let meetings;
    try {
      meetings = await runMeetingReminders({ ...opts, mode: "daily" });
    } catch (e) {
      console.error("[meeting-reminders]", e.message);
      meetings = { error: e.message };
    }
    res.json({ ...followUps, meetings });
  } catch (err) {
    console.error("[reminders]", err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/meetings
//
// The Meetings page: Bigin Events (Activities -> Events) that carry a
// "Meeting Update Tracker" of Collector Meetings, Department Meetings, Donor
// Meetings, School Visits or Grants — the same five views Bigin shows. Newest first.
const MEETING_TYPES = ["Collector Meetings", "Department Meetings", "Donor Meetings", "School Visits", "Grants", "Internal Meetings"];
const plain = (v) => {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
  if (typeof v === "object") return String(v.name ?? v.display_value ?? v.value ?? "").trim();
  return String(v).trim();
};
router.get("/crm-analysis/meetings", async (req, res) => {
  try {
    const events = await getEvents({ force: req.query.refresh === "1" });
    const meetings = [];
    for (const e of events) {
      const type = plain(e.Meeting_Update_Tracker);
      if (!MEETING_TYPES.includes(type)) continue;
      meetings.push({
        id: String(e.id),
        type,
        title: plain(e.Event_Title),
        start: e.Start_DateTime || null,
        end: e.End_DateTime || null,
        spocs: (Array.isArray(e.SPOC) ? e.SPOC : e.SPOC ? [e.SPOC] : []).map(plain).filter(Boolean),
        venue: plain(e.Venue),
        agenda: plain(e.Agenda),
        actionItems: plain(e.Action_Items),
        mom: plain(e.Document_MoM),
        owner: plain(e.Owner),
      });
    }
    meetings.sort((a, b) => String(b.start || "").localeCompare(String(a.start || "")));
    res.json({ types: MEETING_TYPES, meetings, generatedAt: new Date().toISOString() });
  } catch (err) {
    console.error("[meetings]", err.message);
    res.status(500).json({ error: `Couldn't load meetings: ${err.message}` });
  }
});

// GET /api/crm-analysis/company-activity?ids=<accountId>,<accountId>
// Everything that happened on a company (field changes such as SPOC old -> new, creation,
// related records, notes), newest first — shown when hovering a donor's name.
router.get("/crm-analysis/company-activity", async (req, res) => {
  const ids = String(req.query.ids || "").split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  if (!ids.length) return res.status(400).json({ error: "ids is required" });
  try {
    res.json(await getCompanyActivity(ids));
  } catch (err) {
    console.error("[company-activity]", err.message);
    res.status(500).json({ error: `Couldn't load the company activity: ${err.message}` });
  }
});

// GET /api/crm-analysis/donor-calls
//
// The "Calls" column of the Overview page's Donor History table: the calls
// logged in Bigin (Activities -> Calls) about each donor's company, newest
// first, grouped by company id (see buildDonorCalls). Calls are optional —
// if Bigin can't give them (typically the Zoho token lacks the calls
// permission) this still answers 200 with an empty list and an `error`
// message for the page to show, so the rest of the dashboard is unaffected.
router.get("/crm-analysis/donor-calls", async (_req, res) => {
  try {
    const donors = await getPipelines({ category: "all" });
    const accountIds = new Set();
    const dealToAccount = new Map(); // a call can be "Related To" a deal instead of the company
    for (const d of donors) {
      const accId = d.Account_Name?.id != null ? String(d.Account_Name.id) : null;
      if (!accId) continue;
      accountIds.add(accId);
      if (d.id != null) dealToAccount.set(String(d.id), accId);
    }
    const { calls, fieldKeys } = await getCalls();
    res.json({ calls: buildDonorCalls(calls, fieldKeys, accountIds, dealToAccount), generatedAt: new Date().toISOString() });
  } catch (err) {
    const code = err?.body?.code || "";
    const scopeProblem = err?.status === 401 || err?.status === 403 || /SCOPE|AUTHORIZ|PERMISSION/i.test(code);
    console.error("[donor-calls]", err.message);
    res.json({
      calls: {},
      error: scopeProblem
        ? "Calls unavailable: the Zoho token doesn't have permission to read Calls (needs the ZohoBigin.modules.calls.READ scope, or ZohoBigin.modules.ALL)."
        : `Calls unavailable: ${err.message}`,
      generatedAt: new Date().toISOString(),
    });
  }
});

// GET /api/crm-analysis/category-dashboard?category=rhapsody|igcc|cer
//
// The numbers behind the cards of an Other Dashboards page (Rhapsody / IGCC) and
// of the CER Dashboard:
// that category's closed deals and its open pipeline deals, one small
// record per deal, so the page can total them for whichever period each card is
// set to (this month / quarter / financial year / ...) without another request.
// Also the category's saved yearly targets (see categoryTargetsStore.js).
router.get("/crm-analysis/category-dashboard", async (req, res) => {
  const category = parseDonationCategoryParam(req.query.category);
  if (!category) return res.status(400).json({ error: "category must be rhapsody, igcc or cer" });
  try {
    const deals = await getPipelines({ category });
    const base = (d) => ({
      amount: Number(d.Amount) || 0,
      fy: pick(d, "Fiscal_year", "Unspecified"),
      type: pick(d, "Type"),
      platform: pick(d, "Platform"),
      kam: pick(d, "Pipeline_KAM"),
      spoc: pick(d, "Spoc"),
      account: pick(d, "Account_Name"),
      accountId: accountIdOf(d),
    });
    res.json({
      category,
      closed: deals.filter(isClosed).map((d) => ({ ...base(d), closingDate: d.Closing_Date || null })),
      // every open deal that isn't Lost / On Hold (no "Approved by Rajesh" — that is an
      // NSNOP step), the same rule as the Pipeline card on the Rhapsody / IGCC Overview
      pipeline: deals
        .filter((d) => isStandardPipeline(d) && isOpenPipelineStage(d))
        .map((d) => ({ ...base(d), expectedMonth: pick(d, "Expected_Conversion_Month", null) })),
      targets: getCategoryTargets(category),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[category-dashboard]", err.message);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/crm-analysis/category-target  { category, fy, amount }
// Saves the yearly target shown on a category dashboard's "Target Amount"
// card (amount in rupees; 0 clears it).
router.put("/crm-analysis/category-target", (req, res) => {
  const { category, fy, amount } = req.body || {};
  const cat = parseDonationCategoryParam(category);
  const value = Number(amount);
  if (!cat || !/^\d{4}-\d{4}$/.test(String(fy)) || !Number.isFinite(value) || value < 0) {
    return res.status(400).json({ error: "Needs category (rhapsody|igcc), fy like 2026-2027, and amount >= 0" });
  }
  try {
    res.json({ ok: true, targets: setCategoryTarget(cat, String(fy), value) });
  } catch (err) {
    console.error("[category-target]", err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/donor-phones
//
// The "Mobile Number" column of the Engagement Status table: the phone
// numbers Bigin has for each donor — on the company record and on its
// contacts — grouped by company id (see buildDonorPhones). Optional: if
// Bigin can't give them (typically the Zoho token can't read Companies /
// Contacts) this still answers 200 with an empty list and an `error`
// message for the page to show, so the rest of the dashboard is unaffected.
router.get("/crm-analysis/donor-phones", async (_req, res) => {
  try {
    const donors = await getPipelines({ category: "all" });
    const accountIds = new Set(
      donors.map((d) => (d.Account_Name?.id != null ? String(d.Account_Name.id) : null)).filter(Boolean)
    );
    const data = await getPhones();
    res.json({ phones: buildDonorPhones(data, accountIds), generatedAt: new Date().toISOString() });
  } catch (err) {
    const code = err?.body?.code || "";
    const scopeProblem = err?.status === 401 || err?.status === 403 || /SCOPE|AUTHORIZ|PERMISSION/i.test(code);
    console.error("[donor-phones]", err.message);
    res.json({
      phones: {},
      error: scopeProblem
        ? "Mobile numbers unavailable: the Zoho token doesn't have permission to read Companies / Contacts (needs ZohoBigin.modules.accounts.READ and ZohoBigin.modules.contacts.READ, or ZohoBigin.modules.ALL)."
        : `Mobile numbers unavailable: ${err.message}`,
      generatedAt: new Date().toISOString(),
    });
  }
});

// GET /api/crm-analysis/overall-comparison
//
// Powers the Overall Comparison page: every donor with all of their
// closed deals across every fiscal year (see buildOverallComparison in
// dealHelpers.js), plus the cumulative A / B / C category. It doesn't
// depend on any filter, so it's built once per data snapshot and reused.
const overallComparisonCache = new WeakMap();
router.get("/crm-analysis/overall-comparison", async (_req, res) => {
  try {
    const donors = await getPipelines();
    let result = overallComparisonCache.get(donors);
    if (!result) {
      result = buildOverallComparison(datasetViews(donors).closed);
      overallComparisonCache.set(donors, result);
    }
    res.json({ ...result, generatedAt: new Date().toISOString() });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/kam-comparison?kam=NGOs%20%2F%20NPOs&fy1=2025-2026&fy2=2026-2027
// kam can also be "ALL" (aggregates every KAM), or a comma-separated
// list of several specific KAMs (aggregates just those) — the same
// "All KAM" style multi-select used elsewhere on the dashboard. spoc
// and donorType now accept comma-separated lists too (any-of match),
// not just one value each.
//
// Type x Platform breakdown for the selected KAM(s), for both fiscal
// years — powers the "Comparison of [KAM] for the year [FY]" tables on
// Engagement Status. Returns 3 totals per year:
//   - conversion: full-year closed donors (used as "Total conversion")
//   - ytd:        closed donors from April up to the current fiscal
//                  month (used as fy1's "Apr-<month>" comparison row)
//   - pipeline:   open/Standard Pipeline donors (used as fy2's "Pipeline"
//                  row; Balance-to-achieve is computed client-side from
//                  Target - conversion - pipeline, since Target is a
//                  separately-editable value, not CRM data)
router.get("/crm-analysis/kam-comparison", async (req, res) => {
  const kamParam = req.query.kam;
  const fy1 = req.query.fy1 || "2025-2026";
  const fy2 = req.query.fy2 || "2026-2027";
  const spocList = parseListParam(req.query.spoc);
  const donorTypeList = parseListParam(req.query.donorType);
  const typeList = parseListParam(req.query.types);

  if (!kamParam) {
    return res.status(400).json({ error: "kam query param is required" });
  }

  const isAllKam = kamParam === "ALL";
  const kamList = isAllKam ? null : parseListParam(kamParam);
  // Editable Target only makes sense when exactly one specific KAM is
  // in view — "ALL" or several selected together get a read-only
  // summed Target instead (see the /targets route below).
  const editable = !isAllKam && kamList && kamList.length === 1;

  try {
    const donors = await getPipelines();
    const matchesFilters = (d) =>
      (isAllKam || (kamList && kamList.includes(pick(d, "Pipeline_KAM")))) &&
      (!spocList || spocList.includes(pick(d, "Spoc"))) &&
      (!donorTypeList || donorTypeList.includes(pick(d, "Type_of_donor"))) &&
      (!typeList || typeList.includes(pick(d, "Type")));

    const closeddonors = donors.filter(isClosed).filter(matchesFilters);
    const standarddonors = donors.filter(isStandardPipeline).filter(isApprovedOpenPipeline).filter(matchesFilters);

    const now = new Date();
    const cutoffIndex = fiscalMonthIndex(now);
    const currentMonthLabel = now.toLocaleString("en-US", { month: "short" });

    function buildYear(fy) {
      const closedFY = closeddonors.filter((d) => pick(d, "Fiscal_year", "") === fy);
      const standardFY = standarddonors.filter((d) => pick(d, "Fiscal_year", "") === fy);
      const ytddonors = closedFY.filter((d) => {
        const raw = d.Closing_Date;
        if (!raw) return false;
        const date = new Date(raw);
        if (isNaN(date)) return false;
        return fiscalMonthIndex(date) <= cutoffIndex;
      });

      return {
        fy,
        conversion: buildTypePlatformBreakdown(closedFY, typeList || undefined),
        ytd: buildTypePlatformBreakdown(ytddonors, typeList || undefined),
        pipeline: buildTypePlatformBreakdown(standardFY, typeList || undefined),
      };
    }

    res.json({
      kam: kamParam,
      editable,
      currentMonthLabel,
      fy1: buildYear(fy1),
      fy2: buildYear(fy2),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/targets?kam=...&fy1=...&fy2=...
// kam="ALL", or a comma-separated list of several specific KAMs, both
// return the SUM of those KAMs' targets per type, read-only on the
// client (there's no single target to edit once more than one KAM is
// in view). A single specific KAM returns its own editable targets.
router.get("/crm-analysis/targets", (req, res) => {
  const kamParam = req.query.kam;
  const fy1 = req.query.fy1 || "2025-2026";
  const fy2 = req.query.fy2 || "2026-2027";

  if (!kamParam) {
    return res.status(400).json({ error: "kam query param is required" });
  }

  try {
    const isAllKam = kamParam === "ALL";
    const kamList = isAllKam ? null : parseListParam(kamParam);

    if (isAllKam || (kamList && kamList.length > 1)) {
      res.json({
        kam: kamParam,
        editable: false,
        fy1: { fy: fy1, targets: getSummedTargetsFor(fy1, STANDARD_TYPES, kamList) },
        fy2: { fy: fy2, targets: getSummedTargetsFor(fy2, STANDARD_TYPES, kamList) },
      });
      return;
    }

    const kam = kamList[0];
    res.json({
      kam,
      editable: true,
      fy1: { fy: fy1, targets: getTargetsFor(fy1, kam, STANDARD_TYPES) },
      fy2: { fy: fy2, targets: getTargetsFor(fy2, kam, STANDARD_TYPES) },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/crm-analysis/kam-targets-overview?fy=2026-2027&types=Cash,Kind
//
// One row per KAM — their Total Conversion (closed deals) amount for
// that Type + fiscal year, alongside their Target for the same Type +
// year — powering the KAM-wise Target chart on Engagement Status.
// Every KAM that exists anywhere in the CRM shows up here, even ones
// with zero conversions and no target yet for the selected Type(s) —
// otherwise there'd be no row to set an initial target on for a KAM
// that simply hasn't converted any Cash (say) donors yet.
router.get("/crm-analysis/kam-targets-overview", async (req, res) => {
  const fy = req.query.fy || "2026-2027";
  const types = parseListParam(req.query.types);

  if (!types || types.length === 0) {
    return res.status(400).json({ error: "types query param is required" });
  }

  try {
    const donors = await getPipelines();
    const closedFY = donors
      .filter(isClosed)
      .filter((d) => pick(d, "Fiscal_year", "") === fy && types.includes(pick(d, "Type")));

    const achievedByKam = groupSummary(closedFY, "Pipeline_KAM"); // [{ name, amount, donors }]

    // Sum each selected Type's target per KAM into one combined figure —
    // the same "combine several selected values" idea the Type filter
    // already uses everywhere else on the dashboard.
    const targetsByKam = {};
    for (const type of types) {
      for (const [kam, value] of Object.entries(getAllTargetsForType(fy, type))) {
        targetsByKam[kam] = (targetsByKam[kam] || 0) + value;
      }
    }

    // Every KAM in the whole CRM (not just ones with Cash data or an
    // existing Cash target) — this is what makes a KAM like "IT &
    // Services" still show up under a Type it hasn't converted anything
    // in yet, so a target can be set for it from scratch.
    const allKamNames = [...new Set(donors.map((d) => pick(d, "Pipeline_KAM")).filter((n) => n && n !== "Unspecified"))];

    const kamNames = new Set([
      ...allKamNames,
      ...achievedByKam.map((r) => r.name).filter((n) => n !== "Unspecified"),
      ...Object.keys(targetsByKam),
    ]);

    const rows = [...kamNames]
      .map((kam) => {
        const achievedRow = achievedByKam.find((r) => r.name === kam);
        return {
          kam,
          achieved: achievedRow ? achievedRow.amount : 0,
          donors: achievedRow ? achievedRow.donors : 0,
          target: targetsByKam[kam] != null ? targetsByKam[kam] * 10000000 : null, // targets are stored in Crore, everything else here is in rupees
        };
      })
      .sort((a, b) => (b.target ?? -Infinity) - (a.target ?? -Infinity) || b.achieved - a.achieved);

    res.json({
      fy,
      types,
      rows,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// PUT /api/crm-analysis/targets  { kam, fy, type, value }
router.put("/crm-analysis/targets", (req, res) => {
  const { kam, fy, type, value } = req.body || {};
  if (!kam || !fy || !type || typeof value !== "number" || Number.isNaN(value)) {
    return res.status(400).json({ error: "kam, fy, type (string) and value (number) are required" });
  }
  if (kam === "ALL") {
    return res.status(400).json({ error: "Can't set a target for the combined \"All KAM\" view — pick a specific KAM." });
  }
  try {
    const saved = setTarget(fy, kam, type, value);
    res.json({ kam, fy, type, value: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;