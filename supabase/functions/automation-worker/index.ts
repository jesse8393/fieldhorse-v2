// automation-worker: drains fh_outbox. Sends SMS / email / calls, runs webhooks and AI agents.
// Invoked by pg_cron through pg_net (fh_automation_tick) and safe to call by hand:
//   curl -X POST $FUNCTIONS_URL/automation-worker -H "Authorization: Bearer $WORKER_SECRET"
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  admin, json, rpc, log, FUNCTIONS_URL, twilioRequest, twilioConfigured, resendConfigured, anthropicConfigured, e164 } from "./lib.ts";

const WORKER = `worker-${crypto.randomUUID().slice(0, 8)}`;
const TIME_BUDGET_MS = 45_000;
const BATCH = 20;

type Outbox = {
  id: string; org_id: string; kind: string; payload: Record<string, any>; attempts: number; max_attempts: number;
  run_id: string | null; message_id: string | null; client_id: string | null; campaign_id: string | null;
  agent_run_id: string | null; phone_number_id: string | null;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  const secret = Deno.env.get("WORKER_SECRET");
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || auth !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);

  const db = admin();
  const started = Date.now();
  const stats = { claimed: 0, done: 0, failed: 0, deferred: 0, retry: 0 };
  // Google access tokens live for this invocation only.
  const tokens: Tokens = new Map();

  while (Date.now() - started < TIME_BUDGET_MS) {
    const rows = await rpc<Outbox[]>(db, "fh_outbox_claim", { p_worker: WORKER, p_limit: BATCH });
    if (!rows || rows.length === 0) break;
    stats.claimed += rows.length;
    // Calendar work goes last in a batch, so a slow calendar never holds up a call or a text.
    const ordered = [...rows.filter((r) => !CALENDAR_KINDS.includes(r.kind)), ...rows.filter((r) => CALENDAR_KINDS.includes(r.kind))];
    for (const row of ordered) {
      try {
        const r = await process(db, row, tokens);
        if (r.deferred) { stats.deferred++; continue; }
        await rpc(db, "fh_outbox_complete", { p_id: row.id, p_ok: true, p_result: r.result ?? {}, p_error: null, p_retryable: true });
        stats.done++;
      } catch (err) {
        const e = err as Error & { retryable?: boolean };
        const retryable = e.retryable !== false;
        log("worker", "job failed", { id: row.id, kind: row.kind, error: e.message, retryable });
        await rpc(db, "fh_outbox_complete", { p_id: row.id, p_ok: false, p_result: {}, p_error: e.message.slice(0, 500), p_retryable: retryable });
        if (retryable && row.attempts < row.max_attempts) stats.retry++; else stats.failed++;
      }
    }
  }
  return json({ ok: true, worker: WORKER, ...stats, ms: Date.now() - started });
});

function fatal(msg: string): Error {
  const e = new Error(msg) as Error & { retryable?: boolean };
  e.retryable = false;
  return e;
}

/** Put a job back in the queue until a time, without burning an attempt. */
async function requeue(db: any, row: Outbox, at: string, reason: string) {
  await db.from("fh_outbox").update({
    status: "queued", locked_at: null, locked_by: null, attempts: Math.max(0, row.attempts - 1),
    next_attempt_at: at, last_error: reason, updated_at: new Date().toISOString(),
  }).eq("id", row.id);
}

/** Put a job back in the queue without burning an attempt (provider not configured yet). */
async function defer(db: any, row: Outbox, reason: string, minutes = 30) {
  await requeue(db, row, new Date(Date.now() + minutes * 60_000).toISOString(), reason);
  if (row.message_id) {
    await db.from("fh_messages").update({ status: "held", hold_reason: "provider_not_configured", error: reason, updated_at: new Date().toISOString() }).eq("id", row.message_id);
  }
  log("worker", "deferred", { id: row.id, kind: row.kind, reason });
}

async function process(db: any, row: Outbox, tokens: Tokens = new Map()): Promise<{ result?: Record<string, unknown>; deferred?: boolean }> {
  switch (row.kind) {
    case "gcal_event":
      return gcalEvent(db, row, tokens);
    case "gcal_busy":
      return gcalBusy(db, row, tokens);
    case "sms":
    case "mms":
      return sendSms(db, row);
    case "email":
      return sendEmail(db, row);
    case "call":
      return placeCall(db, row);
    case "voice_drop":
      return voiceDrop(db, row);
    case "webhook":
      return callWebhook(db, row);
    case "messenger":
    case "instagram":
      return sendMessenger(db, row);
    case "agent":
      return runAgent(db, row);
    case "push":
      return { result: { skipped: "push not wired yet" } };
    default:
      throw fatal(`unknown outbox kind ${row.kind}`);
  }
}

async function loadMessage(db: any, row: Outbox) {
  const id = row.message_id;
  const { data, error } = await db.from("fh_messages").select("*").eq("id", id).eq("org_id", row.org_id).single();
  if (error) throw new Error(`message lookup failed: ${error.message}`);
  if (!data || data.org_id !== row.org_id || data.client_id !== row.client_id) throw fatal("message does not belong to this outbox context");
  return data;
}

// ---------------------------------------------------------------- SMS via Twilio
async function sendSms(db: any, row: Outbox) {
  // Owner alerts (fh_owner_alert) have no message row: the text and both numbers are in the payload.
  const ownerAlert = !row.message_id && row.payload?.owner_alert === true;
  if (!row.message_id && !ownerAlert) throw fatal("text job has no message");
  if (!twilioConfigured()) { await defer(db, row, "Twilio not configured: set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN"); return { deferred: true }; }
  const msg = ownerAlert ? null : await loadMessage(db, row);
  if (msg && ["canceled", "sent", "delivered"].includes(msg.status)) return { result: { skipped: msg.status } };
  const to = e164(row.payload.to ?? msg?.to_address);
  const from = row.payload.from ?? msg?.from_address;
  if (!to) throw fatal("no valid destination number");
  if (!from) throw fatal("no sending number on this org");
  const form: Record<string, string> = { To: to, From: from, Body: String((ownerAlert ? row.payload.body : msg?.body) ?? "") };
  // Delivery reports update a message row, and an owner alert has none.
  if (!ownerAlert) form.StatusCallback = `${FUNCTIONS_URL}/twilio-sms?event=status`;
  const media: string[] = Array.isArray(msg?.media) ? msg.media.map((m: any) => (typeof m === "string" ? m : m?.url)).filter(Boolean) : [];
  if (media[0]) form.MediaUrl = media[0];
  const res = await twilioRequest("/Messages.json", form);
  if (!res.ok) {
    const code = Number(res.body.code ?? 0);
    const msgTxt = `twilio ${res.status}: ${res.body.message ?? "error"} (${code})`;
    // 21610 = unsubscribed recipient, 21211 = invalid number, 21614 = not a mobile
    if ([21610, 21211, 21614, 21408, 21606].includes(code)) throw fatal(msgTxt);
    throw new Error(msgTxt);
  }
  return { result: { provider: "twilio", provider_message_id: res.body.sid, provider_status: res.body.status, status: "sent" } };
}

// ---------------------------------------------------------------- Email via Resend
async function sendEmail(db: any, row: Outbox) {
  if (!resendConfigured()) { await defer(db, row, "Resend not configured: set RESEND_API_KEY"); return { deferred: true }; }
  const msg = await loadMessage(db, row);
  if (["canceled", "sent", "delivered"].includes(msg.status)) return { result: { skipped: msg.status } };
  const { data: settings } = await db.from("fh_org_settings").select("default_from_email, default_from_name, reply_domain, app_base_url").eq("org_id", row.org_id).single();
  const { data: conv } = await db.from("fh_conversations").select("email_thread_token").eq("id", msg.conversation_id).single();
  const fromEmail = msg.from_address ?? settings?.default_from_email;
  if (!fromEmail) throw fatal("no from address: set default_from_email in org settings");
  const fromName = settings?.default_from_name ?? "";
  const replyTo = settings?.reply_domain && conv?.email_thread_token ? `reply+${conv.email_thread_token}@${settings.reply_domain}` : undefined;
  const unsubscribe = conv?.email_thread_token ? `${FUNCTIONS_URL}/public-api/u/${conv.email_thread_token}` : undefined;
  const textBody = (msg.body ?? "") + (msg.purpose === "marketing" && unsubscribe ? `\n\nTo stop these emails: ${unsubscribe}` : "");
  const htmlBody = msg.body_html
    ? msg.body_html + (msg.purpose === "marketing" && unsubscribe ? `<p style="font-size:12px;color:#777">To stop these emails, <a href="${unsubscribe}">unsubscribe here</a>.</p>` : "")
    : undefined;
  const payload: Record<string, unknown> = {
    from: fromName ? `${fromName} <${fromEmail}>` : fromEmail,
    to: [msg.to_address],
    subject: msg.subject ?? "(no subject)",
    text: textBody,
    ...(htmlBody ? { html: htmlBody } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
    headers: { "X-Entity-Ref-ID": msg.id, ...(unsubscribe ? { "List-Unsubscribe": `<${unsubscribe}>` } : {}) },
    tags: [{ name: "org", value: row.org_id.slice(0, 8) }, { name: "purpose", value: msg.purpose ?? "transactional" }],
  };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": `message/${msg.id}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = `resend ${res.status}: ${body?.message ?? body?.error ?? "error"}`;
    if (res.status >= 400 && res.status < 500 && res.status !== 429 && body?.name !== "concurrent_idempotent_requests") throw fatal(m);
    throw new Error(m);
  }
  return { result: { provider: "resend", provider_message_id: body.id, status: "sent" } };
}

// ---------------------------------------------------------------- Owner first call, press 1 to connect
async function placeCall(db: any, row: Outbox) {
  if (!twilioConfigured()) { await defer(db, row, "Twilio not configured: set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN"); return { deferred: true }; }
  const msg = await loadMessage(db, row);
  if (["canceled", "sent", "delivered"].includes(msg.status)) return { result: { skipped: msg.status } };
  if (row.payload?.appointment_id) {
    const check = await bookedCallCheck(db, row, msg);
    if (check === "moved") {
      // fh_dispatch_due_calls cancels this row and queues the call for the new time.
      await requeue(db, row, new Date(Date.now() + 5 * 60_000).toISOString(), "appointment moved");
      return { deferred: true };
    }
    if (check) return { result: check };
  }
  const ownerTo = e164(row.payload.owner_to);
  const from = row.payload.from ?? msg.from_address;
  const clientTo = e164(row.payload.to ?? msg.to_address);
  if (!ownerTo) throw fatal("no owner phone to ring: set voice_forward_to on the org number");
  if (!from) throw fatal("no org number to call from");
  if (!clientTo) throw fatal("client has no valid phone");
  const res = await twilioRequest("/Calls.json", {
    To: ownerTo, From: from,
    Url: `${FUNCTIONS_URL}/twilio-voice?action=connect&message_id=${msg.id}`,
    StatusCallback: `${FUNCTIONS_URL}/twilio-voice?action=status&message_id=${msg.id}`,
    StatusCallbackEvent: "completed",
    Timeout: String(await ownerRingSeconds(db, row, from)),
  });
  if (!res.ok) throw new Error(`twilio ${res.status}: ${res.body.message ?? "error"}`);
  return { result: { provider: "twilio", provider_message_id: res.body.sid, provider_status: res.body.status, status: "sent" } };
}

/** A booked call row expires this long after the booked time (fh_dispatch_due_calls sets expires_at so). */
const BOOKED_CALL_GRACE_MS = 10 * 60_000;

/**
 * Whether a booked call (payload.appointment_id) may ring the owner: null to
 * ring, "moved" when the appointment's time is not the one the row was queued
 * for, or a skip with its reason and, where it changes, the message status. In order:
 * already placed (the message has a call or provider status, or is
 * undelivered: a retry after a lost Twilio response or a stale lock); the
 * appointment missing or no longer booked or confirmed; moved; past
 * expires_at (or expires_at is not a time). fh_outbox_complete escalates an
 * expired call to the owners once, on exactly {skipped: "booked call
 * expired", status: "canceled"}, so the worker does not. An appointment that
 * cannot be read throws, so the job is tried again.
 */
async function bookedCallCheck(db: any, row: Outbox, msg: any): Promise<{ skipped: string; status?: string } | "moved" | null> {
  // No status: fh_outbox_complete keeps the message as twilio-voice left it (sent, delivered or undelivered).
  if (msg.call_status || msg.provider_status || msg.status === "undelivered") return { skipped: "booked call already placed" };
  const { data, error } = await db.from("fh_appointments").select("status, start_at").eq("id", row.payload.appointment_id).eq("org_id", row.org_id).maybeSingle();
  if (error) throw new Error(`appointment lookup failed: ${error.message}`);
  if (!data) return { skipped: "appointment not found", status: "canceled" };
  if (!UPCOMING_STATUSES.includes(data.status)) return { skipped: `appointment is ${data.status}`, status: "canceled" };
  const startMs = Date.parse(String(data.start_at ?? ""));
  const raw = row.payload.expires_at;
  // No expires_at reads as 10 minutes after the booked time, as the SQL sweep reads it; one that is not a time is past.
  const expiresMs = raw == null ? startMs + BOOKED_CALL_GRACE_MS : typeof raw === "string" ? Date.parse(raw) : NaN;
  if (Number.isFinite(expiresMs) && Number.isFinite(startMs) && expiresMs - BOOKED_CALL_GRACE_MS !== startMs) return "moved";
  if (!(Date.now() <= expiresMs)) return { skipped: "booked call expired", status: "canceled" };
  return null;
}

const DEFAULT_OWNER_RING_SECONDS = 25;

/**
 * How long the owner's phone rings: the job's payload.timeout_sec, else the
 * sending number's voice_timeout_sec, else 25 seconds. The number's setting sits
 * below the carrier's no answer forward on the owner's phone, so it stops
 * ringing before the carrier forwards the call back to the office line.
 */
async function ownerRingSeconds(db: any, row: Outbox, from: string): Promise<number> {
  const seconds = (value: unknown) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 5 && n <= 600 ? n : null;
  };
  const asked = seconds(row.payload?.timeout_sec);
  if (asked) return asked;
  try {
    const numbers = db.from("fh_phone_numbers").select("voice_timeout_sec").eq("org_id", row.org_id);
    const { data, error } = await (row.phone_number_id ? numbers.eq("id", row.phone_number_id) : numbers.eq("e164", from)).maybeSingle();
    const own = error ? null : seconds(data?.voice_timeout_sec);
    if (own) return own;
  } catch { /* the default below still rings the owner */ }
  return DEFAULT_OWNER_RING_SECONDS;
}

// ---------------------------------------------------------------- Voice drop (a normal call that plays a recording)
async function voiceDrop(db: any, row: Outbox) {
  if (!twilioConfigured()) { await defer(db, row, "Twilio not configured"); return { deferred: true }; }
  const msg = await loadMessage(db, row);
  if (["canceled", "sent", "delivered"].includes(msg.status)) return { result: { skipped: msg.status } };
  const to = e164(row.payload.to ?? msg.to_address);
  const from = row.payload.from ?? msg.from_address;
  const audio = row.payload.audio_url;
  if (!to || !from || !audio) throw fatal("voice drop needs to, from, and audio_url");
  const res = await twilioRequest("/Calls.json", {
    To: to, From: from,
    Url: `${FUNCTIONS_URL}/twilio-voice?action=drop&message_id=${msg.id}`,
    StatusCallback: `${FUNCTIONS_URL}/twilio-voice?action=status&message_id=${msg.id}`,
    StatusCallbackEvent: "completed",
    MachineDetection: "Enable",
  });
  if (!res.ok) throw new Error(`twilio ${res.status}: ${res.body.message ?? "error"}`);
  return { result: { provider: "twilio", provider_message_id: res.body.sid, status: "sent" } };
}

// ---------------------------------------------------------------- Messenger / Instagram DM via Graph API
async function sendMessenger(db: any, row: Outbox) {
  const msg = await loadMessage(db, row);
  if (["canceled", "sent", "delivered"].includes(msg.status)) return { result: { skipped: msg.status } };
  const { data: channel } = await db.from("fh_channels").select("config, external_id").eq("org_id", row.org_id).eq("kind", "messenger").eq("status", "active").order("created_at").limit(1).maybeSingle();
  const token = channel?.config?.page_token;
  if (!token) { await defer(db, row, "Messenger not configured: add a page token to the messenger channel"); return { deferred: true }; }
  const psid = row.payload.to ?? msg.to_address;
  if (!psid) throw fatal("client has no messenger id");
  const res = await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text: msg.body ?? "" } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = `meta ${res.status}: ${body?.error?.message ?? "error"} (${body?.error?.code ?? ""})`;
    // 10 = outside the 24h messaging window, 551 = user unavailable
    if ([10, 551, 100].includes(Number(body?.error?.code))) throw fatal(m);
    throw new Error(m);
  }
  return { result: { provider: "meta", provider_message_id: body.message_id, status: "sent" } };
}

// ---------------------------------------------------------------- Outbound webhook
async function callWebhook(db: any, row: Outbox) {
  const { url, method = "POST", headers = {}, body } = row.payload;
  if (!url) throw fatal("webhook without url");
  const allowedHosts = (Deno.env.get("AUTOMATION_WEBHOOK_HOSTS") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowedHosts.length) {
    await defer(db, row, "Outbound webhooks need an operator-approved AUTOMATION_WEBHOOK_HOSTS allowlist");
    return { deferred: true };
  }
  const destination = new URL(url);
  if (destination.protocol !== "https:" || destination.username || destination.password
      || (destination.port && destination.port !== "443") || !allowedHosts.includes(destination.hostname.toLowerCase())) {
    throw fatal("webhook destination is not approved");
  }
  const res = await fetch(destination.href, {
    method, headers: { "Content-Type": "application/json", "User-Agent": "Fieldhorse-Growth/1.0", ...headers },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  // Never buffer an arbitrary webhook response in its entirety.
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader && size < 4096) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, 4096 - size);
      chunks.push(part); size += part.byteLength;
    }
  } finally { await reader?.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of chunks) { bytes.set(part, offset); offset += part.byteLength; }
  const textBody = new TextDecoder().decode(bytes);
  if (!res.ok) {
    const m = `webhook ${res.status}: ${textBody.slice(0, 200)}`;
    if (res.status >= 400 && res.status < 500 && res.status !== 429) throw fatal(m);
    throw new Error(m);
  }
  return { result: { status_code: res.status, response: textBody.slice(0, 500) } };
}

// ---------------------------------------------------------------- Google Calendar (calls, visits, busy times)
// gcal_event writes one appointment to the company's Google Calendar; gcal_busy
// reads the next 21 days of busy times. Muse from Meta reads that calendar, so
// an event carries only "Call: {client name}" or "Visit: {client name}", the
// client address for a visit, and a link to the lead: no phone, email, notes
// or summary, and the worker never even reads those columns.

/** Google access tokens by connection, for one invocation only (never stored). */
type Tokens = Map<string, string>;
type Calendar = { id: string; orgId: string; calendarId: string };
type GoogleReply = { status: number; body: any };

const CALENDAR_KINDS = ["gcal_event", "gcal_busy"];
/** Every Google call gives up after this long, so a hang is a retry, not a stuck worker. */
const GOOGLE_TIMEOUT_MS = 10_000;
/** A Google Calendar event id: base32hex letters and digits, 5 to 1024 of them. */
const EVENT_ID = /^[a-v0-9]{5,1024}$/;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const BUSY_DAYS = 21;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Appointment statuses that no longer hold a time on the calendar. */
const OFF_CALENDAR = ["cancelled", "rescheduled"];
/** Google's 403 reasons that mean "slow down", not "never". */
const GOOGLE_RATE_LIMITS = ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"];
const NOT_CONNECTED = { result: { skipped: "calendar not connected" } };
const NEEDS_RECONNECT = { result: { skipped: "calendar needs reconnect" } };
const FOREIGN_TOKEN = "calendar token belongs to another company";
/** Seven or more digits in a row, allowing the usual separators: a phone number. */
const PHONE_LIKE = /(?:\d[\s().+-]*){7,}/;

function googleConfigured(): boolean {
  return !!(Deno.env.get("GOOGLE_CLIENT_ID") && Deno.env.get("GOOGLE_CLIENT_SECRET"));
}

/** The company's Google Calendar while it is connected, else null. Throws when it cannot be read. */
async function connectedCalendar(db: any, orgId: string): Promise<Calendar | null> {
  const { data, error } = await db.from("fh_integrations").select("id, org_id, status, metadata").eq("org_id", orgId).eq("provider", "google_calendar").maybeSingle();
  if (error) throw new Error(`calendar connection lookup failed: ${error.message}`);
  if (!data || data.status !== "connected") return null;
  const meta = data.metadata && typeof data.metadata === "object" ? data.metadata : {};
  const named = [meta.calendar_id, meta.config?.calendar_id].find((v) => typeof v === "string" && v.trim());
  return { id: String(data.id), orgId: String(data.org_id ?? ""), calendarId: named ? String(named).trim() : "primary" };
}

/**
 * An access token for the connection: from this invocation's map, else
 * exchanged for the stored refresh token. The stored token is used only when
 * its row and the connection both belong to the job's company; otherwise
 * { foreign } (the job is skipped and logged, nobody is asked to reconnect).
 * { reconnect } when Google refuses the grant (invalid_grant) or there is no
 * refresh token. A refusal of the app itself (invalid_client) or a Google
 * failure throws, so the job is tried again; a reconnect would not fix it.
 * Only Google's error code is ever put in a message, never a token.
 */
async function accessToken(db: any, row: Outbox, calendar: Calendar, tokens: Tokens): Promise<{ token: string } | { reconnect: string } | { foreign: true }> {
  if (calendar.orgId !== row.org_id) return { foreign: true };
  const cached = tokens.get(calendar.id);
  if (cached) return { token: cached };
  const { data, error } = await db.from("fh_integration_secrets").select("refresh_token, org_id").eq("integration_id", calendar.id).maybeSingle();
  if (error) throw new Error(`calendar token lookup failed: ${error.message}`);
  if (data && data.org_id !== row.org_id) return { foreign: true };
  const refresh = typeof data?.refresh_token === "string" ? data.refresh_token : "";
  if (!refresh) return { reconnect: "no refresh token" };
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID") ?? "", client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "",
      refresh_token: refresh, grant_type: "refresh_token",
    }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok && typeof body?.access_token === "string" && body.access_token) {
    tokens.set(calendar.id, body.access_token);
    return { token: body.access_token };
  }
  if (body?.error === "invalid_grant") return { reconnect: "invalid_grant" };
  throw new Error(`google token ${res.status}: ${String(body?.error ?? "error").slice(0, 60)}`);
}

async function googleCall(token: string, method: string, path: string, body?: unknown): Promise<GoogleReply> {
  const res = await fetch(`${GOOGLE_CALENDAR_API}${path}`, {
    method,
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text().catch(() => "");
  let parsed: any = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = {}; }
  return { status: res.status, body: parsed };
}

const googleOk = (reply: GoogleReply) => reply.status >= 200 && reply.status < 300;

/** A Google refusal: rate limits and server errors are tried again, anything else fails for good. */
function googleFailure(reply: GoogleReply): Error {
  const reason = reply.body?.error?.errors?.[0]?.reason;
  const message = `google ${reply.status}: ${String(reply.body?.error?.message ?? reason ?? "error").slice(0, 200)}`;
  const retry = reply.status === 429 || reply.status >= 500 || (reply.status === 403 && GOOGLE_RATE_LIMITS.includes(reason));
  return retry ? new Error(message) : fatal(message);
}

/** A stored token from another company is never used: the job is skipped and logged. */
function foreignToken(row: Outbox, calendar: Calendar) {
  log("worker", FOREIGN_TOKEN, { id: row.id, org_id: row.org_id, integration_id: calendar.id });
  return { result: { skipped: FOREIGN_TOKEN } };
}

/** Google refused the grant: the connection is marked for a reconnect (the owners hear once, in SQL) and this job is done. */
async function needsReconnect(db: any, row: Outbox, calendar: Calendar, reason: string) {
  await rpc(db, "fh_calendar_needs_reconnect", { p_org_id: row.org_id, p_integration_id: calendar.id, p_reason: reason });
  log("worker", "calendar needs reconnect", { id: row.id, org_id: row.org_id, reason });
  return NEEDS_RECONNECT;
}

/** The Google event id for an appointment: fixed, so a retried first write finds its own event (409) instead of writing two. */
const calendarEventId = (appointmentId: string) => `fh${appointmentId.toLowerCase().replace(/-/g, "")}`;

/** "2026-12-03T10:00:00-06:00": the wall time in the zone with its offset. */
function localDateTime(ms: number, tz: string): string {
  const offset = zoneOffset(ms, tz);
  const minutes = Math.abs(offset) / 60_000;
  const sign = offset < 0 ? "-" : "+";
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(Math.round(minutes % 60)).padStart(2, "0");
  return new Date(Math.floor(ms / 1000) * 1000 + offset).toISOString().slice(0, 19) + `${sign}${hh}:${mm}`;
}

/** A name or address fit for the calendar, or null when it is empty or reads as a phone number or an email. */
function calendarText(raw: unknown): string | null {
  const text = plainText(String(raw ?? "")).replace(/\s+/g, " ").trim();
  if (!text || text.includes("@") || PHONE_LIKE.test(text)) return null;
  return text.slice(0, 160);
}

async function saveEventRef(db: any, row: Outbox, calendar: Calendar, eventId: string, appointmentId: string, raw: Record<string, unknown>) {
  const { error } = await db.from("fh_external_refs").upsert({
    integration_id: calendar.id, org_id: row.org_id, entity: "gcal_event", external_id: eventId,
    local_table: "fh_appointments", local_id: appointmentId, raw, synced_at: new Date().toISOString(),
  }, { onConflict: "integration_id,entity,external_id" });
  if (error) throw new Error(`calendar reference save failed: ${error.message}`);
}

/**
 * The event for a live appointment, built from an allowlist: title, the link
 * to the lead, the client address for a visit at the client's address (or an
 * appointment with no booking type), and the times in the company's zone.
 * Reads only the columns it writes. A first write leaves out an empty
 * location; a patch sends location "" so an old address never lingers.
 */
async function eventFor(db: any, row: Outbox, appt: any): Promise<{ insert: Record<string, unknown>; patch: Record<string, unknown>; startIso: string; endIso: string }> {
  const startMs = Date.parse(String(appt.start_at ?? ""));
  const endMs = Date.parse(String(appt.end_at ?? ""));
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) throw fatal("appointment has no usable time");
  const lookup = async (query: any, what: string) => {
    const { data, error } = await query;
    if (error) throw new Error(`${what} lookup failed: ${error.message}`);
    return data;
  };
  const type = appt.booking_type_id
    ? await lookup(db.from("fh_booking_types").select("location_mode").eq("id", appt.booking_type_id).eq("org_id", row.org_id).maybeSingle(), "booking type")
    : null;
  const client = await lookup(db.from("fh_clients").select("name, address").eq("id", appt.client_id).eq("org_id", row.org_id).maybeSingle(), "client");
  const leads = await lookup(db.from("fh_leads").select("id, status, created_at").eq("org_id", row.org_id).eq("client_id", appt.client_id)
    .order("created_at", { ascending: false }).limit(20), "lead");
  const settings = await lookup(db.from("fh_org_settings").select("timezone, app_base_url").eq("org_id", row.org_id).maybeSingle(), "company settings");
  const tz = validTimezone(settings?.timezone) ?? DEFAULT_TIMEZONE;
  const base = String(settings?.app_base_url ?? "").trim().replace(/\/+$/, "") || "https://fieldhorse.app";
  const list = Array.isArray(leads) ? leads : [];
  const lead = list.find((l: any) => l?.status === "open") ?? list[0];
  const link = lead?.id ? `${base}/leads/${encodeURIComponent(String(lead.id))}` : `${base}/inbox?client=${encodeURIComponent(String(appt.client_id))}`;
  const isCall = type?.location_mode === "phone";
  const atClient = !type || type.location_mode === "at_client_address";
  const address = atClient ? calendarText(client?.address) : null;
  const body: Record<string, unknown> = {
    summary: `${isCall ? "Call" : "Visit"}: ${calendarText(client?.name) ?? "Customer"}`,
    description: link,
    start: { dateTime: localDateTime(startMs, tz), timeZone: tz },
    end: { dateTime: localDateTime(endMs, tz), timeZone: tz },
    status: "confirmed",
  };
  return {
    insert: address ? { ...body, location: address } : body,
    patch: { ...body, location: address ?? "" },
    startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString(),
  };
}

/** The appointment fields an event is built from, compared as moments, not as text. */
function sameAppointment(a: any, b: any): boolean {
  if (!a || !b) return !a && !b;
  return a.status === b.status && Date.parse(String(a.start_at)) === Date.parse(String(b.start_at)) && Date.parse(String(b.end_at)) === Date.parse(String(a.end_at));
}

/**
 * Puts one appointment on the calendar as it is when the job runs (the job's
 * op is only what changed): a live appointment is written (insert, or patch
 * once it is there), one cancelled, rescheduled or gone is taken off. An event
 * already gone counts as done. Jobber's own visits are never written. The
 * appointment is read again just before the write; a change since the event
 * was built throws, so the job runs again with the newer one.
 *
 * The event id is fixed per appointment ("fh" and the uuid), so a retried
 * first write finds its own event (409) and patches it. Google keeps the id of
 * a removed event, so after a cancel and a rebook the fixed id can be taken:
 * then the event goes up under the fixed id and "r" and a number, the
 * reference stores that id, and it is used from then on. At most four calls,
 * never a loop. Only one job writes an appointment at a time: the job holds
 * the appointment's lease (fh_gcal_lease) before it asks for a token.
 */
async function gcalEvent(db: any, row: Outbox, tokens: Tokens = new Map()) {
  const appointmentId = String(row.payload?.appointment_id ?? "");
  if (!UUID.test(appointmentId)) throw fatal("calendar job has no appointment");
  const calendar = await connectedCalendar(db, row.org_id);
  if (!calendar) return NOT_CONNECTED;
  if (!googleConfigured()) { await defer(db, row, "Google not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET"); return { deferred: true }; }
  const { data: appt, error } = await db.from("fh_appointments").select("id, client_id, booking_type_id, start_at, end_at, status, source")
    .eq("id", appointmentId).eq("org_id", row.org_id).maybeSingle();
  if (error) throw new Error(`appointment lookup failed: ${error.message}`);
  if (appt?.source === "jobber") return { result: { skipped: "jobber visit" } };
  const { data: refRows, error: refError } = await db.from("fh_external_refs").select("external_id, raw, created_at")
    .eq("integration_id", calendar.id).eq("entity", "gcal_event").eq("local_table", "fh_appointments").eq("local_id", appointmentId)
    .order("created_at", { ascending: false }).limit(50);
  if (refError) throw new Error(`calendar reference lookup failed: ${refError.message}`);
  const fixedId = calendarEventId(appointmentId);
  const refs = (Array.isArray(refRows) ? refRows : []).filter((r: any) => typeof r?.external_id === "string" && EVENT_ID.test(r.external_id));
  const ref = refs[0] ?? null;
  let eventId: string = ref ? ref.external_id : fixedId;
  /** The next id after the fixed one: "r1", "r2", and so on past any already used. */
  const nextId = () => {
    const used = refs.map((r: any) => (r.external_id.startsWith(`${fixedId}r`) ? Number(r.external_id.slice(fixedId.length + 1)) : 0));
    return `${fixedId}r${Math.max(0, ...used.filter(Number.isFinite)) + 1}`;
  };
  const live = !!appt && !OFF_CALENDAR.includes(appt.status);
  const event = live ? await eventFor(db, row, appt) : null;

  // One write per appointment at a time (fh_gcal_lease): while another job writes it, this one waits a minute.
  if (!await rpc<boolean>(db, "fh_gcal_lease", { p_outbox_id: row.id })) {
    await requeue(db, row, new Date(Date.now() + 60_000).toISOString(), "another calendar write for this appointment is running");
    return { deferred: true };
  }
  const grant = await accessToken(db, row, calendar, tokens);
  if ("foreign" in grant) return foreignToken(row, calendar);
  if ("reconnect" in grant) return needsReconnect(db, row, calendar, grant.reconnect);
  // Just before writing: the appointment must still be what the event was built from.
  const { data: now, error: nowError } = await db.from("fh_appointments").select("start_at, end_at, status")
    .eq("id", appointmentId).eq("org_id", row.org_id).maybeSingle();
  if (nowError) throw new Error(`appointment lookup failed: ${nowError.message}`);
  if (!sameAppointment(appt, now)) throw new Error("appointment changed while its event was built; trying again");

  const events = `/calendars/${encodeURIComponent(calendar.calendarId)}/events`;
  const one = (id: string) => `${events}/${id}?sendUpdates=none`;
  const gone = (reply: GoogleReply) => reply.status === 404 || reply.status === 410;

  if (!event) {
    const reply = await googleCall(grant.token, "DELETE", one(eventId));
    if (reply.status === 401) return needsReconnect(db, row, calendar, "google 401");
    if (!gone(reply) && !googleOk(reply)) throw googleFailure(reply);
    // An event that never reached Google needs no record.
    if (ref || !gone(reply)) {
      await saveEventRef(db, row, calendar, eventId, appointmentId, {
        calendar_id: calendar.calendarId,
        start: appt ? new Date(Date.parse(appt.start_at)).toISOString() : ref?.raw?.start ?? null,
        end: appt ? new Date(Date.parse(appt.end_at)).toISOString() : ref?.raw?.end ?? null,
        status: "cancelled",
      });
    }
    return { result: { provider: "google", event_id: eventId, action: "cancel", ...(gone(reply) ? { already_gone: true } : {}) } };
  }

  const post = (id: string) => googleCall(grant.token, "POST", `${events}?sendUpdates=none`, { id, ...event.insert });
  const patch = (id: string) => googleCall(grant.token, "PATCH", one(id), event.patch);
  let action: "insert" | "patch" = ref && ref.raw?.status !== "cancelled" ? "patch" : "insert";
  let reply = action === "patch" ? await patch(eventId) : await post(eventId);
  // A new id answered 409: our own earlier try (a lost answer) made it, so it is patched.
  const underNewId = async () => {
    eventId = nextId();
    action = "insert";
    reply = await post(eventId);
    if (reply.status === 409) { action = "patch"; reply = await patch(eventId); }
  };
  if (action === "insert" && reply.status === 409) {
    // Already there: a retry after a lost answer, or the id of a removed event.
    action = "patch";
    reply = await patch(eventId);
    if (gone(reply)) await underNewId();
  } else if (action === "patch" && gone(reply)) {
    // Gone from Google: written again, under a new id when the old one is still taken.
    action = "insert";
    reply = await post(eventId);
    if (reply.status === 409) await underNewId();
  }
  if (reply.status === 401) return needsReconnect(db, row, calendar, "google 401");
  if (!googleOk(reply)) throw googleFailure(reply);
  await saveEventRef(db, row, calendar, eventId, appointmentId, { calendar_id: calendar.calendarId, start: event.startIso, end: event.endIso, status: "confirmed" });
  // The reference it replaced no longer stands for a live event, so busy times never take it out.
  if (ref && ref.external_id !== eventId && ref.raw?.status !== "cancelled") {
    await saveEventRef(db, row, calendar, ref.external_id, appointmentId, { ...(ref.raw ?? {}), calendar_id: calendar.calendarId, status: "cancelled" });
  }
  return { result: { provider: "google", event_id: eventId, action } };
}

/**
 * Reads the next 21 days of busy times and hands them to
 * fh_calendar_busy_replace, which swaps the company's rows in one
 * transaction. A calendar Google reports an error for, or one missing from
 * the answer, throws: an empty set is never swapped in for a failed read.
 */
async function gcalBusy(db: any, row: Outbox, tokens: Tokens = new Map()) {
  const calendar = await connectedCalendar(db, row.org_id);
  if (!calendar) return NOT_CONNECTED;
  if (!googleConfigured()) { await defer(db, row, "Google not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET"); return { deferred: true }; }
  const grant = await accessToken(db, row, calendar, tokens);
  if ("foreign" in grant) return foreignToken(row, calendar);
  if ("reconnect" in grant) return needsReconnect(db, row, calendar, grant.reconnect);
  const from = Date.now();
  const timeMin = new Date(from).toISOString();
  const timeMax = new Date(from + BUSY_DAYS * 86_400_000).toISOString();
  const reply = await googleCall(grant.token, "POST", "/freeBusy", { timeMin, timeMax, items: [{ id: calendar.calendarId }] });
  if (reply.status === 401) return needsReconnect(db, row, calendar, "google 401");
  if (!googleOk(reply)) throw googleFailure(reply);
  const calendars = reply.body?.calendars && typeof reply.body.calendars === "object" ? reply.body.calendars : {};
  const keys = Object.keys(calendars);
  const entry = calendars[calendar.calendarId] ?? (keys.length === 1 ? calendars[keys[0]] : undefined);
  if (!entry || typeof entry !== "object") throw new Error("google freeBusy: the calendar is missing from the answer");
  if (Array.isArray(entry.errors) && entry.errors.length) throw new Error(`google freeBusy: ${String(entry.errors[0]?.reason ?? "error").slice(0, 60)}`);
  const busy = (Array.isArray(entry.busy) ? entry.busy : [])
    .filter((b: any) => typeof b?.start === "string" && typeof b?.end === "string" && Number.isFinite(Date.parse(b.start)) && Number.isFinite(Date.parse(b.end)))
    .map((b: any) => ({ start: b.start, end: b.end }));
  const stored = await rpc<number | null>(db, "fh_calendar_busy_replace", { p_org_id: row.org_id, p_busy: busy, p_synced_at: timeMin });
  return { result: stored == null ? { skipped: "a newer busy sync is stored" } : { busy: stored } };
}

// ---------------------------------------------------------------- AI agent (Claude)
/** The booking confirmation is a workflow text (appointment.booked), so the agent never writes its own. */
const BOOK_ALONE = "Call this alone when the client picks one of the listed times. The confirmation text goes out automatically, so do not confirm or restate the time in a message.";
const AGENT_TOOLS = [
  { name: "propose_message", description: "Propose one message to send to the client. Use the channel that fits the thread.",
    input_schema: { type: "object", properties: { channel: { type: "string", enum: ["sms", "email"] }, body: { type: "string" }, subject: { type: "string" } }, required: ["channel", "body"] } },
  { name: "add_tag", description: "Add a tag to the client record.", input_schema: { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] } },
  { name: "set_stage", description: "Move the client's job to a pipeline stage.", input_schema: { type: "object", properties: { stage: { type: "string", enum: ["lead", "quote", "job", "closed", "lost"] } }, required: ["stage"] } },
  { name: "create_task", description: "Create a task for the owner.", input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "escalate", description: "Hand this thread to the owner with a one line summary. Use for pricing, legal, insurance, complaints.", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
  { name: "no_action", description: "Nothing should be sent right now.", input_schema: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] } },
  { name: "book_call", description: `Book the phone call at one of the AVAILABLE CALL TIMES. ${BOOK_ALONE} Pass that time's start value exactly as listed.`,
    input_schema: { type: "object", properties: { start: { type: "string", description: "The start value of one listed call time, copied exactly." } }, required: ["start"] } },
  { name: "book_visit", description: `Book the free estimate visit at one of the AVAILABLE VISIT TIMES. ${BOOK_ALONE} Pass that time's start value exactly as listed.`,
    input_schema: { type: "object", properties: { start: { type: "string", description: "The start value of one listed visit time, copied exactly." } }, required: ["start"] } },
];

/** Booking tools, each offered only to an agent whose tools list it, and the booking type it books. */
const BOOKING_TOOLS: Record<string, { typeKey: string; heading: string }> = {
  book_call: { typeKey: "phone_call", heading: "AVAILABLE CALL TIMES" },
  book_visit: { typeKey: "free_estimate", heading: "AVAILABLE VISIT TIMES" },
};
/** How the prompt names an upcoming appointment of each booking type. */
const BOOKING_LABELS: Record<string, string> = { phone_call: "Phone call", free_estimate: "Free estimate visit" };
/** Appointment statuses that hold a time. */
const UPCOMING_STATUSES = ["booked", "confirmed"];
const SLOTS_OFFERED = 6;
/** A booking start must say its offset ("Z" or "+00:00"); a bare wall time is ambiguous. */
const START_WITH_OFFSET = /(Z|[+-]\d\d:?\d\d)$/;
const SLOT_DAYS = 7;
const DEFAULT_TIMEZONE = "America/Chicago";
/** A client message inside this window makes the agent's text a reply, which the daily agent started cap does not count. */
const REPLY_WINDOW_MS = 60 * 60_000;
/** Text channels: the first text any hour answers one of these. */
const TEXT_CHANNELS = ["sms", "mms"];
/** Channels where a client message means the client is in a live conversation. */
const CONVERSATION_CHANNELS = ["sms", "mms", "email", "messenger", "instagram", "webchat"];
const OWNER_HANDLING_TAG = "owner_handling";
/**
 * A text that tells the client a time is set ("you're all set", "your call is
 * booked", "see you Friday", or a sentence that opens with "All set" or
 * "Booked"), which only a booking may say. Talk about booking ("let's get a
 * call scheduled", "once your call is booked") does not count.
 */
const ASSERTS_SET = new RegExp([
  "(?<!\\b(?:once|when|after|until|till|if|before)\\s+(?:(?:your|the|our)\\s+)?)"
    + "\\b(?:you(?:'|\u2019)?re|you are|we(?:'|\u2019)?re|we are|(?:it|that|call|visit)(?:'|\u2019)?s|(?:it|that|call|visit) is)\\s+(?:all\\s+)?(?:set|booked|confirmed|scheduled|locked\\s+in)\\b",
  "\\bsee\\s+you\\s+(?:then|on|at|tomorrow|today|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\\b",
  "(?:^|[.!?\\n]\\s*)(?:all\\s+set|booked|confirmed|scheduled|locked\\s+in)\\b",
].join("|"), "i");
/** Weekday names and their short forms, read as the first three letters. */
const WEEKDAY_NAMES = /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;

/**
 * True when a text asserts a set time that no booking backs: nothing is
 * upcoming, or it names a weekday none of the upcoming appointments falls on
 * (in the company's zone).
 */
function assertsUnbookedTime(raw: string, upcoming: Appointment[], tz: string): boolean {
  const text = plainText(raw);
  if (!ASSERTS_SET.test(text)) return false;
  if (!upcoming.length) return true;
  const days = new Set(upcoming.map((a) => slotLabel(a.ms, tz).slice(0, 3).toLowerCase()));
  return [...text.matchAll(WEEKDAY_NAMES)].some((m) => !days.has(m[1].slice(0, 3).toLowerCase()));
}

/**
 * Dashes, for an agent whose guardrails set no_dashes (Parker's brand rule:
 * no dash of any kind in customer text). A hyphen between letters becomes a
 * space ("follow-up" reads "follow up"); a dash between words, spaced or an
 * em or en dash, becomes a comma ("Tuesday \u2014 does that work" reads
 * "Tuesday, does that work"). Any dash left after that (between numbers, at
 * the start of a line) holds the draft.
 */
const HYPHEN_IN_WORD = /(?<=\p{L})[-\u2010\u2011\uFE63\uFF0D](?=\p{L})/gu;
const SPACED_DASH = /(?<=[\p{L}\p{N}'"\u2019\u201D)])\s+[-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]\s+(?=[\p{L}'"\u2018\u201C(])/gu;
const WORD_DASH = /(?<=\p{L})[\u2012-\u2015\uFE58](?=\p{L})/gu;
const ANY_DASH = /[-\u2010-\u2015\u2212]/;
const GENERAL_CONTRACTOR = /general\s+contractor/i;
const withoutDashes = (text: string) => text.replace(HYPHEN_IN_WORD, " ").replace(SPACED_DASH, ", ").replace(WORD_DASH, ", ");

/** Text as a reader sees it: compatibility forms folded (NFKC) and invisible format characters (\p{Cf}, such as zero width spaces) removed. */
const plainText = (text: string) => text.normalize("NFKC").replace(/\p{Cf}/gu, "");
const RUN_MOVED_ON = { result: { skipped: "run changed while the agent worked" } };
/** Why a run held for a client message with an escalation word: it always goes to the owner as an escalation. */
const KEYWORD_HOLD = "escalation keyword in a client message";
/** What the owner reads when the model gave no summary of its own for such a run. */
const KEYWORD_SUMMARY = "They mentioned something that needs you, like a lawyer, insurance, a refund or a complaint.";
/** Why a run with no instructions closes without asking the model: an agent text already answered everything the client sent. */
const NOTHING_NEW = "nothing new to answer";
/** Why a run is held when a full page of history holds no answer of ours, so an older message went unread. */
const TOO_LONG = "conversation too long to check";
/** What the owner reads for a run held for a reason of its own when the model gave no summary. */
const FORCED_SUMMARY: Record<string, string> = {
  [KEYWORD_HOLD]: KEYWORD_SUMMARY,
  [TOO_LONG]: "They sent a long run of texts, more than the agent reads at once. Please read the conversation.",
};

type Slot = { start: string; ms: number; label: string };
type Appointment = { key: string | null; name: string | null; ms: number; status: string; callOutcome: string | null };
type BookAction = { type: "book"; booking_type_key: string; start: string };

/**
 * Save a run only while it still has the status this worker expects. False when
 * it moved on meanwhile (an owner rejected it or took the client over), so the
 * caller stops without sending or booking anything.
 */
async function saveAgentRun(db: any, run: any, expected: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await db.from("fh_agent_runs").update(patch).eq("id", run.id).eq("org_id", run.org_id).eq("status", expected).select("id").maybeSingle();
  if (error) throw new Error(`agent run save failed: ${error.message}`);
  return !!data;
}

function validTimezone(tz: unknown): string | null {
  if (typeof tz !== "string" || !tz) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return null; }
}

/** "Thu, Dec 3, 9:00 AM" in the given zone, with plain spaces (some ICU builds put a narrow space before AM). */
function slotLabel(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(new Date(ms)).replace(/[\u00a0\u2007\u202f]/g, " ");
}

/** Milliseconds the zone's wall clock is ahead of UTC at a moment. */
function zoneOffset(ms: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms)).map((part) => [part.type, Number(part.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** Midnight today in the zone, so a day of texts is the company's day. */
function startOfDay(ms: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(ms)).map((part) => [part.type, Number(part.value)]));
  const midnight = Date.UTC(p.year, p.month - 1, p.day);
  const guess = midnight - zoneOffset(ms, tz);
  return midnight - zoneOffset(guess, tz);
}

/** The day ("2026-12-03") and minutes after midnight of a moment, on the zone's clock. */
function wallClock(ms: number, tz: string): { day: string; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const NOON = 12 * 60;
const AFTERNOON = 13 * 60;

/**
 * The times to offer, spread over the week instead of one morning: day by
 * day, the earliest morning time (before noon) and the earliest time at or
 * after 1 pm, one of them when the day has only one, or the day's earliest
 * when it has neither, until SLOTS_OFFERED. Short of that, the next earliest
 * of the rest fill in. In time order.
 */
function spreadTimes(times: number[], tz: string): number[] {
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  const days = new Map<string, number[]>();
  for (const ms of sorted) {
    const { day } = wallClock(ms, tz);
    days.set(day, [...(days.get(day) ?? []), ms]);
  }
  const chosen = new Set<number>();
  for (const dayTimes of days.values()) {
    const morning = dayTimes.find((ms) => wallClock(ms, tz).minutes < NOON);
    const afternoon = dayTimes.find((ms) => wallClock(ms, tz).minutes >= AFTERNOON);
    const picks = morning === undefined && afternoon === undefined ? [dayTimes[0]] : [morning, afternoon].filter((ms): ms is number => ms !== undefined);
    for (const ms of picks) if (chosen.size < SLOTS_OFFERED) chosen.add(ms);
    if (chosen.size >= SLOTS_OFFERED) break;
  }
  for (const ms of sorted) {
    if (chosen.size >= SLOTS_OFFERED) break;
    chosen.add(ms);
  }
  return [...chosen].sort((a, b) => a - b);
}

/** Up to six open times in the next seven days for one booking type, spread over the week, labeled in the company's zone. */
async function loadSlots(db: any, publicKey: unknown, typeKey: string, fallbackTz: string): Promise<{ slots: Slot[]; tz: string }> {
  if (typeof publicKey !== "string" || !publicKey) return { slots: [], tz: fallbackTz };
  let found: any;
  try {
    found = await rpc<any>(db, "fh_booking_slots", { p_org_public_key: publicKey, p_type_key: typeKey, p_days: SLOT_DAYS });
  } catch (err) {
    log("worker", "booking slots unavailable", { typeKey, error: (err as Error).message });
    return { slots: [], tz: fallbackTz };
  }
  const tz = validTimezone(found?.timezone) ?? fallbackTz;
  const now = Date.now();
  const until = now + SLOT_DAYS * 86_400_000;
  const open = (Array.isArray(found?.slots) ? found.slots : [])
    .map((s: any) => Date.parse(String(s?.start ?? "")))
    .filter((ms: number) => Number.isFinite(ms) && ms > now && ms <= until);
  const slots = spreadTimes(open, tz).map((ms) => ({ start: new Date(ms).toISOString(), ms, label: slotLabel(ms, tz) }));
  return { slots, tz };
}

const zoneName = (tz: string) => (tz === DEFAULT_TIMEZONE ? "Central time" : tz);

/**
 * The client's appointments, newest first: the booking type, start, status
 * and call outcome only. Throws when they cannot be read, so nothing is
 * booked without knowing what is already booked.
 */
async function loadAppointments(db: any, orgId: string, clientId: string): Promise<Appointment[]> {
  const { data, error } = await db.from("fh_appointments").select("start_at, status, call_outcome, fh_booking_types(key, name)")
    .eq("org_id", orgId).eq("client_id", clientId).order("start_at", { ascending: false }).limit(50);
  if (error || !Array.isArray(data)) throw new Error(`appointment lookup failed: ${error?.message ?? "no rows"}`);
  return data.map((a: any) => {
    const type = Array.isArray(a.fh_booking_types) ? a.fh_booking_types[0] : a.fh_booking_types;
    return { key: type?.key ?? null, name: type?.name ?? null, ms: Date.parse(String(a.start_at ?? "")), status: String(a.status ?? ""), callOutcome: a.call_outcome ?? null };
  });
}

/** Booked times the client already has: type and time only, so the agent never books a second one. */
function upcomingSection(upcoming: Appointment[], tz: string): string {
  const lines = upcoming.map((a, i) => `${i + 1}. ${BOOKING_LABELS[a.key ?? ""] ?? a.name ?? "Appointment"}, ${slotLabel(a.ms, tz)}`);
  return `UPCOMING APPOINTMENTS (${zoneName(tz)}):\n${lines.join("\n")}\n`
    + "These are booked; never book another of the same kind. If the client wants to change or cancel one, do not book anything: call escalate with a short reason.";
}

function timesSection(heading: string, slots: Slot[], tz: string): string {
  const zone = zoneName(tz);
  if (!slots.length) return `${heading} (${zone}):\nNone open in the next ${SLOT_DAYS} days. Do not book a time; say our team will follow up with times.`;
  return `${heading} (${zone}; to book one, pass its start value exactly as written):\n${slots.map((s, i) => `${i + 1}. ${s.label}, start ${s.start}`).join("\n")}`;
}

/**
 * The agent texts sent to a client today (the company's day), how many of
 * them the agent started, and whether a text now would be a reply. A text is a
 * reply when the client wrote within the hour before it. Null when the
 * messages cannot be read, so the caller holds the draft.
 */
async function agentTextsToday(db: any, orgId: string, clientId: string, tz: string): Promise<{ all: number; started: number; isReply: boolean } | null> {
  const now = Date.now();
  const dayStart = startOfDay(now, tz);
  try {
    const { data, error } = await db.from("fh_messages").select("direction, sent_by_kind, channel, created_at")
      .eq("org_id", orgId).eq("client_id", clientId).neq("channel", "note")
      .gte("created_at", new Date(dayStart - REPLY_WINDOW_MS).toISOString())
      .order("created_at", { ascending: true }).limit(1000);
    if (error || !Array.isArray(data)) return null;
    const clientWrote = data.filter((m: any) => m.direction === "inbound" && CONVERSATION_CHANNELS.includes(m.channel))
      .map((m: any) => Date.parse(m.created_at)).filter(Number.isFinite);
    const replies = (at: number) => clientWrote.some((t: number) => t <= at && at - t <= REPLY_WINDOW_MS);
    const sent = data.filter((m: any) => m.direction === "outbound" && m.sent_by_kind === "agent")
      .map((m: any) => Date.parse(m.created_at)).filter((t: number) => Number.isFinite(t) && t >= dayStart);
    return { all: sent.length, started: sent.filter((t: number) => !replies(t)).length, isReply: replies(now) };
  } catch {
    return null;
  }
}

/** Known parties (fh_known_party) who are never a new lead, so never get a first text at night. */
const NOT_A_LEAD = ["owner", "sub", "partner"];

/**
 * True when a text now would be the first the client ever gets from us (no
 * outbound message of any kind but notes, whoever sent it) and answers a
 * text they sent within the hour. That text may go out at any hour. False
 * for an owner, sub or partner, and when the messages cannot be read, so
 * the window applies.
 */
async function firstTextAnyHour(db: any, orgId: string, clientId: string, knownParty: unknown): Promise<boolean> {
  if (typeof knownParty === "string" && NOT_A_LEAD.includes(knownParty)) return false;
  try {
    const { data: ours, error } = await db.from("fh_messages").select("id")
      .eq("org_id", orgId).eq("client_id", clientId).eq("direction", "outbound").neq("channel", "note").limit(1);
    if (error || !Array.isArray(ours) || ours.length) return false;
    const { data: theirs, error: theirError } = await db.from("fh_messages").select("id")
      .eq("org_id", orgId).eq("client_id", clientId).eq("direction", "inbound").in("channel", TEXT_CHANNELS)
      .gte("created_at", new Date(Date.now() - REPLY_WINDOW_MS).toISOString()).limit(1);
    return !theirError && Array.isArray(theirs) && theirs.length > 0;
  } catch {
    return false;
  }
}

/** When the company's next send window opens; in 30 minutes when that cannot be read or is not ahead. */
async function nextWindowStart(db: any, orgId: string): Promise<string> {
  const retry = new Date(Date.now() + 30 * 60_000).toISOString();
  try {
    const at = await rpc<string | null>(db, "fh_next_send_window_start", { p_org_id: orgId, p_at: new Date().toISOString() });
    const ms = Date.parse(String(at ?? ""));
    return Number.isFinite(ms) && ms > Date.now() ? new Date(ms).toISOString() : retry;
  } catch {
    return retry;
  }
}

const WAITING_DUPLICATE = "an earlier run answers at the window start";

/**
 * A run held only because the send window is closed waits for it: back to
 * pending (so a takeover meanwhile rejects it) with its outbox job requeued to
 * the window start, without burning an attempt. When the run carries no
 * instructions and another pending run of the same agent for the same client
 * will answer then, this one closes as no_action instead, so a client who
 * texted three times at night gets one reply. Whichever is processed first,
 * one stays pending.
 */
async function waitForWindow(db: any, row: Outbox, ar: any): Promise<{ deferred: true } | { result: Record<string, unknown> }> {
  if (!ar.input?.instructions) {
    const { data: others, error } = await db.from("fh_agent_runs").select("id")
      .eq("org_id", ar.org_id).eq("client_id", ar.client_id).eq("agent_id", ar.agent_id).eq("status", "pending").neq("id", ar.id).limit(1);
    if (!error && Array.isArray(others) && others.length) {
      if (!await saveAgentRun(db, ar, "running", { status: "no_action", error: WAITING_DUPLICATE, updated_at: new Date().toISOString() })) return RUN_MOVED_ON;
      return { result: { status: "no_action", reason: WAITING_DUPLICATE } };
    }
  }
  if (!await saveAgentRun(db, ar, "running", { status: "pending", updated_at: new Date().toISOString() })) return RUN_MOVED_ON;
  await requeue(db, row, await nextWindowStart(db, row.org_id), "outside send window");
  log("worker", "agent run waits for the send window", { id: row.id, agent_run_id: ar.id });
  return { deferred: true };
}

const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);
const nameWords = (s: unknown): string[] => (plainText(String(s ?? "")).match(/[\p{L}']+/gu) ?? []).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);

/**
 * The owner's first and last names, which customers must never see. Read from
 * each active owner's profile. A word under two letters is skipped (an initial
 * would match "a" or "I"), and so is a word of the company name: Parker
 * Construction Co. texts say "Parker" all day without naming Jesse. Null when
 * the names cannot be read, so the caller holds the draft.
 */
async function ownerNames(db: any, orgId: string, companyName: unknown): Promise<string[] | null> {
  try {
    const { data: members, error } = await db.from("org_members").select("user_id").eq("org_id", orgId).eq("role", "owner").is("revoked_at", null);
    if (error || !Array.isArray(members)) return null;
    const ids = members.map((m: any) => m.user_id).filter(Boolean);
    if (!ids.length) return [];
    const { data: profiles, error: profileError } = await db.from("profiles").select("user_id, full_name").in("user_id", ids);
    if (profileError || !Array.isArray(profiles)) return null;
    const company = new Set(nameWords(companyName).map((w) => w.toLowerCase()));
    const names = new Set<string>();
    for (const profile of profiles) {
      const parts = nameWords(profile?.full_name).filter((w) => !NAME_SUFFIXES.has(w.toLowerCase()));
      for (const word of [parts[0], parts.length > 1 ? parts[parts.length - 1] : undefined]) {
        if (word && word.length >= 2 && !company.has(word.toLowerCase())) names.add(word);
      }
    }
    return [...names];
  } catch {
    return null;
  }
}

const regexLiteral = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when any name stands as a whole word in the text, in any case, once both are plain text. */
function namesAnyone(raw: string, names: string[]): boolean {
  const text = plainText(raw);
  return names.some((name) => new RegExp(`(?<![\\p{L}\\p{N}])${regexLiteral(name)}(?![\\p{L}\\p{N}])`, "iu").test(text));
}

/**
 * An escalation keyword as a whole word (or words) in any case, with a plain
 * plural or past tense ("lawyers", "claims", "sued"), so "roof issue" never
 * matches "sue". Null for an empty keyword.
 */
function keywordPattern(keyword: unknown): RegExp | null {
  const words = plainText(String(keyword ?? "")).trim().split(/\s+/).filter(Boolean).map(regexLiteral);
  if (!words.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}(?:s|es|d|ed|ing)?(?![\\p{L}\\p{N}])`, "iu");
}

/** Our texts that never reached the client, which answer nothing. */
const NEVER_REACHED = ["held", "canceled", "failed", "undelivered"];

/** How many of the newest conversation messages the agent reads. */
const HISTORY_LIMIT = 20;

/**
 * A database time as microseconds, so two times compare exactly whatever the
 * number of fraction digits (Date.parse alone stops at milliseconds). NaN
 * when it does not read as a time.
 */
function instant(value: unknown): number {
  const text = String(value ?? "");
  const ms = Date.parse(text);
  const fraction = /T[0-9:]+\.([0-9]+)/.exec(text)?.[1] ?? "";
  return ms * 1000 + Number(`${fraction}000000`.slice(3, 6));
}

const reached = (m: any) => m?.direction === "outbound" && !NEVER_REACHED.includes(m.status);
/** A text an agent run wrote that reached the client. Reminders, confirmations, bridge calls and emails are not. */
const agentTextOf = (m: any) => reached(m) && m.sent_by_kind === "agent" && TEXT_CHANNELS.includes(m.channel);

type ClientSaid = { said: string[]; complete: boolean; answered: boolean };

/**
 * What the client sent that no answer of ours has read yet, as plain text
 * (history is newest first). An answer is an agent text that reached them:
 * everything up to the newest message its run read (read_through, kept on
 * the run) is answered. A text from a run that kept no read_through counts
 * up to its own time, as before, and an owner's own text counts up to its
 * time. Reminders, confirmations, bridge calls and emails answer nothing.
 * complete is false when a full page holds no answer reaching back far
 * enough, so an older message went unread. answered is true only when the
 * newest of our messages that reached the client is an agent text whose run
 * read every client message here: then there is nothing new to answer.
 */
async function clientSaidSince(db: any, orgId: string, history: any[]): Promise<ClientSaid> {
  const anchor = history.find((m) => agentTextOf(m) || (reached(m) && m.sent_by_kind === "user"));
  let through = anchor ? instant(anchor.created_at) : -Infinity;
  let readThrough: number | null = null;
  if (anchor && agentTextOf(anchor) && anchor.agent_run_id) {
    const { data, error } = await db.from("fh_agent_runs").select("id, output").eq("id", anchor.agent_run_id).eq("org_id", orgId).maybeSingle();
    if (error) throw new Error(`agent run lookup failed: ${error.message}`);
    const recorded = data?.output?.read_through;
    if (typeof recorded === "string" && Number.isFinite(instant(recorded))) through = readThrough = instant(recorded);
  }
  const said = history.filter((m) => m.direction === "inbound" && !(instant(m.created_at) <= through))
    .map((m) => plainText(`${m.subject ?? ""}\n${m.body ?? ""}`));
  const oldest = history[history.length - 1];
  const complete = history.length < HISTORY_LIMIT || (!!anchor && instant(oldest?.created_at) <= through);
  const answered = complete && !said.length && readThrough !== null && history.find(reached) === anchor;
  return { said, complete, answered };
}

async function runAgent(db: any, row: Outbox) {
  if (!anthropicConfigured()) { await defer(db, row, "Anthropic not configured: set ANTHROPIC_API_KEY"); return { deferred: true }; }
  const { data: ar, error: runError } = await db.from("fh_agent_runs").select("*").eq("id", row.agent_run_id).eq("org_id", row.org_id).single();
  if (runError) throw new Error(`agent run lookup failed: ${runError.message}`);
  if (!ar || ar.org_id !== row.org_id || ar.client_id !== row.client_id) throw fatal("agent run does not belong to this outbox context");
  if (!["pending", "running"].includes(ar.status)) return { result: { skipped: ar.status } };
  if (!await saveAgentRun(db, ar, ar.status, { status: "running", updated_at: new Date().toISOString() })) return RUN_MOVED_ON;
  const { data: agent, error: agentError } = await db.from("fh_agents").select("*").eq("id", ar.agent_id).eq("org_id", row.org_id).single();
  if (agentError) throw new Error(`agent lookup failed: ${agentError.message}`);
  if (!agent || agent.status !== "active") throw fatal("agent missing or paused");
  const agentTools: string[] = Array.isArray(agent.tools) ? agent.tools : [];

  const ctx = await rpc<any>(db, "fh_client_ctx", { p_client_id: ar.client_id, p_contact_id: ar.contact_id, p_event: ar.input ?? {} });
  const system = await rpc<string>(db, "fh_render_template", { p_text: agent.system_prompt, p_ctx: ctx });
  const tz = validTimezone(ctx?.company?.timezone) ?? DEFAULT_TIMEZONE;

  const { data: history, error: historyError } = await db.from("fh_messages")
    .select("id, channel, direction, body, subject, created_at, sent_by_kind, status, agent_run_id")
    .eq("conversation_id", ar.conversation_id).eq("org_id", row.org_id).neq("channel", "note")
    .order("created_at", { ascending: false }).limit(HISTORY_LIMIT);
  if (historyError) throw new Error(`conversation lookup failed: ${historyError.message}`);
  const thread = [...(history ?? [])].reverse().map((m: any) =>
    `[${m.created_at.slice(0, 16)} ${m.direction === "inbound" ? "CLIENT" : "US"} via ${m.channel}${m.status === "held" ? " (not sent, held)" : ""}] ${m.subject ? m.subject + " :: " : ""}${m.body ?? ""}`).join("\n");

  const guard = agent.guardrails ?? {};
  const escalateWords = (Array.isArray(guard.escalate_keywords) ? guard.escalate_keywords : []).map(keywordPattern).filter((p: RegExp | null): p is RegExp => !!p);
  // Fails closed: when the page ends before an answer of ours, an older message may hold a keyword.
  const clientSaid = await clientSaidSince(db, row.org_id, history ?? []);
  const forcedDraftReason = !escalateWords.length ? null
    : clientSaid.said.some((text) => escalateWords.some((p: RegExp) => p.test(text))) ? KEYWORD_HOLD
    : !clientSaid.complete ? TOO_LONG : null;
  // The newest message this run reads, kept on the run: a later run knows its text answered everything up to here.
  const readThrough: string | null = history?.[0]?.created_at ?? null;

  // A run nobody gave instructions to answers the client. When the agent text
  // they got last came from a run that read every message they sent (two
  // quick texts, the first run read and answered both), there is nothing to
  // answer.
  if (!ar.input?.instructions && clientSaid.answered) {
    if (!await saveAgentRun(db, ar, "running", { status: "no_action", error: NOTHING_NEW, output: { read_through: readThrough }, updated_at: new Date().toISOString() })) return RUN_MOVED_ON;
    return { result: { status: "no_action", reason: NOTHING_NEW } };
  }

  // Send window. A run that would auto send, held only because the window is
  // closed, waits for it instead of becoming a draft no one sends. The first
  // text a client ever gets, answering their text from the last hour, goes
  // out any hour.
  const mayAutoSend = ar.mode === "auto" && ["auto", "auto_within_rules"].includes(agent.autonomy);
  const knownParty = ctx?.client?.known_party;
  if (mayAutoSend && guard.business_hours_only && !forcedDraftReason
      && !await rpc<boolean>(db, "fh_in_send_window", { p_org_id: row.org_id, p_at: new Date().toISOString() })
      && !await firstTextAnyHour(db, row.org_id, ar.client_id, knownParty)) {
    return waitForWindow(db, row, ar);
  }

  // What the client already has booked, read only for an agent that can book.
  const canBook = Object.keys(BOOKING_TOOLS).some((tool) => agentTools.includes(tool));
  const appointments = canBook ? await loadAppointments(db, row.org_id, ar.client_id) : [];
  const now = Date.now();
  const upcoming = appointments.filter((a) => UPCOMING_STATUSES.includes(a.status) && Number.isFinite(a.ms) && a.ms >= now).sort((a, b) => a.ms - b.ms);
  const booked = new Set(upcoming.map((a) => a.key));
  // Call before visit: a visit only after a phone call the owner marked "book a visit".
  const callSaysVisit = appointments.some((a) => a.key === "phone_call" && a.callOutcome === "book_visit" && a.status !== "cancelled");
  // Once a call has an outcome the call is done; a missed bridge records none, so a reschedule still offers call times.
  const callDone = appointments.some((a) => a.key === "phone_call" && a.callOutcome);

  // Open times for each booking tool this agent has. Only a time listed here can be booked.
  const offered: Record<string, Slot[]> = {};
  const timeSections: string[] = upcoming.length ? [upcomingSection(upcoming, tz)] : [];
  for (const [tool, booking] of Object.entries(BOOKING_TOOLS)) {
    if (!agentTools.includes(tool) || booked.has(booking.typeKey)) continue;
    if (tool === "book_visit" && !callSaysVisit) continue;
    if (tool === "book_call" && callDone) continue;
    const { slots, tz: slotTz } = await loadSlots(db, ctx?.company?.public_key, booking.typeKey, tz);
    offered[tool] = slots;
    timeSections.push(timesSection(booking.heading, slots, slotTz));
  }
  const bookingTools = Object.keys(offered);

  const userPrompt = [
    `CLIENT RECORD:\n${JSON.stringify({ client: ctx.client, job: ctx.job, lead: ctx.lead ?? null }, null, 0)}`,
    `CONVERSATION (oldest first):\n${thread || "(no messages yet)"}`,
    ...timeSections,
    ar.input?.instructions ? `INSTRUCTIONS FROM THE WORKFLOW OR OWNER:\n${ar.input.instructions}` : "",
    `Decide what to do. Call exactly one primary tool (propose_message, escalate, or no_action). You may also call add_tag, set_stage, or create_task as side actions.`
      + (bookingTools.length ? ` When the client picks one of the listed times, call ${bookingTools.join(" or ")} alone with that time's start value: the confirmation text goes out automatically, so do not confirm or restate the time in a message.`
        + " Until a time is booked, never tell the client they are booked, confirmed, scheduled, all set or locked in. Never book a time that is not listed." : ""),
  ].filter(Boolean).join("\n\n");

  // A booking tool only when its times are listed; escalate whenever the prompt asks for it.
  const modelTools = new Set([...agentTools.filter((t) => !(t in BOOKING_TOOLS)), ...bookingTools, "propose_message", "no_action", ...(upcoming.length ? ["escalate"] : [])]);
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: agent.model || "claude-sonnet-5",
      max_tokens: 1024,
      system,
      tools: AGENT_TOOLS.filter((t) => modelTools.has(t.name)),
      messages: [{ role: "user", content: userPrompt }],
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = `anthropic ${res.status}: ${body?.error?.message ?? "error"}`;
    if (res.status === 400 || res.status === 401 || res.status === 403) throw fatal(m);
    throw new Error(m);
  }

  const blocks: any[] = body.content ?? [];
  const toolUses = blocks.filter((b) => b.type === "tool_use");
  const textOut = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  const proposal: Record<string, any> = { actions: [] as any[] };
  let booking: { tool: string; start: string } | null = null;
  for (const t of toolUses) {
    if (t.name === "propose_message") { proposal.channel = t.input.channel; proposal.body = t.input.body; if (t.input.subject) proposal.subject = t.input.subject; }
    else if (t.name === "escalate") { proposal.escalate = t.input.summary; proposal.actions.push({ type: "add_tag", tag: "needs_owner" }); }
    else if (t.name === "no_action") { proposal.no_action = t.input.reason; }
    else if (t.name === "add_tag") proposal.actions.push({ type: "add_tag", tag: t.input.tag });
    else if (t.name === "set_stage") proposal.actions.push({ type: "set_stage", stage: t.input.stage });
    else if (t.name === "create_task") proposal.actions.push({ type: "create_task", text: t.input.text });
    else if (t.name in BOOKING_TOOLS && t.name in offered && !booking) booking = { tool: t.name, start: String(t.input?.start ?? "") };
  }

  // Parker's no dash rule rewrites the words before anything checks or saves them.
  if (guard.no_dashes === true) {
    if (typeof proposal.body === "string") proposal.body = withoutDashes(proposal.body);
    if (typeof proposal.subject === "string") proposal.subject = withoutDashes(proposal.subject);
  }

  // A booking stands only at a time this run offered. Any other time is
  // refused: it is recorded for the owner but never becomes an action.
  let bookAction: BookAction | null = null;
  if (booking) {
    // A start without an offset would be read in the server's own zone, so it is never taken as an offered time.
    const ms = START_WITH_OFFSET.test(booking.start) ? Date.parse(booking.start) : NaN;
    const slot = offered[booking.tool].find((s) => s.ms === ms);
    const typeKey = BOOKING_TOOLS[booking.tool].typeKey;
    if (slot) { bookAction = { type: "book", booking_type_key: typeKey, start: slot.start }; proposal.actions.push(bookAction); }
    else proposal.refused_booking = { booking_type_key: typeKey, start: booking.start, reason: "time not offered" };
  }

  const usage = body.usage ?? {};
  // A task notice opens this client's conversation (dead-ends-7); a run with
  // none keeps the client link, which the Inbox opens the same way.
  const inboxLink = ar.conversation_id ? `/inbox/${encodeURIComponent(ar.conversation_id)}` : `/inbox?client=${ar.client_id}`;
  // A draft or escalation notice, texted to the owner, opens this run on Waits
  // for you (/waiting/:runId), which shows only for a company with an owner
  // alert phone (agentsOn); everywhere else it keeps the conversation link.
  // client= rides along so the owner alert trigger still knows the client
  // (one text per client and kind in five minutes).
  const waitingLink = await ownerGetsAlertTexts(db, row.org_id)
    ? `/waiting/${encodeURIComponent(ar.id)}?client=${encodeURIComponent(ar.client_id)}`
    : inboxLink;
  const output = { text: textOut, tool_uses: toolUses.map((t) => ({ name: t.name, input: t.input })), model: body.model, read_through: readThrough };
  const base = { output, proposal, tokens_in: usage.input_tokens ?? null, tokens_out: usage.output_tokens ?? null, updated_at: new Date().toISOString() };
  const draftNotice = () => rpc(db, "fh_notify_org", { p_org_id: row.org_id, p_kind: "ai_draft", p_title: `${agent.name} drafted a reply for ${ctx?.client?.name ?? "a customer"}`, p_body: (proposal.body ?? "").slice(0, 140), p_link: waitingLink, p_to: "owners", p_user_ids: null }).catch(() => {});

  const escalateToOwner = async () => {
    await createOwnerTasks(db, row, agent, proposal, inboxLink);
    await rpc(db, "fh_notify_org", { p_org_id: row.org_id, p_kind: "escalation", p_title: `${agent.name}: needs you`, p_body: proposal.escalate, p_link: waitingLink, p_to: "owners", p_user_ids: null }).catch(() => {});
    await rpc(db, "fh_tag_add", { p_org_id: row.org_id, p_client_id: ar.client_id, p_tag: "needs_owner", p_source: "agent", p_user: null }).catch(() => {});
  };

  // An escalation word in what the client said fails closed: whatever the
  // model returned (no_action, words with no tool, a draft, or a draft with
  // escalate), the run waits for the owner as an escalation, any draft kept
  // for the owner to send or change. A run held for another reason of its
  // own (a conversation too long to check) does the same when the model
  // answered nothing; a draft of it waits as a draft below.
  const nothingDone = !!proposal.no_action || (!proposal.body && !proposal.escalate && !booking);
  if (forcedDraftReason === KEYWORD_HOLD || (forcedDraftReason && nothingDone)) {
    if (!proposal.escalate) proposal.escalate = FORCED_SUMMARY[forcedDraftReason] ?? KEYWORD_SUMMARY;
    if (!proposal.actions.some((a: any) => a.type === "add_tag" && a.tag === "needs_owner")) proposal.actions.push({ type: "add_tag", tag: "needs_owner" });
    if (!await saveAgentRun(db, ar, "running", { ...base, status: "proposed", error: forcedDraftReason })) return RUN_MOVED_ON;
    await escalateToOwner();
    return { result: { status: "escalated", reason: forcedDraftReason } };
  }

  if (nothingDone) {
    if (!await saveAgentRun(db, ar, "running", { ...base, status: "no_action", error: proposal.no_action ?? null })) return RUN_MOVED_ON;
    await createOwnerTasks(db, row, agent, proposal, inboxLink);
    return { result: { status: "no_action" } };
  }
  if (proposal.escalate && !proposal.body) {
    if (!await saveAgentRun(db, ar, "running", { ...base, status: "proposed" })) return RUN_MOVED_ON;
    await escalateToOwner();
    return { result: { status: "escalated" } };
  }

  // auto send only inside the rules
  let autoOk = !proposal.escalate && mayAutoSend && !forcedDraftReason && !proposal.refused_booking;
  let autoBlock: string | null = forcedDraftReason ?? (proposal.escalate ? "agent requested owner review" : null) ?? (proposal.refused_booking ? "time not offered" : null);
  const hold = (reason: string) => { autoOk = false; autoBlock = reason; };
  if (autoOk && guard.never_promise_price && /\$\s?\d/.test(proposal.body ?? "")) hold("draft mentions a dollar amount");
  if (autoOk && guard.no_dashes === true) {
    const words = plainText(`${proposal.subject ?? ""}\n${proposal.body ?? ""}`);
    if (ANY_DASH.test(words)) hold("draft has a dash");
    else if (GENERAL_CONTRACTOR.test(words)) hold("draft says general contractor");
  }
  // An agent that can book may tell a client a time is set only with that booking.
  if (autoOk && canBook && !bookAction && assertsUnbookedTime(`${proposal.subject ?? ""}\n${proposal.body ?? ""}`, upcoming, tz)) hold("message confirms a time that was not booked");
  // Only where the agent's guardrails ask for it, so other companies behave as before.
  if (autoOk && guard.never_name_owner === true) {
    const names = await ownerNames(db, row.org_id, ctx?.company?.name);
    if (names === null) hold("could not verify owner name");
    else if (namesAnyone(`${proposal.subject ?? ""}\n${proposal.body ?? ""}`, names)) hold("draft names the owner");
  }
  // The window is checked again (it may have closed during the model call),
  // and so is the first text (a text of ours may have gone out meanwhile).
  // A closed window holds nothing here: when it is the only check that
  // fails, the run waits for the window below.
  let windowClosed = false;
  if (autoOk && guard.business_hours_only) {
    const inWindow = await rpc<boolean>(db, "fh_in_send_window", { p_org_id: row.org_id, p_at: new Date().toISOString() });
    const text = TEXT_CHANNELS.includes(proposal.channel ?? "sms");
    windowClosed = !inWindow && !(text && await firstTextAnyHour(db, row.org_id, ar.client_id, knownParty));
  }
  // With max_agent_texts_per_client_per_day set, it is a ceiling on every agent
  // text and max_messages_per_client_per_day counts only texts the agent
  // started. Without it, max_messages_per_client_per_day counts every agent
  // text, replies too, as it always has. A run that sends no text is not capped.
  const startedCap = Number(guard.max_messages_per_client_per_day) || 0;
  const replyAware = guard.max_agent_texts_per_client_per_day != null;
  const ceiling = replyAware ? Number(guard.max_agent_texts_per_client_per_day) || 0 : startedCap;
  if (autoOk && proposal.body && (startedCap > 0 || ceiling > 0)) {
    const sent = await agentTextsToday(db, row.org_id, ar.client_id, tz);
    if (!sent) hold("could not verify daily agent message cap");
    else if (!replyAware) { if (sent.all >= ceiling) hold("daily agent message cap reached"); }
    else if (ceiling > 0 && sent.all >= ceiling) hold("daily agent text ceiling reached");
    else if (startedCap > 0 && !sent.isReply && sent.started >= startedCap) hold("daily agent message cap reached");
  }
  // Last, so a takeover during the model call is seen as late as possible.
  if (autoOk) {
    const { data: handling, error: tagError } = await db.from("fh_client_tags").select("tag")
      .eq("org_id", row.org_id).eq("client_id", ar.client_id).eq("tag", OWNER_HANDLING_TAG).limit(1);
    if (tagError || !Array.isArray(handling)) hold("could not verify owner handling");
    else if (handling.length) hold("owner is handling this client");
  }

  if (autoOk && windowClosed) return waitForWindow(db, row, ar);
  if (!autoOk) {
    if (!await saveAgentRun(db, ar, "running", { ...base, status: "proposed", error: autoBlock })) return RUN_MOVED_ON;
    await createOwnerTasks(db, row, agent, proposal, inboxLink);
    await draftNotice();
    return { result: { status: "proposed", reason: autoBlock } };
  }

  // The run keeps its book action: fh_agent_run_approve books it and queues the
  // text in one transaction, so a text about a time never goes out unless
  // that time was booked, and nothing is booked twice.
  if (!await saveAgentRun(db, ar, "running", { ...base, status: "proposed", error: null })) return RUN_MOVED_ON;
  await createOwnerTasks(db, row, agent, proposal, inboxLink);
  let msgId: string | null;
  try {
    msgId = await rpc<string | null>(db, "fh_agent_run_approve", { p_agent_run_id: ar.id, p_body: null, p_channel: null });
  } catch (err) {
    // Nothing was booked or sent. The draft waits for the owner, unless the run moved on (a takeover rejects it).
    const reason = `not sent: ${(err as Error).message.replace(/^fh_agent_run_approve: /, "")}`.slice(0, 300);
    if (!await saveAgentRun(db, ar, "proposed", { error: reason, updated_at: new Date().toISOString() })) return RUN_MOVED_ON;
    await draftNotice();
    return { result: { status: "proposed", reason } };
  }
  await saveAgentRun(db, ar, "executed", { status: "auto_executed", updated_at: new Date().toISOString() });
  return { result: { status: "auto_executed", message_id: msgId } };
}

/** True when the company texts its owner alerts (fh_org_settings.owner_alert_phone set). Unreadable is no. */
async function ownerGetsAlertTexts(db: any, orgId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from("fh_org_settings").select("owner_alert_phone").eq("org_id", orgId).maybeSingle();
    return !error && typeof data?.owner_alert_phone === "string" && data.owner_alert_phone.trim() !== "";
  } catch {
    return false;
  }
}

/** Side actions that never need approval: tasks for the owner. */
async function createOwnerTasks(db: any, row: Outbox, agent: any, proposal: Record<string, any>, inboxLink: string) {
  for (const a of proposal.actions) {
    if (a.type === "create_task") {
      await rpc(db, "fh_notify_org", { p_org_id: row.org_id, p_kind: "task", p_title: a.text, p_body: `From ${agent.name}`, p_link: inboxLink, p_to: "owners", p_user_ids: null }).catch(() => {});
    }
  }
}
