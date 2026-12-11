import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import axios from "axios";
import nodemailer from "nodemailer";

// Sending the "donors stuck in a stage" mails to SPOCs, through Resend.
//
// Three ways to send. Microsoft Graph is used when MS_CLIENT_ID is set (works on Render's
// free plan, which blocks SMTP), else SMTP when SMTP_HOST is set, else Resend:
//   M) Microsoft 365 / Outlook through Microsoft Graph (HTTPS, free, sends from your mailbox):
//        MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET   from an Azure app registration with the
//        Microsoft Graph APPLICATION permission Mail.Send (admin consent granted)
//        MAIL_FROM_EMAIL  the mailbox to send from, e.g. balaji@mbyom.com
//   A) SMTP through your own mailbox - free, no domain setup:
//        SMTP_HOST   smtp.office365.com (Outlook / Microsoft 365)  or  smtp.gmail.com (Gmail / Google Workspace)
//        SMTP_PORT   587 (default)
//        SMTP_USER   balaji@mbyom.com
//        SMTP_PASS   the mailbox password (Gmail: an App Password)
//        MAIL_FROM_EMAIL  the same address as SMTP_USER
//   B) Resend API (needs a verified domain): RESEND_API_KEY
// Settings (server/.env — never in the code, never in GitHub):
//   RESEND_API_KEY       the Resend API key (starts with re_)
//   MAIL_FROM_EMAIL       an address on a domain you have VERIFIED in Resend (Domains), e.g. crm@mbyom.com
//   MAIL_FROM_NAME        optional, shown as the sender's name (default "NSNOP CRM")
//   MAIL_REPLY_TO         optional, where replies go
//   MAIL_ALLOWED_DOMAINS  optional, e.g. "mbyom.com" — mail may then only go to those domains
//                         (strongly recommended: the dashboard has no login, so anyone who can
//                         open it can use this to send mail)
//   MAIL_DAILY_LIMIT      optional, most mails per day through the dashboard (default 100; Gmail allows about 500 a day, Microsoft 365 about 10,000)
// Resend's free plan: 3,000 mails a month, 100 a day. Until a domain is verified Resend only
// delivers to your own account email, so verify the domain first (SPF + DKIM records).

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const EMAILS_FILE = path.join(DATA_DIR, "spoc-emails.json");
const LOG_FILE = path.join(DATA_DIR, "mail-log.jsonl");
const RESEND_URL = "https://api.resend.com/emails";

export const LIMITS = { recipients: 50, dealsPerRecipient: 300, subject: 200, body: 30000, cc: 5 };

/* ───────────────────────── small helpers ───────────────────────── */

export const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const isEmail = (s) => {
  const v = String(s || "").trim();
  return v.length <= 254 && /^[^\s@<>()[\]\\",;:]+@[^\s@<>()[\]\\",;:]+\.[^\s@<>()[\]\\",;:]{2,}$/.test(v);
};

const inr = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
const crore = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return inr(v);
};

// calendar day (Asia/Kolkata) of an ISO timestamp -> "YYYY-MM-DD"
const istDay = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const fmtDate = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
// whole calendar days between a timestamp and now, counted on the Asia/Kolkata calendar
const dayNumber = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};
const daysSince = (iso, now = new Date()) => {
  const a = istDay(iso);
  const b = istDay(now.toISOString());
  if (!a || !b) return null;
  return Math.max(0, dayNumber(b) - dayNumber(a));
};
const agoText = (days) => (days == null ? "" : days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`);

/* ───────────────────────── configuration ───────────────────────── */

const allowedDomains = () =>
  String(process.env.MAIL_ALLOWED_DOMAINS || "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);

const useGraph = () => !!String(process.env.MS_CLIENT_ID || "").trim();
const useSmtp = () => !useGraph() && !!String(process.env.SMTP_HOST || "").trim();

// What the dashboard may show (never the key itself).
export function mailStatus() {
  const configured = (useGraph() ? !!(process.env.MS_TENANT_ID && process.env.MS_CLIENT_SECRET) : useSmtp() ? !!(process.env.SMTP_USER && process.env.SMTP_PASS) : !!process.env.RESEND_API_KEY) && isEmail(process.env.MAIL_FROM_EMAIL);
  return {
    configured,
    fromEmail: isEmail(process.env.MAIL_FROM_EMAIL) ? process.env.MAIL_FROM_EMAIL.trim() : null,
    fromName: process.env.MAIL_FROM_NAME || "NSNOP CRM",
    allowedDomains: allowedDomains(),
    missing: (useGraph()
      ? [!process.env.MS_TENANT_ID && "MS_TENANT_ID", !process.env.MS_CLIENT_SECRET && "MS_CLIENT_SECRET"]
      : useSmtp()
      ? [!process.env.SMTP_USER && "SMTP_USER", !process.env.SMTP_PASS && "SMTP_PASS"]
      : [!process.env.RESEND_API_KEY && "RESEND_API_KEY"]
    ).concat([!isEmail(process.env.MAIL_FROM_EMAIL) && "MAIL_FROM_EMAIL"]).filter(Boolean),
  };
}

// null when the address may be used, otherwise why not
export function addressProblem(email) {
  if (!isEmail(email)) return `"${String(email).slice(0, 60)}" is not a valid email address`;
  const domains = allowedDomains();
  if (domains.length && !domains.includes(String(email).trim().toLowerCase().split("@")[1])) {
    return `${email} is outside the allowed domains (${domains.join(", ")})`;
  }
  return null;
}

/* ───────────────────────── saved SPOC email addresses ───────────────────────── */

let emailCache = null;
function loadEmails() {
  if (emailCache) return emailCache;
  try {
    emailCache = JSON.parse(fs.readFileSync(EMAILS_FILE, "utf8"));
  } catch {
    emailCache = {};
  }
  return emailCache;
}
export const getSpocEmails = () => ({ ...loadEmails() });

// Saves (or, with an empty email, forgets) one SPOC's address.
export function saveSpocEmail(spoc, email) {
  const all = loadEmails();
  const key = String(spoc || "").trim();
  if (!key) throw Object.assign(new Error("spoc is required"), { status: 400 });
  if (String(email || "").trim() === "") delete all[key];
  else {
    const problem = addressProblem(email);
    if (problem) throw Object.assign(new Error(problem), { status: 400 });
    all[key] = String(email).trim();
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${EMAILS_FILE}.tmp`, JSON.stringify(all, null, 2));
  fs.renameSync(`${EMAILS_FILE}.tmp`, EMAILS_FILE);
  return { ...all };
}

/* ───────────────────────── the message body: keep it safe ───────────────────────── */

const ALLOWED_TAGS = ["p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li", "a", "div", "span"];
const DROP_WITH_CONTENT = "script|style|iframe|object|embed|svg|math|template|noscript";

// The body is typed in the browser (contenteditable), so it is cleaned here before it goes
// into an email: only simple formatting survives, links must be http(s)/mailto, and
// everything else (scripts, styles, event handlers, other tags) is removed.
export function sanitizeBody(input) {
  let s = String(input ?? "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(new RegExp(`<(${DROP_WITH_CONTENT})\\b[\\s\\S]*?<\\/\\1\\s*>`, "gi"), "");
  s = s.replace(new RegExp(`<\\/?(${DROP_WITH_CONTENT}|link|meta|base|form|input|button|textarea|select)\\b[^>]*>`, "gi"), "");
  s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (_m, close, rawTag, attrs) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.includes(tag)) return "";
    if (close) return tag === "br" ? "" : `</${tag}>`;
    if (tag === "br") return "<br>";
    if (tag === "a") {
      const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      const href = (m ? m[1] ?? m[2] : "").trim();
      // quotes and angle brackets are escaped; "&" is left alone because the browser already wrote entities as &amp;
      const safeHref = href.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return /^(https?:\/\/|mailto:)/i.test(href) ? `<a href="${safeHref}" style="color:#0b57d0" target="_blank" rel="noopener noreferrer">` : "<a>";
    }
    return `<${tag}>`;
  });
  // a "<" that is not part of a tag we kept is just text
  s = s.replace(new RegExp(`<(?!\\/?(?:${ALLOWED_TAGS.join("|")})\\b)`, "gi"), "&lt;");
  return s;
}

/* ───────────────────────── building one SPOC's email ───────────────────────── */

// rows: [{ account, amount, createdTime, stage, platform, kam }]
export function buildTableHtml(rows, now = new Date()) {
  // The full table, wrapped in a box that scrolls sideways on a phone (touch-drag),
  // so nothing is cut off. min-width keeps the columns readable instead of squashed.
  const th = (t, align = "left") =>
    `<th class="tc" align="${align}" style="padding:10px 12px;background:#0f1b3d;color:#ffffff;font-size:12px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;text-align:${align}">${t}</th>`;
  const body = rows
    .map((r, i) => {
      const days = r.createdTime ? daysSince(r.createdTime, now) : null;
      const bg = i % 2 ? "#f4f6fb" : "#ffffff";
      const td = (inner, extra = "") => `<td class="tc" style="padding:10px 12px;font-size:14px;color:#1f2937;border-bottom:1px solid #e6ebf3;background:${bg};vertical-align:top;${extra}">${inner}</td>`;
      return `<tr>${td(i + 1, "color:#94a3b8;")}${td(`<strong style="color:#0f1b3d">${esc(r.account)}</strong>`)}${td(esc(inr(r.amount)), "text-align:right;white-space:nowrap;")}${td(
        r.createdTime ? `${esc(fmtDate(r.createdTime))}<div style="color:#ef4444;font-size:12px;margin-top:2px">${esc(agoText(days))}</div>` : "—",
        ""
      )}${td(esc(r.stage || "—"))}${td(esc(r.platform || "—"))}</tr>`;
    })
    .join("");
  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  return (
    `<div class="tw" style="overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%;margin:12px 0;border:1px solid #e6ebf3;border-radius:10px">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;table-layout:auto">` +
    `<thead><tr>${th("#")}${th("Donor")}${th("Amount", "right")}${th("Created")}${th("Stage")}${th("Platform")}</tr></thead>` +
    `<tbody>${body}</tbody>` +
    `<tfoot><tr><td colspan="6" style="padding:10px 12px;font-size:13px;color:#475569;background:#f8fafc">${rows.length} donor${rows.length === 1 ? "" : "s"} · total ${esc(inr(total))}</td></tr></tfoot>` +
    `</table></div>`
  );
}

// {{spoc}} {{count}} {{total}} {{donors}} {{table}} in a template or in what you typed
function fillTokens(text, ctx, asHtml) {
  // braces are neutralised so a donor's name can never act as a {{token}} itself
  const val = (v) => (asHtml ? esc(v) : String(v)).replace(/\{\{/g, asHtml ? "&#123;&#123;" : "{ {");
  return String(text)
    .replace(/\{\{\s*spoc\s*\}\}/gi, () => val(ctx.spoc))
    .replace(/\{\{\s*count\s*\}\}/gi, () => String(ctx.count))
    .replace(/\{\{\s*total\s*\}\}/gi, () => val(ctx.total))
    .replace(/\{\{\s*donors\s*\}\}/gi, () => val(ctx.donorNames));
}

const TABLE_TOKEN = /\{\{\s*table\s*\}\}/gi;

function htmlToText(html) {
  return String(html)
    .replace(/<\/(p|div|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#123;/g, "{")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildEmail({ subject, bodyHtml, includeTable = true, spoc, rows, fromName = "NSNOP CRM", now = new Date() }) {
  const ctx = {
    spoc,
    count: rows.length,
    total: crore(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)),
    donorNames: rows.map((r) => r.account).join(", "),
  };
  const table = buildTableHtml(rows, now);
  const safe = sanitizeBody(bodyHtml);
  const filledRaw = fillTokens(safe, ctx, true); // the words, with {{table}} still a marker
  const sign = process.env.MAIL_SIGN_NAME || "CRM Technical Team";
  const filled = filledRaw.replace(/(Regards),?\s*(<\/p>)/gi, (_m, r, c) => `${r}<br>${esc(sign)}${c}`);
  const placed = TABLE_TOKEN.test(filled);
  TABLE_TOKEN.lastIndex = 0;
  const inner = placed ? filled.replace(TABLE_TOKEN, () => table) : includeTable ? `${filled}${table}` : filled;

  const html =
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media only screen and (max-width:600px){.tc{padding:6px 3px !important;font-size:11px !important;overflow-wrap:normal !important;word-break:normal !important}th.tc{font-size:9.5px !important;letter-spacing:0 !important;text-transform:none !important;white-space:nowrap !important;font-weight:700 !important}.tw{margin:10px -8px !important}}</style></head><body style="margin:0;padding:0;background:#f4f6fb">` +
    `<div style="background:#f4f6fb;padding:12px 6px;font-family:Inter,Segoe UI,Arial,sans-serif">` +
    `<div style="max-width:700px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e6ebf3">` +
    `<div style="background:#0f1b3d;color:#ffffff;padding:16px;font-size:16px;font-weight:600;border-radius:14px 14px 0 0">Donor follow-up</div>` +
    `<div style="padding:20px 16px;font-size:15px;line-height:1.6;color:#1f2937">${inner}</div>` +
    `<div style="padding:14px 16px;background:#f8fafc;color:#94a3b8;font-size:12px;border-radius:0 0 14px 14px">This is an automated notification from the NSNOP CRM dashboard. Please do not reply to this email.</div>` +
    `</div></div></body></html>`;

  return {
    subject: fillTokens(String(subject).replace(/[\r\n]+/g, " "), ctx, false).trim(),
    html,
    text: htmlToText(filled.replace(TABLE_TOKEN, "")) + "\n\n" + rows.map((r, i) => `${i + 1}. ${r.account} — ${inr(r.amount)} — ${r.stage || "—"}${r.createdTime ? ` — created ${fmtDate(r.createdTime)} (${agoText(daysSince(r.createdTime, now))})` : ""}`).join("\n") + "\n\nThis is an automated notification. Please do not reply to this email.",
  };
}


/* ───────────────────────── daily allowance ───────────────────────── */

// Mails sent today (Asia/Kolkata day), counted from the mail log so a restart doesn't reset it.
// Default 100 a day = Resend's free-plan daily cap; change it with MAIL_DAILY_LIMIT.
const counter = { day: null, count: 0 };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
function syncCounter() {
  const day = today();
  if (counter.day === day) return;
  counter.day = day;
  counter.count = 0;
  try {
    for (const line of fs.readFileSync(LOG_FILE, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e.ok && istDay(e.at) === day) counter.count += 1;
      } catch {
        // skip a bad line
      }
    }
  } catch {
    // no log yet
  }
}
export function dailyAllowance(wanted = 1) {
  syncCounter();
  const limit = Math.max(1, Number(process.env.MAIL_DAILY_LIMIT) || 100);
  return { ok: counter.count + wanted <= limit, limit, used: counter.count };
}

/* ───────────────────────── sending through Resend ───────────────────────── */

function resendProblem(err) {
  const status = err.response?.status;
  const body = err.response?.data || {};
  const msg = body.message || err.message || "unknown error";
  if (status === 401 || (status === 403 && /api key|restricted/i.test(msg))) {
    return `Resend rejected the API key (${msg}). Check RESEND_API_KEY in server/.env (it starts with re_) and that the key has "Sending access".`;
  }
  if (status === 403 && /domain|verify/i.test(msg)) {
    return `Resend says the sender domain isn't verified (${msg}). In Resend open Domains, add and verify the domain of ${process.env.MAIL_FROM_EMAIL || "MAIL_FROM_EMAIL"} (SPF and DKIM records), then restart the server.`;
  }
  if (status === 422) return `Resend says the mail isn't valid (${msg}). Check MAIL_FROM_EMAIL and the recipient addresses.`;
  if (status === 429) return `Resend rate limit or daily quota reached (${msg}). The free plan allows 100 mails a day and 3,000 a month.`;
  return `Resend error${status ? ` ${status}` : ""}: ${msg}`;
}

let transport = null;
function smtpTransport() {
  if (transport) return transport;
  const port = Number(process.env.SMTP_PORT) || 587;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST.trim(),
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    requireTLS: port !== 465,
    connectionTimeout: 20000,
  });
  return transport;
}

function smtpProblem(err) {
  const msg = err?.response || err?.message || "unknown error";
  if (err?.code === "EAUTH" || /auth|535|5\.7\.3|5\.7\.8/i.test(msg)) {
    return `The mailbox refused the login (${msg}). Check SMTP_USER / SMTP_PASS. Gmail needs an App Password; Microsoft 365 needs "Authenticated SMTP" switched on for the mailbox by your admin.`;
  }
  if (err?.code === "ECONNECTION" || err?.code === "ETIMEDOUT" || err?.code === "ESOCKET") {
    return `Couldn't reach the mail server ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587} (${msg}). Check SMTP_HOST and SMTP_PORT.`;
  }
  return `Mail error: ${msg}`;
}

let graphToken = { value: null, expires: 0 };
async function getGraphToken() {
  if (graphToken.value && Date.now() < graphToken.expires - 60000) return graphToken.value;
  const body = new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID.trim(),
    client_secret: process.env.MS_CLIENT_SECRET,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });
  const res = await axios.post(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID.trim()}/oauth2/v2.0/token`, body.toString(), {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    timeout: 20000,
  });
  graphToken = { value: res.data.access_token, expires: Date.now() + (Number(res.data.expires_in) || 3000) * 1000 };
  return graphToken.value;
}

function graphProblem(err) {
  const status = err.response?.status;
  const d = err.response?.data || {};
  const msg = d.error_description || d.error?.message || (typeof d.error === "string" ? d.error : "") || err.message;
  if (/AADSTS7000215|invalid_client/i.test(msg)) return `Microsoft rejected the client secret (${String(msg).split("\n")[0]}). Check MS_CLIENT_SECRET (use the secret VALUE, not its ID) and that it hasn't expired.`;
  if (/AADSTS700016|AADSTS90002/i.test(msg)) return `Microsoft couldn't find the app or tenant (${String(msg).split("\n")[0]}). Check MS_CLIENT_ID and MS_TENANT_ID.`;
  if (status === 403 || /Access is denied|Authorization_RequestDenied|ErrorAccessDenied/i.test(msg)) return `Microsoft denied sending as ${process.env.MAIL_FROM_EMAIL} (${msg}). In Azure open the app > API permissions, add Microsoft Graph > Application permissions > Mail.Send and click "Grant admin consent".`;
  if (status === 404 || /MailboxNotFound|ResourceNotFound/i.test(msg)) return `Microsoft can't find the mailbox ${process.env.MAIL_FROM_EMAIL} (${msg}). Check MAIL_FROM_EMAIL is a real mailbox in your tenant.`;
  return `Microsoft Graph error${status ? ` ${status}` : ""}: ${msg}`;
}

export async function sendMail({ to, toName, cc, subject, html, text }) {
  const cfg = mailStatus();
  if (!cfg.configured) throw Object.assign(new Error(`Mail isn't set up yet: add ${cfg.missing.join(" and ")} to server/.env and restart the server.`), { status: 503 });
  const safeName = String(cfg.fromName).replace(/["<>]/g, "");
  const payload = {
    from: `${safeName} <${cfg.fromEmail}>`,
    to: [toName ? `${String(toName).replace(/["<>,]/g, "")} <${to}>` : to],
    subject,
    html,
    text,
  };
  if (cc?.length) payload.cc = cc;
  if (isEmail(process.env.MAIL_REPLY_TO)) payload.reply_to = process.env.MAIL_REPLY_TO.trim();
  if (useGraph()) {
    try {
      const token = await getGraphToken();
      const addr = (address, name) => ({ emailAddress: { address, ...(name ? { name } : {}) } });
      const message = {
        subject,
        body: { contentType: "HTML", content: html },
        toRecipients: [addr(to, toName ? String(toName).replace(/["<>,]/g, "") : "")],
      };
      // Show this name as the sender while the mail still goes from MAIL_FROM_EMAIL.
      // (Outlook may still show the mailbox's own name to people inside the company;
      // a shared mailbox with this display name is the sure way.)
      if (process.env.MAIL_FROM_NAME) message.from = addr(cfg.fromEmail, safeName);
      if (cc?.length) message.ccRecipients = cc.map((e) => addr(e));
      if (isEmail(process.env.MAIL_REPLY_TO)) message.replyTo = [addr(process.env.MAIL_REPLY_TO.trim())];
      await axios.post(
        `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.fromEmail)}/sendMail`,
        { message, saveToSentItems: true },
        { headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, timeout: 20000 }
      );
      syncCounter();
      counter.count += 1;
      return { messageId: null };
    } catch (err) {
      if (err.response?.status === 401) graphToken = { value: null, expires: 0 };
      throw Object.assign(new Error(graphProblem(err)), { status: err.response?.status || 502 });
    }
  }
  if (useSmtp()) {
    try {
      const info = await smtpTransport().sendMail({ ...payload, replyTo: payload.reply_to, reply_to: undefined });
      syncCounter();
      counter.count += 1;
      return { messageId: info.messageId || null };
    } catch (err) {
      throw Object.assign(new Error(smtpProblem(err)), { status: 502 });
    }
  }
  try {
    const res = await axios.post(RESEND_URL, payload, {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      timeout: 20000,
    });
    syncCounter();
    counter.count += 1;
    return { messageId: res.data?.id || null };
  } catch (err) {
    throw Object.assign(new Error(resendProblem(err)), { status: err.response?.status || 502 });
  }
}

// Old name, kept so nothing else breaks.
export const sendViaBrevo = sendMail;

export function logMail(entry) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  } catch {
    // the log is a convenience; never fail a send because of it
  }
}