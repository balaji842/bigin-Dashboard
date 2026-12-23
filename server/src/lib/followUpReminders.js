import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getNotes } from "./notesCache.js";
import { buildFollowUps } from "./followUps.js";
import { sendMail, logMail, getSpocEmails, addressProblem, isEmail, esc, mailStatus, dailyAllowance } from "./mailer.js";

// Follow-up reminder mails to SPOCs.
//
// A follow-up is a Bigin note titled "Followup - dd/mm/yyyy" (see followUps.js). For every follow-up
// that is NOT completed, its SPOC gets two mails, both at about 10:00 AM IST:
//   - the day BEFORE the follow-up date ("before")
//   - ON the follow-up date ("day")
// Completed follow-ups (note title says completed / done / closed) and overdue ones get nothing.
// A SPOC with several follow-ups on the same day gets ONE mail listing them all.
//
// Settings (server/.env on your PC, Environment on Render):
//   REMINDER_LIVE=1     send to the real SPOCs. Without it the job is in TEST MODE: every mail goes
//                       only to REMINDER_TEST_TO (default balaji@mbyom.com), marked [TEST – for <SPOC>].
//   REMINDER_TEST_TO    where test-mode mails go
//   REMINDER_KEY        secret for the link /api/crm-analysis/follow-ups/send-reminders?key=...
//                       (the link is switched off while this is not set)
//   REMINDER_SCHEDULER=0  stop the built-in 10:00 AM timer (use only the link)
//   REMINDER_LOG_FILE   where sent reminders are remembered (default server/data/reminder-log.json;
//                       point it at a Render Disk so a redeploy can't make it forget)
//   APP_URL             the dashboard address used in the "Open Follow ups" button

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const LOG_FILE = process.env.REMINDER_LOG_FILE || path.join(DATA_DIR, "reminder-log.json");
const IST = "Asia/Kolkata";
const START = 10 * 60; // reminders go out from 10:00 AM IST ...
const END = 12 * 60; // ... and a late-waking server may still send until 12:00 noon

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
// the SPOC's saved email, ignoring capital letters
const emailFor = (map, spoc) => {
  const want = String(spoc || "").trim().toLowerCase();
  const hit = Object.keys(map || {}).find((k) => k.trim().toLowerCase() === want);
  return hit ? map[hit] : "";
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// every real reminder is copied to Rajesh and Balaji (never on a test mail, never twice)
const ccFor = (map, to) => {
  const keys = Object.keys(map || {});
  const seen = new Set([String(to).toLowerCase()]);
  const out = [];
  for (const name of ["rajesh", "balaji"]) {
    const k = keys.find((x) => x.trim().toLowerCase() === name) || keys.find((x) => x.trim().toLowerCase().split(/\s+/)[0] === name);
    const a = k ? map[k] : "";
    if (isEmail(a) && !addressProblem(a) && !seen.has(a.toLowerCase())) {
      seen.add(a.toLowerCase());
      out.push(a);
    }
  }
  return out;
};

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
    console.error("[reminders] couldn't save the reminder log:", e.message);
  }
}

/* ───────────── the mail ───────────── */
function buildReminderEmail({ spoc, kind, followDate, items, live, realEmail }) {
  const nice = niceDate(followDate);
  const when = kind === "before" ? `tomorrow, ${nice}` : `today, ${nice}`;
  const n = items.length;
  const base = n === 1 ? `Follow-up ${kind === "before" ? "tomorrow" : "today"} (${nice}): ${items[0].donor}` : `${n} follow-ups ${kind === "before" ? "tomorrow" : "today"} (${nice})`;
  const subject = live ? base : `[TEST – for ${spoc}] ${base}`;
  const appUrl = String(process.env.APP_URL || "https://bigin-dashboard.onrender.com").replace(/\/+$/, "");
  const sign = process.env.MAIL_SIGN_NAME || "CRM Technical Team";
  const cell = (inner, extra = "") => `<td style="padding:10px 12px;font-size:14px;color:#1f2937;border-bottom:1px solid #e6ebf3;vertical-align:top;${extra}">${inner}</td>`;
  const th = (t) => `<th align="left" style="padding:10px 12px;background:#0f1b3d;color:#ffffff;font-size:12px;font-weight:600;text-align:left">${t}</th>`;
  const clip = (s) => (s.length > 400 ? `${s.slice(0, 400)}…` : s);
  const rows = items
    .map((it) => `<tr>${cell(`<strong style="color:#0f1b3d">${esc(it.donor)}</strong>`)}${cell(esc(nice), "white-space:nowrap;")}${cell(it.remarks ? esc(clip(it.remarks)).replace(/\n/g, "<br>") : "—")}${cell(esc(it.by || "—"))}</tr>`)
    .join("");
  const banner = live
    ? ""
    : `<div style="background:#fef7e0;color:#5f4b00;padding:10px 14px;font-size:13px;border-bottom:1px solid #f0e2a8">TEST MODE: when live, this mail goes to ${esc(spoc)}${realEmail ? ` (${esc(realEmail)})` : " (no email saved yet)"}, with Rajesh and Balaji in Cc.</div>`;
  const html =
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f6fb">` +
    `<div style="background:#f4f6fb;padding:12px 6px;font-family:Inter,Segoe UI,Arial,sans-serif"><div style="max-width:700px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e6ebf3;overflow:hidden">` +
    `<div style="background:#0f1b3d;color:#ffffff;padding:16px;font-size:16px;font-weight:600">Follow-up reminder</div>${banner}` +
    `<div style="padding:20px 16px;font-size:15px;line-height:1.6;color:#1f2937">` +
    `<p style="margin:0 0 12px">Dear ${esc(spoc)},</p>` +
    `<p style="margin:0 0 12px">This is a reminder that you have ${n === 1 ? "a donor follow-up" : `${n} donor follow-ups`} <b>${esc(when)}</b>.</p>` +
    `<div style="overflow-x:auto;margin:12px 0;border:1px solid #e6ebf3;border-radius:10px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse"><thead><tr>${th("Donor")}${th("Follow-up date")}${th("Remarks")}${th("Noted by")}</tr></thead><tbody>${rows}</tbody></table></div>` +
    `<p style="margin:16px 0"><a href="${esc(appUrl)}/meetings" style="background:#0b57d0;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:999px;font-size:14px;font-weight:600">Open Follow ups</a></p>` +
    `<p style="margin:0">Regards,<br>${esc(sign)}</p></div>` +
    `<div style="padding:14px 16px;background:#f8fafc;color:#94a3b8;font-size:12px">This is an automated notification from the NSNOP CRM dashboard. Please do not reply to this email.</div>` +
    `</div></div></body></html>`;
  const text =
    `${live ? "" : `[TEST MODE – goes to ${spoc} when live]\n\n`}Dear ${spoc},\n\nThis is a reminder that you have ${n === 1 ? "a donor follow-up" : `${n} donor follow-ups`} ${when}.\n\n` +
    items.map((it, i) => `${i + 1}. ${it.donor} - ${nice}${it.remarks ? ` - ${clip(it.remarks)}` : ""}`).join("\n") +
    `\n\nOpen Follow ups: ${appUrl}/meetings\n\nRegards,\n${sign}\n\nThis is an automated notification. Please do not reply to this email.`;
  return { subject, html, text };
}

/* ───────────── the job ───────────── */
// dry = only report what WOULD be sent. ignoreWindow = run outside 10:00-12:00 IST (manual testing).
export async function runReminders({ now = new Date(), ignoreWindow = false, dry = false } = {}) {
  const { day, minutes } = istParts(now);
  const live = process.env.REMINDER_LIVE === "1";
  const testTo = String(process.env.REMINDER_TEST_TO || "balaji@mbyom.com").trim();
  const result = { day, live, dry, sent: [], wouldSend: [], skipped: [], failed: [] };
  if (!ignoreWindow && (minutes < START || minutes >= END)) {
    result.notRun = "Outside the 10:00 AM - 12:00 noon IST sending window.";
    return result;
  }
  if (!dry && !mailStatus().configured) {
    result.notRun = "Mail isn't set up on the server (see the mail settings).";
    return result;
  }
  try {
    await getNotes({ force: true }); // so a follow-up edited to "completed" a minute ago is respected
  } catch (e) {
    console.error("[reminders] notes refresh failed, using the saved copy:", e.message);
  }
  const followUps = await buildFollowUps();
  const tomorrow = addDays(day, 1);
  const log = readLog();
  const emails = getSpocEmails();

  const groups = new Map(); // "spoc|kind" -> { spoc, kind, followDate, to, realEmail, items, keys }
  for (const f of followUps) {
    if (f.completed) continue;
    const kind = f.followDate === day ? "day" : f.followDate === tomorrow ? "before" : null;
    if (!kind) continue;
    const key = `${f.id}|${kind}|${f.followDate}`;
    if (log.sent[key]) {
      result.skipped.push({ donor: f.donor, kind, reason: "already sent" });
      continue;
    }
    if (!f.spoc) {
      result.skipped.push({ donor: f.donor, kind, reason: "no SPOC on the donor's pipeline" });
      continue;
    }
    const realEmail = emailFor(emails, f.spoc);
    if (!isEmail(realEmail)) {
      result.skipped.push({ donor: f.donor, kind, spoc: f.spoc, reason: `no email saved for ${f.spoc}` });
      continue;
    }
    const to = live ? realEmail : testTo;
    const problem = addressProblem(to);
    if (problem) {
      result.skipped.push({ donor: f.donor, kind, spoc: f.spoc, reason: problem });
      continue;
    }
    const gk = `${f.spoc.toLowerCase()}|${kind}`;
    if (!groups.has(gk)) groups.set(gk, { spoc: f.spoc, kind, followDate: f.followDate, to, realEmail, items: [], keys: [] });
    const g = groups.get(gk);
    g.items.push(f);
    g.keys.push(key);
  }

  for (const g of groups.values()) {
    if (dry) {
      result.wouldSend.push({ spoc: g.spoc, to: g.to, kind: g.kind, followDate: g.followDate, donors: g.items.map((i) => i.donor) });
      continue;
    }
    if (!dailyAllowance(1).ok) {
      result.failed.push({ spoc: g.spoc, kind: g.kind, error: "today's mail limit reached" });
      continue;
    }
    const mail = buildReminderEmail({ spoc: g.spoc, kind: g.kind, followDate: g.followDate, items: g.items, live, realEmail: g.realEmail });
    try {
      await sendMail({ to: g.to, toName: g.spoc, cc: live ? ccFor(emails, g.to) : [], subject: mail.subject, html: mail.html, text: mail.text });
      const at = new Date().toISOString();
      for (const k of g.keys) log.sent[k] = { at, to: g.to, spoc: g.spoc, live };
      writeLog(log); // remembered straight away, so a crash can't make it send twice
      logMail({ ok: true, kind: "follow-up reminder", spoc: g.spoc, to: g.to, subject: mail.subject, donors: g.items.length });
      result.sent.push({ spoc: g.spoc, to: g.to, kind: g.kind, donors: g.items.map((i) => i.donor) });
    } catch (err) {
      logMail({ ok: false, kind: "follow-up reminder", spoc: g.spoc, to: g.to, subject: mail.subject, error: err.message });
      result.failed.push({ spoc: g.spoc, kind: g.kind, error: err.message });
      if (err.status === 401 || err.status === 503) break; // would fail for everyone
    }
    await sleep(150);
  }
  if (!dry) {
    log.lastRun = { at: new Date().toISOString(), day, live, sent: result.sent.length, skipped: result.skipped.length, failed: result.failed.length };
    writeLog(log);
  }
  return result;
}

/* ───────────── the 10:00 AM timer ───────────── */
let started = false;
let lastRunDay = null;
export function startReminderScheduler() {
  if (started || process.env.REMINDER_SCHEDULER === "0") return;
  started = true;
  const tick = async () => {
    const { day, minutes } = istParts(new Date());
    if (minutes < START || minutes >= END || lastRunDay === day) return;
    lastRunDay = day;
    try {
      const r = await runReminders();
      try {
        const { runMeetingReminders } = await import("./meetingReminders.js");
        const m = await runMeetingReminders();
        console.log(`[reminders] meetings ${day}: sent ${m.sent.length}, skipped ${m.skipped.length}, failed ${m.failed.length}${m.live ? "" : " (test mode)"}`);
      } catch (e) {
        console.error("[reminders] meeting reminders failed:", e.message);
      }
      console.log(`[reminders] ${day}: sent ${r.sent.length}, skipped ${r.skipped.length}, failed ${r.failed.length}${r.live ? "" : " (test mode)"}`);
    } catch (e) {
      lastRunDay = null; // try again at the next tick
      console.error("[reminders] run failed:", e.message);
    }
  };
  setInterval(tick, 5 * 60 * 1000).unref?.();
  setTimeout(tick, 30 * 1000).unref?.();
  console.log("[reminders] follow-up reminder timer started (10:00 AM IST)");
}
