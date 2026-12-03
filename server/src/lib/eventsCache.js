import { fetchAllRecords } from "../zohoClient.js";

// Bigin Events (Activities -> Events), kept in memory for the Meetings page.
// The page's four tabs are the Bigin views Collector Meetings, Department
// Meetings, Donor Meetings and School Visits — each one is simply the Events
// whose "Meeting Update Tracker" field equals the view's name.
//   - younger than FRESH_MS -> straight from memory
//   - older, or nothing cached -> pulled fresh from Zoho (a second or two);
//     if Zoho fails, the last copy is used instead.
const FRESH_MS = 20 * 1000;
const FIELDS =
  "Event_Title,Start_DateTime,End_DateTime,Meeting_Update_Tracker,SPOC,Venue,Agenda,Action_Items,Document_MoM,Owner,What_Id,Who_Id";

let cached = null;
let cachedAt = 0;
let inFlight = null;

async function pull() {
  try {
    return await fetchAllRecords("Events", { fields: FIELDS });
  } catch (err) {
    if (err.status !== 400) throw err;
    console.warn("[eventsCache] Bigin rejected the Events field list; retrying with Bigin's default fields.");
    return fetchAllRecords("Events", { fields: false });
  }
}

function startFetch() {
  if (inFlight) return inFlight;
  inFlight = pull()
    .then((rows) => {
      cached = rows;
      cachedAt = Date.now();
      return rows;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export async function getEvents({ force = false } = {}) {
  if (!force && cached && Date.now() - cachedAt < FRESH_MS) return cached;
  try {
    return await startFetch();
  } catch (err) {
    if (cached) {
      console.error("[eventsCache] refresh failed, using the last copy:", err.message);
      return cached;
    }
    throw err;
  }
}