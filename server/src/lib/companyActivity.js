import { biginRequest } from "../zohoClient.js";
import { getNotes } from "./notesCache.js";
import { getCalls } from "./callsCache.js";
import { getEvents } from "./eventsCache.js";
import { getContactToAccount } from "./contactsCache.js";
import { getPipelines } from "./pipelinesCache.js";
import { getStageHistories } from "./stageHistoryCache.js";
import { accountIdOf } from "./dealHelpers.js";
import { getSpocChanges, spocTrackingSince } from "./spocHistory.js";

// The activity of a company, newest first, put together from what the Bigin API gives:
//   - the company created / last changed (and who),
//   - its deals: created, every stage move, closed,
//   - notes written on the company, its contacts and its deals,
//   - calls and meetings (Events) logged against it or its deals.
// Bigin's API has NO change history for company fields (so "SPOC: A -> B" can't be listed);
// the popup says so and shows the current SPOC instead.
// Kept in memory for a minute per company.
const FRESH_MS = 60 * 1000;
const cache = new Map();
const MAX_DEALS_FOR_HISTORY = 12;

const text = (v) => {
  if (v == null || v === "") return "";
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(", ");
  if (typeof v === "object") return String(v.name ?? v.display_value ?? v.value ?? v.id ?? "").trim();
  return String(v).trim();
};
const rupees = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN")}`;
};
const idOf = (v) => (v?.id != null ? String(v.id) : null);

export async function getCompanyActivity(accountIds) {
  const ids = [...new Set((accountIds || []).map(String).filter(Boolean))].slice(0, 6);
  const key = ids.slice().sort().join(",");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.value;

  const wanted = new Set(ids);
  const events = [];
  const add = (e) => e.at && events.push(e);
  const skipped = [];
  let currentSpoc = "";

  // 1. the company record itself
  for (const id of ids) {
    try {
      const data = await biginRequest(`/Accounts/${id}`, { params: { fields: "Account_Name,SPOC_Name,Owner,Created_Time,Created_By,Modified_Time,Modified_By" } });
      const a = data?.data?.[0];
      if (!a) continue;
      if (a.SPOC_Name && !currentSpoc) currentSpoc = text(a.SPOC_Name);
      add({ at: a.Created_Time, by: text(a.Created_By), kind: "created", title: "Company created in Bigin", changes: [] });
      if (a.Modified_Time && a.Modified_Time !== a.Created_Time) {
        add({ at: a.Modified_Time, by: text(a.Modified_By), kind: "change", title: "Company record last updated", changes: [] });
      }
    } catch {
      skipped.push("company record");
    }
  }

  // 1b. SPOC changes recorded by the tracker
  for (const c of getSpocChanges(ids)) {
    add({ at: c.at, by: c.by, kind: "change", title: "SPOC changed", changes: [{ field: "SPOC", from: c.from, to: c.to }] });
  }

  // 2. its deals
  let deals = [];
  const dealIds = new Set();
  const dealName = new Map();
  try {
    deals = (await getPipelines({ category: "all" })).filter((d) => wanted.has(String(accountIdOf(d))));
    for (const d of deals) {
      dealIds.add(String(d.id));
      dealName.set(String(d.id), text(d.Deal_Name));
    }
    for (const d of deals) {
      const name = text(d.Deal_Name) || "Deal";
      add({
        at: d.Created_Time,
        by: text(d.Owner),
        kind: "related",
        title: `Deal created: ${name}`,
        changes: [],
        text: [d.Amount ? rupees(d.Amount) : "", text(d.Spoc) ? `SPOC ${text(d.Spoc)}` : "", text(d.Type)].filter(Boolean).join(" · "),
      });
      if (d.Closing_Date && String(d.Sub_Pipeline || "") === "Closed Leads") {
        add({ at: d.Closing_Date, by: "", kind: "created", title: `Deal closed: ${name}`, changes: [], text: [d.Amount ? rupees(d.Amount) : "", text(d.Stage)].filter(Boolean).join(" · ") });
      }
    }
    // stage moves (a few deals at most, newest first, so a big company doesn't flood Bigin)
    const recent = deals.slice().sort((a, b) => String(b.Created_Time || "").localeCompare(String(a.Created_Time || ""))).slice(0, MAX_DEALS_FOR_HISTORY);
    const histories = recent.length ? await getStageHistories(recent.map((d) => String(d.id))) : {};
    for (const d of recent) {
      const entries = histories[String(d.id)]?.entries;
      if (!Array.isArray(entries)) continue;
      const name = text(d.Deal_Name) || "Deal";
      entries.forEach((en, i) => {
        if (i === 0) return; // the first one is the stage it was created in
        add({ at: en.at, by: "", kind: "change", title: `Stage moved: ${name}`, changes: [{ field: "Stage", from: entries[i - 1].stage, to: en.stage }] });
      });
    }
  } catch {
    skipped.push("deals");
  }

  // 3. notes (company, its contacts, its deals)
  try {
    const contactMap = await getContactToAccount().catch(() => new Map());
    const contactIds = new Set([...contactMap].filter(([, acc]) => wanted.has(acc)).map(([c]) => c));
    for (const n of await getNotes()) {
      const pid = idOf(n?.Parent_Id);
      if (!pid) continue;
      let source = "";
      if (wanted.has(pid)) source = "Company";
      else if (contactIds.has(pid)) source = "Contact";
      else if (dealIds.has(pid)) source = `Pipeline: ${dealName.get(pid) || ""}`.trim();
      if (!source) continue;
      const title = String(n.Note_Title || "").trim();
      const content = String(n.Note_Content || "").trim();
      if (!title && !content) continue;
      add({ at: n.Created_Time || n.Modified_Time, by: text(n.Created_By || n.Owner), kind: "note", title: `Note added (${source})`, changes: [], text: [title, content].filter(Boolean).join(" - ") });
    }
  } catch {
    skipped.push("notes");
  }

  // 4. calls
  try {
    const { calls } = await getCalls();
    for (const c of calls || []) {
      const rel = idOf(c?.What_Id);
      if (!rel || !(wanted.has(rel) || dealIds.has(rel))) continue;
      add({
        at: c.Call_Start_Time || c.Created_Time,
        by: text(c.Owner),
        kind: "other",
        title: `Call${c.Call_Type ? ` (${text(c.Call_Type)})` : ""}${c.Call_Result ? `: ${text(c.Call_Result)}` : ""}`,
        changes: [],
        text: [text(c.Call_Purpose), String(c.Description || "").trim()].filter(Boolean).join(" - "),
      });
    }
  } catch {
    skipped.push("calls");
  }

  // 5. meetings
  try {
    for (const e of await getEvents()) {
      const rel = idOf(e?.What_Id);
      if (!rel || !(wanted.has(rel) || dealIds.has(rel))) continue;
      add({
        at: e.Start_DateTime,
        by: text(e.SPOC) || text(e.Owner),
        kind: "related",
        title: `Meeting${text(e.Meeting_Update_Tracker) ? ` (${text(e.Meeting_Update_Tracker)})` : ""}: ${text(e.Event_Title)}`,
        changes: [],
        text: [text(e.Agenda) && `Agenda: ${text(e.Agenda)}`, text(e.Action_Items) && `Action items: ${text(e.Action_Items)}`].filter(Boolean).join("\n"),
      });
    }
  } catch {
    skipped.push("meetings");
  }

  events.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  const notice = [
    currentSpoc ? `Current SPOC: ${currentSpoc}.` : "",
    spocTrackingSince()
      ? `SPOC changes are recorded from ${spocTrackingSince().slice(0, 10)}; Bigin keeps no earlier SPOC history.`
      : "SPOC change tracking is starting; changes are recorded from now on (Bigin keeps no earlier SPOC history).",
    skipped.length ? `Not loaded: ${[...new Set(skipped)].join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  const value = { events, notice, generatedAt: new Date().toISOString() };
  cache.set(key, { at: Date.now(), value });
  return value;
}