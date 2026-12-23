import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getEvents } from "./eventsCache.js";
import { sendMail, logMail, getSpocEmails, addressProblem, isEmail, esc, mailStatus, dailyAllowance } from "./mailer.js";

// Reminder mails to SPOCs about their MEETINGS (the Meetings page: Collector Meetings,
// Department Meetings, Donor Meetings, School Visits, Grants — Bigin Events).
//
// For every meeting that has not started yet, each SPOC named on it gets three mails:
//   - the day BEFORE the meeting, 10:00 AM IST            ("before")
//   - ON the meeting day, 10:00 AM IST                    ("day")
//   - shortly before the meeting starts                   ("soon"): 1 hour before, or
//     30 minutes before for an Internal Meeting
// A SPOC with several meetings in the same mail slot gets ONE mail listing them all.
// A meeting that is already over (or has started by 10:00 AM) gets no same-day mail.
// Every real mail is copied (Cc) to Rajesh and Balaji; in test mode there is no Cc.
//
// runMeetingReminders({ mode: "daily" })  -> the 10:00 AM mails (the daily cron job)
// runMeetingReminders({ mode: "soon" })   -> the "starting soon" mails (a cron job every 10 minutes)
//
// It runs from the same link / timer as the follow-up reminders (followUpReminders.js) and
// uses the same settings: REMINDER_LIVE=1 sends to the real SPOCs; without it every mail goes
// only to REMINDER_TEST_TO (default balaji@mbyom.com), marked [TEST – for <SPOC>].

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const LOG_FILE = process.env.REMINDER_LOG_FILE
  ? process.env.REMINDER_LOG_FILE.replace(/\.json$/i, "") + "-meetings.json"
  : path.join(DATA_DIR, "reminder-meetings-log.json");
const IST = "Asia/Kolkata";
const START = 10 * 60;
const END = 12 * 60;
export const MEETING_TYPES = ["Collector Meetings", "Department Meetings", "Donor Meetings", "School Visits", "Grants", "Internal Meetings"];
// how long before the start the "starting soon" mail goes out
const leadMinutesFor = (type) => (type === "Internal Meetings" ? 30 : 60);
const leadText = (min) => (min === 60 ? "1 hour" : `${min} minutes`);
const SOON_SLACK = 15; // a mail goes out when the meeting is between (lead - 15) and lead minutes away
const CC_NAMES = ["Rajesh", "Balaji"];

/* ───────────── small helpers ───────────── */
function istParts(now) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  );
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const niceDate = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};
const timeOf = (date) => date.toLocaleTimeString("en-US", { timeZone: IST, hour: "numeric", minute: "2-digit" });
const plain = (v) => {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
  if (typeof v === "object") return String(v.name ?? v.display_value ?? v.value ?? "").trim();
  return String(v).trim();
};
// the SPOC's saved email, ignoring capital letters; falls back to the first word of a longer name
const emailFor = (map, spoc) => {
  const keys = Object.keys(map || {});
  const find = (want) => keys.find((k) => k.trim().toLowerCase() === want);
  const name = String(spoc || "").trim().toLowerCase();
  const hit = find(name) || find(name.split(/\s+/)[0]) || keys.find((k) => k.trim().toLowerCase().split(/\s+/)[0] === name);
  return hit ? map[hit] : "";
};
// Rajesh and Balaji are copied on every real reminder (never on a test, and never twice)
const ccFor = (map, to) => {
  const seen = new Set([String(to).toLowerCase()]);
  const out = [];
  for (const name of CC_NAMES) {
    const a = emailFor(map, name);
    if (isEmail(a) && !addressProblem(a) && !seen.has(a.toLowerCase())) {
      seen.add(a.toLowerCase());
      out.push(a);
    }
  }
  return out;
};
const singular = (type) => type.replace(/s$/i, "").toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ───────────── what has already been sent ───────────── */
function readLog() {
  try {
    const j = JSON.parse(fs.readFileSync(LOG_FILE, "utf8"));
    return { sent: j.sent || {}, lastRun: j.lastRun || null };
  } catch {
    return { sent: {}, lastRun: null };
  }
}
function writeLog(log) {
  try {
    const cutoff = Date.now() - 90 * 86400000;
    for (const [k, v] of Object.entries(log.sent)) if (Date.parse(v.at) < cutoff) delete log.sent[k];
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.writeFileSync(`${LOG_FILE}.tmp`, JSON.stringify(log, null, 2));
    fs.renameSync(`${LOG_FILE}.tmp`, LOG_FILE);
  } catch (e) {
    console.error("[meeting-reminders] couldn't save the log:", e.message);
  }
}

/* ───────────── the mail ───────────── */
export function buildMeetingEmail({ spoc, kind, meetingDay, items, live, realEmail, leadMin = 60 }) {
  const nice = niceDate(meetingDay);
  const soon = kind === "soon";
  const when = soon ? `starting in ${leadText(leadMin)}, today at ${items[0].startText}` : kind === "before" ? `tomorrow, ${nice}` : `today, ${nice}`;
  const n = items.length;
  const word = kind === "before" ? "tomorrow" : "today";
  const base = soon
    ? n === 1
      ? `Meeting in ${leadText(leadMin)} (${items[0].startText}): ${items[0].title}`
      : `${n} meetings in ${leadText(leadMin)}`
    : n === 1
    ? `Meeting ${word} (${nice}): ${items[0].title}`
    : `${n} meetings ${word} (${nice})`;
  const subject = live ? base : `[TEST – for ${spoc}] ${base}`;
  const appUrl = String(process.env.APP_URL || "https://bigin-dashboard.onrender.com").replace(/\/+$/, "");
  const sign = process.env.MAIL_SIGN_NAME || "CRM Technical Team";
  const cell = (inner, extra = "") => `<td style="padding:10px 12px;font-size:14px;color:#1f2937;border-bottom:1px solid #e6ebf3;vertical-align:top;${extra}">${inner}</td>`;
  const th = (t) => `<th align="left" style="padding:10px 12px;background:#0f1b3d;color:#ffffff;font-size:12px;font-weight:600;text-align:left">${t}</th>`;
  const clip = (s) => (s.length > 300 ? `${s.slice(0, 300)}…` : s);
  const dash = (s) => (s ? esc(clip(s)).replace(/\n/g, "<br>") : "—");
  const whenText = (it) => `${esc(niceDate(meetingDay))}<br>${esc(it.timeText)}`;
  const rows = items
    .map((it) => `<tr>${cell(esc(it.type), "white-space:nowrap;")}${cell(`<strong style="color:#0f1b3d">${esc(it.title || "(untitled)")}</strong>`)}${cell(whenText(it), "white-space:nowrap;")}${cell(dash(it.venue))}${cell(dash(it.agenda))}</tr>`)
    .join("");
  const banner = live
    ? ""
    : `<div style="background:#fef7e0;color:#5f4b00;padding:10px 14px;font-size:13px;border-bottom:1px solid #f0e2a8">TEST MODE: when live, this mail goes to ${esc(spoc)}${realEmail ? ` (${esc(realEmail)})` : " (no email saved yet)"}, with Rajesh and Balaji in Cc.</div>`;
  const intro = n === 1 ? `a ${esc(singular(items[0].type))}` : `${n} meetings`;
  const lead = soon ? `This is a reminder that you have ${intro} ${esc(when)}.` : `This is a reminder that you have ${intro} <b>${esc(when)}</b>.`;
  const html =
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f6fb">` +
    `<div style="background:#f4f6fb;padding:12px 6px;font-family:Inter,Segoe UI,Arial,sans-serif"><div style="max-width:760px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e6ebf3;overflow:hidden">` +
    `<div style="background:#0f1b3d;color:#ffffff;padding:16px;font-size:16px;font-weight:600">${soon ? "Meeting starting soon" : "Meeting reminder"}</div>${banner}` +
    `<div style="padding:20px 16px;font-size:15px;line-height:1.6;color:#1f2937">` +
    `<p style="margin:0 0 12px">Dear ${esc(spoc)},</p>` +
    `<p style="margin:0 0 12px">${lead}</p>` +
    `<div style="overflow-x:auto;margin:12px 0;border:1px solid #e6ebf3;border-radius:10px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse"><thead><tr>${th("Type")}${th("Meeting")}${th("Date &amp; time")}${th("Venue")}${th("Agenda")}</tr></thead><tbody>${rows}</tbody></table></div>` +
    `<p style="margin:16px 0"><a href="${esc(appUrl)}/meetings" style="background:#0b57d0;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:999px;font-size:14px;font-weight:600">Open Meetings</a></p>` +
    `<p style="margin:0">Regards,<br>${esc(sign)}</p></div>` +
    `<div style="padding:14px 16px;background:#f8fafc;color:#94a3b8;font-size:12px">This is an automated notification from the NSNOP CRM dashboard. Please do not reply to this email.</div>` +
    `</div></div></body></html>`;
  const text =
    `${live ? "" : `[TEST MODE – goes to ${spoc} when live]\n\n`}Dear ${spoc},\n\nThis is a reminder that you have ${n === 1 ? `a ${singular(items[0].type)}` : `${n} meetings`} ${when}.\n\n` +
    items.map((it, i) => `${i + 1}. ${it.type}: ${it.title || "(untitled)"} - ${nice}, ${it.timeText}${it.venue ? ` - ${it.venue}` : ""}${it.agenda ? ` - ${clip(it.agenda)}` : ""}`).join("\n") +
    `\n\nOpen Meetings: ${appUrl}/meetings\n\nRegards,\n${sign}\n\nThis is an automated notification. Please do not reply to this email.`;
  return { subject, html, text };
}

/* ───────────── the job ───────────── */
// mode "daily": the 10:00 AM mails (day before + meeting day), sent only 10:00-12:00 IST.
// mode "soon":  the "starting soon" mails (1 hour / 30 minutes before the meeting).
// dry = only report what WOULD be sent. ignoreWindow = ignore the time window (manual testing):
//   in "soon" mode that means every meeting starting within its lead time, not just the last 15 minutes of it.
export async function runMeetingReminders({ now = new Date(), ignoreWindow = false, dry = false, mode = "daily" } = {}) {
  const { day, minutes } = istParts(now);
  const live = process.env.REMINDER_LIVE === "1";
  const testTo = String(process.env.REMINDER_TEST_TO || "balaji@mbyom.com").trim();
  const result = { mode, day, live, dry, sent: [], wouldSend: [], skipped: [], failed: [] };
  if (mode === "daily" && !ignoreWindow && (minutes < START || minutes >= END)) {
    result.notRun = "Outside the 10:00 AM - 12:00 noon IST sending window.";
    return result;
  }
  if (!dry && !mailStatus().configured) {
    result.notRun = "Mail isn't set up on the server (see the mail settings).";
    return result;
  }
  const events = await getEvents({ force: true }); // so a meeting moved or edited a minute ago is respected
  const tomorrow = addDays(day, 1);
  const log = readLog();
  const emails = getSpocEmails();

  const groups = new Map(); // "spoc|kind[|lead]" -> { spoc, kind, meetingDay, leadMin, to, cc, realEmail, items, keys }
  for (const e of events) {
    const type = plain(e.Meeting_Update_Tracker);
    if (!MEETING_TYPES.includes(type)) continue;
    const startAt = e.Start_DateTime ? new Date(e.Start_DateTime) : null;
    if (!startAt || Number.isNaN(startAt.getTime())) continue;
    const meetingDay = istParts(startAt).day;
    const title = plain(e.Event_Title);
    let kind = null;
    let leadMin = 0;
    if (mode === "soon") {
      leadMin = leadMinutesFor(type);
      const away = (startAt.getTime() - now.getTime()) / 60000; // minutes until the meeting
      if (away <= 0 || away > leadMin) continue;
      if (!ignoreWindow && away <= leadMin - SOON_SLACK) continue;
      kind = "soon";
    } else {
      kind = meetingDay === day ? "day" : meetingDay === tomorrow ? "before" : null;
      if (!kind) continue;
      if (kind === "day" && startAt.getTime() <= now.getTime()) {
        result.skipped.push({ meeting: title, type, kind, reason: "already started or over" });
        continue;
      }
    }
    const endAt = e.End_DateTime ? new Date(e.End_DateTime) : null;
    const timeText = endAt && !Number.isNaN(endAt.getTime()) ? `${timeOf(startAt)} – ${timeOf(endAt)}` : timeOf(startAt);
    const spocs = [...new Set((Array.isArray(e.SPOC) ? e.SPOC : e.SPOC ? [e.SPOC] : []).map(plain).filter(Boolean))];
    if (spocs.length === 0) {
      result.skipped.push({ meeting: title, type, kind, reason: "no SPOC on the meeting" });
      continue;
    }
    const item = { title, type, timeText, startText: timeOf(startAt), venue: plain(e.Venue), agenda: plain(e.Agenda) };
    for (const spoc of spocs) {
      // a soon mail is tied to the exact start time, so a rescheduled meeting gets a fresh reminder
      const key = kind === "soon" ? `${e.id}|soon|${startAt.toISOString()}|${spoc.toLowerCase()}` : `${e.id}|${kind}|${meetingDay}|${spoc.toLowerCase()}`;
      if (log.sent[key]) {
        result.skipped.push({ meeting: title, type, kind, spoc, reason: "already sent" });
        continue;
      }
      const realEmail = emailFor(emails, spoc);
      if (!isEmail(realEmail)) {
        result.skipped.push({ meeting: title, type, kind, spoc, reason: `no email saved for ${spoc}` });
        continue;
      }
      const to = live ? realEmail : testTo;
      const problem = addressProblem(to);
      if (problem) {
        result.skipped.push({ meeting: title, type, kind, spoc, reason: problem });
        continue;
      }
      const gk = `${spoc.toLowerCase()}|${kind}|${leadMin}`;
      if (!groups.has(gk)) groups.set(gk, { spoc, kind, meetingDay, leadMin, to, cc: live ? ccFor(emails, to) : [], realEmail, items: [], keys: [] });
      const g = groups.get(gk);
      g.items.push(item);
      g.keys.push(key);
    }
  }

  for (const g of groups.values()) {
    g.items.sort((a, b) => a.startText.localeCompare(b.startText));
    if (dry) {
      result.wouldSend.push({ spoc: g.spoc, to: g.to, cc: g.cc, kind: g.kind, meetingDay: g.meetingDay, meetings: g.items.map((i) => `${i.type}: ${i.title} (${i.timeText})`) });
      continue;
    }
    if (!dailyAllowance(1).ok) {
      result.failed.push({ spoc: g.spoc, kind: g.kind, error: "today's mail limit reached" });
      continue;
    }
    const mail = buildMeetingEmail({ spoc: g.spoc, kind: g.kind, meetingDay: g.meetingDay, items: g.items, live, realEmail: g.realEmail, leadMin: g.leadMin });
    try {
      await sendMail({ to: g.to, toName: g.spoc, cc: g.cc, subject: mail.subject, html: mail.html, text: mail.text });
      const at = new Date().toISOString();
      for (const k of g.keys) log.sent[k] = { at, to: g.to, spoc: g.spoc, live };
      writeLog(log); // remembered straight away, so a crash can't make it send twice
      logMail({ ok: true, kind: "meeting reminder", spoc: g.spoc, to: g.to, cc: g.cc, subject: mail.subject, donors: g.items.length });
      result.sent.push({ spoc: g.spoc, to: g.to, cc: g.cc, kind: g.kind, meetings: g.items.map((i) => `${i.type}: ${i.title}`) });
    } catch (err) {
      logMail({ ok: false, kind: "meeting reminder", spoc: g.spoc, to: g.to, subject: mail.subject, error: err.message });
      result.failed.push({ spoc: g.spoc, kind: g.kind, error: err.message });
      if (err.status === 401 || err.status === 503) break; // would fail for everyone
    }
    await sleep(150);
  }
  if (!dry && (groups.size > 0 || mode === "daily")) {
    log.lastRun = { at: new Date().toISOString(), mode, day, live, sent: result.sent.length, skipped: result.skipped.length, failed: result.failed.length };
    writeLog(log);
  }
  return result;
}
