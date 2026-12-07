import { fetchAllRecords } from "../zohoClient.js";

// Which company each Bigin contact belongs to (contact id -> company id), so
// a note written on a CONTACT can be shown as a remark on that contact's
// company in the dashboard. Kept in memory:
//   - younger than FRESH_MS      -> straight from memory.
//   - FRESH_MS .. STALE_OK_MS    -> also instant; refreshed in the background.
//   - older, or nothing cached   -> waits for Zoho.
// Optional data: if Bigin can't give contacts (e.g. the Zoho token lacks the
// Contacts read scope) callers just get an empty map and carry on.
const FRESH_MS = 60 * 1000;
const STALE_OK_MS = 10 * 60 * 1000;
const RETRY_AFTER_ERROR_MS = 60 * 1000;

let cached = null;
let cachedAt = 0;
let inFlight = null;
let lastError = null;
let lastErrorAt = 0;

function startFetch() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const rows = await fetchAllRecords("Contacts", { fields: "Account_Name" });
      const map = new Map();
      for (const c of rows || []) {
        const acc = c?.Account_Name?.id;
        if (c?.id != null && acc != null) map.set(String(c.id), String(acc));
      }
      cached = map;
      cachedAt = Date.now();
      lastError = null;
      return map;
    } catch (err) {
      lastError = err;
      lastErrorAt = Date.now();
      throw err;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export async function getContactToAccount({ force = false } = {}) {
  if (!force && cached) {
    const age = Date.now() - cachedAt;
    if (age < FRESH_MS) return cached;
    if (age < STALE_OK_MS) {
      startFetch().catch((e) => console.error("[contactsCache] background refresh failed:", e.message));
      return cached;
    }
  }
  if (!force && !cached && lastError && Date.now() - lastErrorAt < RETRY_AFTER_ERROR_MS) throw lastError;
  return startFetch();
}

startFetch().catch((err) => console.error("[contactsCache] startup warm-up failed:", err.message));