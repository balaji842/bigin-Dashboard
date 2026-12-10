import { getNotes } from "./notesCache.js";
import { getPipelines } from "./pipelinesCache.js";
import { getContactToAccount } from "./contactsCache.js";

// Follow ups: a Bigin note (on a Company, Contact or Pipeline record) whose
// TITLE starts with "Followup" and a date — any capitalisation, with or
// without spaces / "-" / "_" / ":" between the words, and the date as
// dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy, d/m/yy, yyyy-mm-dd or "15 Jan 2026":
//   Followup - 29/12/2026 · FOLLOW UP-15/01/2026 · follow-up 15.1.26 · Followup-15/01/2026-completed
// If the rest of the title says "completed" (or "complete" / "done" / "closed"),
// the follow up is marked Completed — edit the note title in Bigin to change it.
const PREFIX_RE = /^\s*follow[\s_-]*ups?\s*[-–—:_]*\s*/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE_RES = [
  { re: /^(\d{4})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/, pick: (m) => [m[1], m[2], m[3]] }, // yyyy-mm-dd
  { re: /^(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4}|\d{2})(?!\d)/, pick: (m) => [m[3], m[2], m[1]] }, // dd/mm/yyyy
  { re: /^(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.]*([a-z]{3})[a-z]*[\s\-\/.,]*(\d{4}|\d{2})(?!\d)/i, pick: (m) => [m[3], String(MONTHS.indexOf(m[2].toLowerCase()) + 1), m[1]] }, // 15 Jan 2026
];
const DONE_RE = /\b(complete[d]?|done|closed|finished)\b/i;

const plain = (v) => (v && typeof v === "object" ? String(v.name ?? v.value ?? "").trim() : String(v ?? "").trim());

// -> { date: "YYYY-MM-DD", completed: boolean } or null
export function parseFollow(title) {
  const t = String(title || "");
  const pre = PREFIX_RE.exec(t);
  if (!pre) return null;
  const rest = t.slice(pre[0].length);
  for (const { re, pick } of DATE_RES) {
    const m = re.exec(rest);
    if (!m) continue;
    let [y, mo, d] = pick(m).map(Number);
    if (y < 100) y += 2000;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) continue;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) continue; // e.g. 31/02
    return {
      date: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      completed: DONE_RE.test(rest.slice(m[0].length)),
    };
  }
  return null;
}
export const parseFollowDate = (title) => parseFollow(title)?.date || null;

export async function buildFollowUps() {
  const notes = await getNotes();
  const hits = notes.filter((n) => parseFollow(n?.Note_Title));
  if (!hits.length) return [];

  // record id -> company (name, id, SPOC)
  const company = new Map(); // accountId -> { name, spoc }
  const recordToAccount = new Map(); // deal/contact id -> accountId
  const kindOf = new Map(); // record id -> "Pipeline" | "Contacts"
  try {
    for (const d of await getPipelines({ category: "all" })) {
      const aid = d.Account_Name?.id != null ? String(d.Account_Name.id) : null;
      if (!aid) continue;
      company.set(aid, { name: plain(d.Account_Name), spoc: plain(d.Spoc) });
      if (d.id != null) { recordToAccount.set(String(d.id), aid); kindOf.set(String(d.id), "Pipeline"); }
    }
  } catch { /* names fall back to the note's own record name */ }
  try {
    for (const [cid, aid] of await getContactToAccount()) { recordToAccount.set(cid, aid); kindOf.set(cid, "Contacts"); }
  } catch { /* contact notes show the contact's name */ }

  return hits
    .map((n) => {
      const pid = n.Parent_Id?.id != null ? String(n.Parent_Id.id) : "";
      const aid = recordToAccount.get(pid) || pid;
      const source = kindOf.get(pid) || "Company";
      const info = company.get(aid);
      const donor = info?.name || (source === "Company" ? plain(n.Parent_Id) : `${plain(n.Parent_Id)} (${source})`) || "—";
      return {
        id: String(n.id),
        donor,
        source,
        followDate: parseFollow(n.Note_Title).date,
        completed: parseFollow(n.Note_Title).completed,
        title: String(n.Note_Title || "").trim(),
        remarks: String(n.Note_Content || "").trim(),
        spoc: info?.spoc || "",
        by: plain(n.Created_By) || plain(n.Owner),
        createdTime: n.Created_Time || null,
      };
    })
    .sort((a, b) => a.followDate.localeCompare(b.followDate));
}