// SPOC change history.
// Bigin does not keep (or give out) the history of a company's SPOC, so this
// records it itself: every few minutes it reads each company's SPOC_Name,
// compares it with what it saw last time, and writes down every change
// (old SPOC → new SPOC, when, who edited). The first run only takes a baseline.
// Changes made BEFORE this started cannot be recovered from Bigin.
//
// Storage: a JSON file. Render's free disk is wiped on every deploy, so for
// history that survives, attach a Render Disk and set SPOC_HISTORY_FILE to a
// path on it (e.g. /var/data/spoc-history.json).
import fs from "node:fs";
import path from "node:path";
import { fetchAllRecords } from "../zohoClient.js";

const FILE = process.env.SPOC_HISTORY_FILE || path.resolve(process.cwd(), "data", "spoc-history.json");
const EVERY_MS = Number(process.env.SPOC_TRACK_MINUTES || 10) * 60 * 1000;

let state = { baseline: {}, names: {}, changes: [], startedAt: null };
try {
  state = { ...state, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
} catch {
  /* first run */
}

function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + ".tmp", JSON.stringify(state));
    fs.renameSync(FILE + ".tmp", FILE);
  } catch (err) {
    console.warn(`[spocHistory] couldn't save ${FILE}: ${err.message}`);
  }
}

const txt = (v) => (v && typeof v === "object" ? v.name ?? v.value ?? "" : v ?? "").toString().trim();

let running = false;
export async function trackSpocChanges() {
  if (running) return;
  running = true;
  try {
    const accounts = await fetchAllRecords("Accounts", { fields: "Account_Name,SPOC_Name,Modified_Time,Modified_By" });
    const first = !state.startedAt;
    let found = 0;
    for (const a of accounts) {
      if (a?.id == null) continue;
      const id = String(a.id);
      const now = txt(a.SPOC_Name);
      state.names[id] = txt(a.Account_Name);
      if (id in state.baseline) {
        const before = state.baseline[id];
        if (before !== now) {
          state.changes.push({
            accountId: id,
            accountName: txt(a.Account_Name),
            from: before,
            to: now,
            at: a.Modified_Time || new Date().toISOString(),
            by: txt(a.Modified_By),
            detectedAt: new Date().toISOString(),
          });
          found++;
        }
      }
      state.baseline[id] = now;
    }
    if (first) state.startedAt = new Date().toISOString();
    if (first || found) save();
    console.log(`[spocHistory] checked ${accounts.length} companies${first ? " (baseline taken)" : ""}; ${found} SPOC change(s) recorded.`);
  } catch (err) {
    console.warn(`[spocHistory] check failed: ${err.message}`);
  } finally {
    running = false;
  }
}

export function getSpocChanges(accountIds) {
  const want = new Set((accountIds || []).map(String));
  return state.changes.filter((c) => want.has(c.accountId)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
export const spocTrackingSince = () => state.startedAt;

// First check shortly after start-up, then repeat.
setTimeout(trackSpocChanges, 20_000);
setInterval(trackSpocChanges, EVERY_MS).unref?.();