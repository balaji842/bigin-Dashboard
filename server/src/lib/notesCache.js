import { fetchAllNotes } from "../zohoClient.js";

// Bigin Notes, kept in memory — the same idea as pipelinesCache.js, so the
// Overview page never waits on Zoho for them:
//   - younger than FRESH_MS      -> straight from memory.
//   - older, or nothing cached   -> pulled fresh from Zoho.
//
// Notes are a "nice to have" next to the pipeline data, so a failure here
// (for example the Zoho token not having the notes permission) must never
// break anything else: after a failed pull the error is remembered for a
// minute and re-thrown straight away instead of hitting Zoho again on
// every request.

// Short on purpose: a note added in Bigin should show up within seconds.
// Older than this, the next request waits for a fresh pull (a second or two);
// if Zoho fails, the last copy is used instead.
const FRESH_MS = 10 * 1000;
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
      const notes = await fetchAllNotes();
      cached = notes;
      cachedAt = Date.now();
      lastError = null;
      return notes;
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

export async function getNotes({ force = false } = {}) {
  if (!force && cached && Date.now() - cachedAt < FRESH_MS) return cached;
  if (!force && !cached && lastError && Date.now() - lastErrorAt < RETRY_AFTER_ERROR_MS) {
    throw lastError;
  }
  try {
    return await startFetch();
  } catch (err) {
    if (cached) {
      console.error("[notesCache] refresh failed, using the last copy:", err.message);
      return cached;
    }
    throw err;
  }
}

export function invalidateNotesCache() {
  cached = null;
  cachedAt = 0;
}

// Warm at startup (a failure is just logged).
startFetch().catch((err) => console.error("[notesCache] startup warm-up failed:", err.message));