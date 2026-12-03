// twilio-voice: call tracking, forwarding with whisper, voicemail, missed call events,
// owner first "press 1 to connect" calls, voice drops.
// Configure on each Twilio number:
//   Voice  "A call comes in"  POST  {FUNCTIONS_URL}/twilio-voice?action=inbound
//
// Loop guards. The office line rings the owner (voice_forward_to), and the
// owner's phone may forward unanswered calls back to the office line.
//   * A call from one of the company's own numbers is a bounced bridge or dial:
//     it is rejected as busy before Twilio answers it (<Reject> as the first
//     verb is never answered or billed), with no client. A booked call bridge
//     it came from is marked missed and emits call.bridge_missed; a caller
//     waiting on a dial is left to that dial's own result.
//   * A call forwarded from the owner (ForwardedFrom is the number the office
//     line rings, or fh_known_party says owner), or from a caller the owner is
//     still being rung for (an earlier call still ringing, made within the
//     number's ring time plus 15 seconds), skips the dial: greeting and
//     voicemail, marked missed so the text back still goes.
//   * The same leg shown under the owner's caller id (some carriers do that on
//     forwarded calls) while a dial still rings the owner (same window) is
//     rejected too.
// Nobody to text back: a blocked caller id, or the owner's own phone (the
// owner alert phone, a number the office line rings, or fh_known_party says
// owner). Nothing is stored: no client, no message, no call event. The
// transcript, with a link to the recording, goes to the owner (fh_owner_alert,
// no client). A blocked caller rings the owner first like anyone, then hears
// the generic greeting and closing (name and number, no promise of a text);
// the owner's own phone goes straight to the greeting and voicemail.
// The owner's own phone counts only at a company that set an owner alert phone
// (Parker does, plan Task 10); without one an owner, admin or manager call
// rings through and is stored like any call, as before this branch.
// Voicemail transcripts: a stranger's opens a voicemail lead (and, while
// speed_to_lead is not on, texts the owner "New lead: ..." itself); someone
// known (fh_known_party) alerts the owner with their name and the transcript.
// A dial to the owner reports back twice: the Dial action (dial_result), which
// Twilio skips when the caller hangs up first, and the <Number> status
// callback (dial_status), sent however the leg ends. Either may come first;
// one final call.inbound event goes per call, so a caller who hangs up while
// the owner's phone rings still gets the text back.
// A booked call that does not happen emits call.bridge_missed once per call:
// the owner does not answer or press 1, or the customer does not pick up
// after the owner pressed 1 (reason customer_no_answer).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin, readBody, twiml, twilioSignatureOk, xmlEscape, e164, spokenPhone, knownPartyName, rpc, log, text, FUNCTIONS_URL, tick } from "./lib.ts";

// How long a dial to the owner rings when the number sets no voice_timeout_sec
// (Twilio's own default for <Dial timeout>).
const DEFAULT_RING_SECONDS = 20;
// A call still marked ringing counts as ringing the owner for the number's ring
// time plus this much (for Twilio to start the dial and report back). Past that
// it rang out, or was answered, whether or not a report came.
const RING_GRACE_SECONDS = 15;
// How far back a call from one of our own numbers looks for the booked call bridge it came from.
const BOUNCE_LOOKBACK_SECONDS = 300;
// Twilio outbound call statuses that mean the owner's phone never connected.
const CALL_NOT_ANSWERED = ["busy", "no-answer", "failed", "canceled"];
// Message statuses of an outbound call that has ended (or never started).
const CALL_FINISHED = ["delivered", "undelivered", "failed", "canceled"];
// The CallStatus values of a leg that has ended. Twilio's completed status
// callback comes with one of these (twilio.com/docs/voice/twiml/number).
const LEG_ENDED = ["completed", "busy", "no-answer", "failed", "canceled"];
// The call_status values a dial result may still settle: ringing, or completed
// by the status callback (an answered leg, no event yet).
const DIAL_OPEN = ["ringing", "completed"];
// What callers hear on a number with no greeting or closing line of its own,
// as every number did before the office line.
const GENERIC_GREETING = "Thanks for calling. We are with another customer right now. Leave your name, number, and what you need, and we will call you right back.";
const GENERIC_CLOSING = "Thank you. We will call you back shortly.";

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return text("ok");
  const { data: p } = await readBody(req);
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  if (!(await twilioSignatureOk(req, p, authToken))) {
    log("twilio-voice", "bad signature", { url: req.url });
    return text("forbidden", 403);
  }
  const db = admin();
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "inbound";
  const messageId = url.searchParams.get("message_id");
  // A voicemail nobody can be texted back about (the owner's own phone, or a
  // blocked caller id) has no message; its callbacks carry the number instead.
  const noReply = noReplyTarget(url);

  try {
    switch (action) {
      case "inbound": return await inbound(db, p);
      case "whisper": return twiml(`<Say voice="Polly.Matthew">${xmlEscape(url.searchParams.get("text") ?? "Incoming call")}</Say>`);
      case "dial_result": return noReply && !messageId ? noReplyDialResult(p, noReply) : await dialResult(db, p, messageId);
      case "dial_status": return await dialStatus(db, p, messageId);
      case "recording_done": return noReply && !messageId ? await noReplyClosing(db, noReply) : await recordingDone(db, p, messageId);
      case "transcription": return noReply && !messageId ? await noReplyTranscript(db, p, noReply) : await transcription(db, p, messageId);
      case "connect": return await connect(db, messageId);
      case "bridge": return await bridge(db, p, messageId);
      case "bridge_result": return await bridgeResult(db, p, messageId);
      case "drop": return await drop(db, messageId);
      case "status": return await status(db, p, messageId);
      default: return twiml("");
    }
  } catch (e) {
    log("twilio-voice", "error", { action, error: (e as Error).message });
    return twiml(`<Say>Sorry, something went wrong. Please try again.</Say>`);
  }
});

// A caller rings one of the org numbers
async function inbound(db: any, p: Record<string, unknown>) {
  const from = e164(p.From); const to = e164(p.To); const sid = String(p.CallSid ?? "");
  if (!to || !sid) return twiml("");
  const { data: number } = await db.from("fh_phone_numbers").select("*").eq("e164", to).maybeSingle();
  if (!number) return twiml(`<Say>This number is not in service.</Say>`);

  // One of our own numbers calling in is a bridge or dial the owner's phone
  // forwarded back: never a caller, never rung again.
  const { data: found, error: numbersError } = await db.from("fh_phone_numbers").select("id, e164, voice_forward_to, voice_timeout_sec").eq("org_id", number.org_id);
  // Without the list, the number called is still known to be ours.
  if (numbersError) log("twilio-voice", "org numbers lookup failed", numbersError.message);
  const orgNumbers: any[] = numbersError ? [number] : (found ?? []);
  const forwardedFrom = e164(p.ForwardedFrom);
  if (from && orgNumbers.some((n: any) => e164(n.e164) === from)) {
    await markBounced(db, number.org_id, from, forwardedFrom);
    // Reject first: Twilio never answers it, so the leg that rang the owner
    // ends unanswered (busy) and its own dial result or status says so.
    return twiml(`<Reject reason="busy"/>`);
  }
  // A carrier that shows the owner's own number on calls it forwards: the leg
  // that rang the owner comes back as the owner while a dial still rings them.
  if (from && await ownerLegBounced(db, number.org_id, orgNumbers, from)) {
    log("twilio-voice", "bounced call", { from, forwarded_from: forwardedFrom, shown_as: "owner" });
    return twiml(`<Reject reason="busy"/>`);
  }

  // Nobody to text back, so nothing is stored: no client, no message, no call
  // event, and the transcript goes to the owner. A blocked caller id rings the
  // owner like any caller first; the owner's own phone gets the greeting and
  // voicemail with no dial.
  if (!from || blockedCallerId(p.From)) return await blockedCaller(db, number, orgNumbers, forwardedFrom, to);
  if (await isOwnerPhone(db, number.org_id, orgNumbers, from)) return voicemailPrompt(number, "", { caller: "owner", from });

  const resolved = await rpc<any>(db, "fh_resolve_client_locked", { p_org_id: number.org_id, p_phone: from, p_email: null, p_name: null, p_address: null, p_source: number.source_tag ? `call:${number.source_tag}` : "inbound_call" });
  const r = Array.isArray(resolved) ? resolved[0] : resolved;
  const clientId: string | null = r.client_id;
  const conversationId = await rpc<string>(db, "fh_conversation_for_client", { p_org_id: number.org_id, p_client_id: clientId });
  await db.from("fh_messages").insert({
    org_id: number.org_id, conversation_id: conversationId, client_id: clientId, channel: "call", direction: "inbound", status: "received",
    call_status: "ringing", from_address: from, to_address: to, provider: "twilio", provider_message_id: sid, sent_by_kind: "contact",
    phone_number_id: number.id, dedupe_key: `twilio:${sid}`, body: `Incoming call${number.source_tag ? " via " + number.source_tag : ""}`,
  });
  const { data: msg } = await db.from("fh_messages").select("id").eq("dedupe_key", `twilio:${sid}`).maybeSingle();
  const mid = msg?.id ?? "";
  const forward = e164(number.voice_forward_to);
  if (!forward) return voicemailPrompt(number, mid);

  const skip = await skipDial(db, number, orgNumbers, forward, from, forwardedFrom, sid);
  if (skip) {
    // Straight to the greeting. Marked missed now, since no dial result will come,
    // so the missed call text back still goes out.
    if (mid) {
      await db.from("fh_messages").update({ call_status: "missed", call_duration_sec: 0, updated_at: new Date().toISOString() }).eq("id", mid);
      await rpc(db, "fh_emit_event", { p_org_id: number.org_id, p_type: "call.inbound", p_client_id: clientId, p_contact_id: null,
        p_payload: { message_id: mid, channel: "call", call_status: "missed", phone_number_id: number.id, dial_skipped: skip }, p_source: "voice", p_dedupe_key: `twilio:call:${mid}:final` }).catch(() => {});
      await tick(db);
    }
    return voicemailPrompt(number, mid);
  }

  const record = number.voice_record ? ` record="record-from-answer-dual" recordingStatusCallback="${FUNCTIONS_URL}/twilio-voice?action=recording_done&amp;message_id=${mid}"` : "";
  const settle = ` statusCallback="${FUNCTIONS_URL}/twilio-voice?action=dial_status&amp;message_id=${mid}" statusCallbackEvent="completed"`;
  return dialOwner(number, to, forward, `message_id=${mid}`, record, settle);
}

// Ring the owner. target: what the dial result is about (a message, or a
// caller nobody can text back). record and settle: extra Dial and Number attributes.
function dialOwner(number: any, to: string, forward: string, target: string, record: string, settle: string) {
  const whisper = number.voice_whisper ?? `Call from ${number.label ?? "your business line"}${number.source_tag ? ", " + number.source_tag : ""}.`;
  return twiml(
    `<Dial timeout="${number.voice_timeout_sec ?? DEFAULT_RING_SECONDS}" callerId="${xmlEscape(to)}" action="${FUNCTIONS_URL}/twilio-voice?action=dial_result&amp;${target}"${record}>` +
    `<Number url="${FUNCTIONS_URL}/twilio-voice?action=whisper&amp;text=${encodeURIComponent(whisper)}"${settle}>${xmlEscape(forward)}</Number></Dial>`,
  );
}

// A blocked caller id: nobody to text back, so nothing is stored. They ring
// the owner like any caller (unless the owner's phone already rang and
// forwarded them here), and an unanswered dial falls through to voicemail.
// They hear the generic lines, which ask for a name and number and never
// promise a text.
async function blockedCaller(db: any, number: any, orgNumbers: any[], forwardedFrom: string | null, to: string) {
  const noReply: NoReply = { caller: "blocked", numberId: number.id };
  const forward = e164(number.voice_forward_to);
  if (!forward || await skipDial(db, number, orgNumbers, forward, null, forwardedFrom, "")) return voicemailPrompt(number, "", noReply);
  return dialOwner(number, to, forward, noReplyQuery(noReply), "", "");
}

// The dial for a caller nobody can text back ended: answered, or on to voicemail.
function noReplyDialResult(p: Record<string, unknown>, noReply: NoReply) {
  const st = String(p.DialCallStatus ?? ""); const dur = Number(p.DialCallDuration ?? 0);
  if (st === "completed" && dur > 0 && String(p.DialBridged ?? "") !== "false") return twiml("<Hangup/>");
  return voicemailPrompt({ id: noReply.numberId }, "", noReply);
}

// Why the owner is not rung for this call, or null to ring them.
//   forwarded_from_owner  the owner's phone forwarded it here unanswered
//   repeat_caller         the owner is still being rung for an earlier call from
//                         this caller (ringing, made within the ring time)
async function skipDial(db: any, number: any, orgNumbers: any[], forward: string, from: string | null, forwardedFrom: string | null, sid: string): Promise<string | null> {
  if (forwardedFrom) {
    if (forwardedFrom === forward) return "forwarded_from_owner";
    try {
      if (await rpc<string | null>(db, "fh_known_party", { p_org_id: number.org_id, p_phone: forwardedFrom }) === "owner") return "forwarded_from_owner";
    } catch (e) {
      log("twilio-voice", "known party lookup failed", (e as Error).message);
    }
  }
  if (!from) return null;
  // Calls to a number that rings the owner, from this caller, other than this
  // one, still ringing (never answered, no result yet). A call the owner
  // answered, or one that already rang out, does not stop a redial ringing them.
  const ringing = ringsOwner(orgNumbers);
  if (!ringing.length) return null;
  const since = ringingSince(orgNumbers.filter((n: any) => ringing.includes(n.id)));
  const { data: recent, error } = await db.from("fh_messages").select("id")
    .eq("org_id", number.org_id).eq("channel", "call").eq("direction", "inbound").eq("from_address", from).eq("call_status", "ringing")
    .in("phone_number_id", ringing).neq("dedupe_key", `twilio:${sid}`).gte("created_at", since).limit(1);
  if (error) { log("twilio-voice", "repeat caller lookup failed", error.message); return null; }
  return recent?.length ? "repeat_caller" : null;
}

// The ids of the numbers that ring the owner (voice_forward_to set).
function ringsOwner(orgNumbers: any[]): string[] {
  return orgNumbers.filter((n: any) => e164(n.voice_forward_to)).map((n: any) => n.id);
}

// The oldest a call on these numbers can be and still be ringing the owner:
// the longest ring time among them plus the grace.
function ringingSince(numbers: any[]): string {
  const ring = Math.max(...numbers.map((n: any) => Number(n.voice_timeout_sec ?? DEFAULT_RING_SECONDS) || DEFAULT_RING_SECONDS));
  return new Date(Date.now() - (ring + RING_GRACE_SECONDS) * 1000).toISOString();
}

// The owner's own phone: the owner alert phone, a number the office line
// rings, or fh_known_party says owner (an owner, admin or manager profile
// phone). Only at a company with an owner alert phone; a failed settings
// lookup counts as one, and the phones are compared directly before
// fh_known_party, so a failed lookup still knows 629.
async function isOwnerPhone(db: any, orgId: string, orgNumbers: any[], from: string): Promise<boolean> {
  const { data: settings, error } = await db.from("fh_org_settings").select("owner_alert_phone").eq("org_id", orgId).maybeSingle();
  if (error) log("twilio-voice", "owner alert phone lookup failed", error.message);
  const alert = e164(settings?.owner_alert_phone);
  if (!error && !alert) return false;
  if (alert === from || orgNumbers.some((n: any) => e164(n.voice_forward_to) === from)) return true;
  try {
    return await rpc<string | null>(db, "fh_known_party", { p_org_id: orgId, p_phone: from }) === "owner";
  } catch (e) {
    log("twilio-voice", "known party lookup failed", (e as Error).message);
    return false;
  }
}

// A call showing a number the office line rings, while a dial to that number
// is still ringing: the owner's carrier forwarded that dial back under the
// owner's caller id. A call from the owner's phone at any other time is the owner.
async function ownerLegBounced(db: any, orgId: string, orgNumbers: any[], from: string): Promise<boolean> {
  const rings = orgNumbers.filter((n: any) => e164(n.voice_forward_to) === from);
  if (!rings.length) return false;
  const ringing = rings.map((n: any) => n.id);
  const since = ringingSince(rings);
  const { data, error } = await db.from("fh_messages").select("id")
    .eq("org_id", orgId).eq("channel", "call").eq("direction", "inbound").eq("call_status", "ringing")
    .in("phone_number_id", ringing).gte("created_at", since).limit(1);
  if (error) { log("twilio-voice", "owner leg lookup failed", error.message); return false; }
  return Boolean(data?.length);
}

// Caller id withheld. Twilio now sends "anonymous" in From
// (twilio.com/en-us/changelog/changes-to-withheld-caller-id-behavior); some
// carriers send a word spelled on the keypad (support.twilio.com article
// 223179988: RESTRICTED, BLOCKED, UNKNOWN, ANONYMOUS, UNAVAILABLE, EMPTY).
// Anything that is not a phone number counts too.
const WITHHELD_DIGITS = new Set(["7378742833", "2562533", "8656696", "266696687", "86282452253", "464"]);
function blockedCallerId(raw: unknown): boolean {
  if (!e164(raw)) return true;
  const digits = String(raw).replace(/\D/g, "");
  return WITHHELD_DIGITS.has(digits) || (digits.length === 11 && digits.startsWith("1") && WITHHELD_DIGITS.has(digits.slice(1)));
}

// A call from one of our own numbers. It may be a booked call bridge to the
// owner from that number (sent, not answered, not finished, in the last few
// minutes): the newest is marked missed. One the owner answered (call_status
// answered, set by connect) is not it. A caller waiting on a dial to the
// owner is left alone; the rejected leg ends that dial, and its own dial
// result says how.
async function markBounced(db: any, orgId: string, ownNumber: string, forwardedFrom: string | null) {
  const since = new Date(Date.now() - BOUNCE_LOOKBACK_SECONDS * 1000).toISOString();
  const { data: bridges, error } = await db.from("fh_messages").select("id, org_id, client_id, status, call_status, created_at")
    .eq("org_id", orgId).eq("channel", "call").eq("direction", "outbound").eq("from_address", ownNumber)
    .gte("created_at", since).order("created_at", { ascending: false }).limit(5);
  if (error) { log("twilio-voice", "bounce lookup failed", error.message); return; }
  const bridge = (bridges ?? []).find((m: any) => !m.call_status && !CALL_FINISHED.includes(m.status)) ?? null;
  log("twilio-voice", "bounced call", { from: ownNumber, forwarded_from: forwardedFrom, bridge: bridge?.id ?? null });
  if (!bridge) return;
  await db.from("fh_messages").update({ call_status: "missed", updated_at: new Date().toISOString() }).eq("id", bridge.id);
  await bridgeMissed(db, bridge, "missed");
}

// A booked call (an outbox call row with payload.appointment_id) did not reach
// the owner. One event per call, however many reports say so.
async function bridgeMissed(db: any, msg: { id: string; org_id: string; client_id: string | null }, callStatus: string, reason?: string) {
  const { data: box, error } = await db.from("fh_outbox").select("payload")
    .eq("org_id", msg.org_id).eq("message_id", msg.id).eq("kind", "call").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) { log("twilio-voice", "bridge outbox lookup failed", error.message); return; }
  const appointmentId = box?.payload?.appointment_id;
  if (!appointmentId) return;
  await rpc(db, "fh_emit_event", { p_org_id: msg.org_id, p_type: "call.bridge_missed", p_client_id: msg.client_id, p_contact_id: null,
    p_payload: { appointment_id: appointmentId, client_id: msg.client_id, message_id: msg.id, call_status: callStatus, ...(reason ? { reason } : {}) },
    p_source: "voice", p_dedupe_key: `twilio:bridge_missed:${msg.id}` })
    .catch((e) => log("twilio-voice", "bridge missed event failed", (e as Error).message));
  await tick(db);
}

type NoReply = { caller: "owner" | "blocked"; from?: string; numberId?: string };

// The number's own greeting, or the generic one every number had before. A
// voicemail with nobody to text back carries the number, who called and
// (for the owner) their phone instead of a message id. A blocked caller
// always hears the generic greeting: the number's own may promise a text.
function voicemailPrompt(number: any, mid: string, noReply?: NoReply) {
  const greeting = noReply?.caller === "blocked" ? GENERIC_GREETING : String(number.voicemail_greeting ?? "").trim() || GENERIC_GREETING;
  const target = noReply ? noReplyQuery({ ...noReply, numberId: String(number.id ?? "") }) : `message_id=${mid}`;
  return twiml(
    `<Say voice="Polly.Matthew">${xmlEscape(greeting)}</Say>` +
    `<Record maxLength="120" playBeep="true" action="${FUNCTIONS_URL}/twilio-voice?action=recording_done&amp;${target}" transcribe="true" transcribeCallback="${FUNCTIONS_URL}/twilio-voice?action=transcription&amp;${target}" />`,
  );
}

// The query that carries a no reply caller through the dial and voicemail callbacks.
function noReplyQuery(noReply: NoReply): string {
  return `number_id=${encodeURIComponent(noReply.numberId ?? "")}&amp;caller=${noReply.caller}${noReply.from ? `&amp;from=${encodeURIComponent(noReply.from)}` : ""}`;
}

function noReplyTarget(url: URL): NoReply | null {
  const caller = url.searchParams.get("caller");
  const numberId = url.searchParams.get("number_id");
  if ((caller !== "owner" && caller !== "blocked") || !numberId) return null;
  return { caller, numberId, from: e164(url.searchParams.get("from")) ?? undefined };
}

// The owner or a blocked caller left a voicemail: the closing line, nothing
// stored. A blocked caller hears the generic one, which promises no text.
async function noReplyClosing(db: any, noReply: NoReply) {
  const closing = noReply.caller === "blocked" ? GENERIC_CLOSING : await closingLine(db, noReply.numberId ?? null);
  return twiml(`<Say voice="Polly.Matthew">${xmlEscape(closing)}</Say><Hangup/>`);
}

// Their transcript goes to the owner: straight to the owner's phone
// (fh_owner_alert takes no client), or, when nothing was queued (no alert
// phone, 629 opted out, the same words a moment ago) or it failed, an in app
// notice. The notice's title and body join into the same words, so the
// notice's own owner alert text is not sent twice. The body ends with a link
// to the recording (the transcription callback carries RecordingUrl), so a
// failed transcript still leaves the owner a way to hear the callback number.
async function noReplyTranscript(db: any, p: Record<string, unknown>, noReply: NoReply) {
  const t = String(p.TranscriptionText ?? "").trim();
  const failed = String(p.TranscriptionStatus ?? "") === "failed";
  if (!t && !failed) return text("", 204);
  const { data: number, error } = await db.from("fh_phone_numbers").select("id, org_id").eq("id", noReply.numberId).maybeSingle();
  if (error || !number) { log("twilio-voice", "no reply voicemail number not found", { number_id: noReply.numberId, error: error?.message }); return text("", 204); }
  const title = `Voicemail from ${noReply.caller === "owner" && noReply.from ? spokenPhone(noReply.from) : "a blocked number"}`;
  const recording = p.RecordingUrl ? `${String(p.RecordingUrl)}.mp3` : null;
  const said = (t || "Left a voicemail that could not be transcribed.") + (recording ? `\nListen: ${recording}` : "");
  let queued: string | null = null;
  try {
    queued = await rpc<string | null>(db, "fh_owner_alert", { p_org_id: number.org_id, p_client_id: null, p_kind: "voicemail", p_text: `${title}\n${said}`, p_link: null });
  } catch (e) {
    log("twilio-voice", "no reply voicemail alert failed", (e as Error).message);
  }
  if (!queued) {
    await rpc(db, "fh_notify_org", { p_org_id: number.org_id, p_kind: "voicemail", p_title: title, p_body: said, p_link: null, p_to: "owners" })
      .catch((e) => log("twilio-voice", "no reply voicemail notice failed", (e as Error).message));
  }
  await tick(db);
  return text("", 204);
}

// What a caller hears after leaving a voicemail: the number's own closing line
// (voice_closing), or the generic one.
async function closingLine(db: any, numberId: string | null): Promise<string> {
  if (!numberId) return GENERIC_CLOSING;
  const { data, error } = await db.from("fh_phone_numbers").select("voice_closing").eq("id", numberId).maybeSingle();
  if (error) log("twilio-voice", "closing line lookup failed", error.message);
  return String(data?.voice_closing ?? "").trim() || GENERIC_CLOSING;
}

// The forward leg ended with the caller still on the line: answered, or
// missed. Twilio does not request this when the caller hangs up first; the
// status callback (dial_status) covers that. Either may come first, or twice:
// the call changes only while it is still ringing, or completed by the status
// callback (which emitted nothing), so one final event goes per call. What the
// caller hears follows this dial either way.
async function dialResult(db: any, p: Record<string, unknown>, mid: string | null) {
  const st = String(p.DialCallStatus ?? "");
  const dur = Number(p.DialCallDuration ?? 0);
  if (!mid) return twiml("");
  const { data: msg } = await db.from("fh_messages").select("id, phone_number_id").eq("id", mid).maybeSingle();
  if (!msg) return twiml("");
  const { data: number } = await db.from("fh_phone_numbers").select("*").eq("id", msg.phone_number_id).maybeSingle();
  // Answered and connected to the caller. DialBridged false means the owner's
  // phone picked up but never joined the caller (hung up during the whisper).
  if (st === "completed" && dur > 0 && String(p.DialBridged ?? "") !== "false") {
    const done = await settleDial(db, mid, DIAL_OPEN, { call_status: "completed", call_duration_sec: dur, status: "received" });
    if (done) await finalEvent(db, done, { call_status: "completed", duration_sec: dur });
    return twiml("<Hangup/>");
  }
  // Not answered: Twilio's own status, or missed when it says completed with
  // nobody on the line.
  const missed = CALL_NOT_ANSWERED.includes(st) ? st : st === "completed" ? "missed" : (st || "no-answer");
  const done = await settleDial(db, mid, DIAL_OPEN, { call_status: missed, call_duration_sec: dur });
  if (done) {
    await finalEvent(db, done, { call_status: missed });
    await tick(db);
  }
  return voicemailPrompt(number ?? {}, mid);
}

// Twilio's status callback on the <Number> noun: sent when the leg to the
// owner ends, however it ends, even when the caller hung up first and no dial
// result will come (support.twilio.com article 55048623661851). It acts only
// on a call still ringing. A leg never answered marks the call missed and
// emits its final event, so the text back goes. An answered leg (completed,
// with time on the line) marks it completed with no event: a dial result that
// still comes decides, since DialBridged false means the owner never joined.
async function dialStatus(db: any, p: Record<string, unknown>, mid: string | null) {
  const st = String(p.CallStatus ?? "");
  const dur = Number(p.CallDuration ?? 0);
  if (!mid || !LEG_ENDED.includes(st)) return text("", 204);
  const answered = st === "completed" && dur > 0;
  const done = await settleDial(db, mid, ["ringing"], answered ? { call_status: "completed", call_duration_sec: dur } : { call_status: "missed", call_duration_sec: 0 });
  if (done && !answered) {
    await finalEvent(db, done, { call_status: "missed" });
    await tick(db);
  }
  return text("", 204);
}

// Moves an inbound call from one of the given statuses to its outcome, in one
// update, and returns the row when this request is the one that moved it.
async function settleDial(db: any, mid: string, from: string[], patch: Record<string, unknown>) {
  const { data, error } = await db.from("fh_messages").update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", mid).eq("channel", "call").eq("direction", "inbound").in("call_status", from)
    .select("id, org_id, client_id, contact_id, phone_number_id");
  if (error) { log("twilio-voice", "dial outcome not saved", { message_id: mid, error: error.message }); return null; }
  return (data ?? [])[0] ?? null;
}

// The call's one final call.inbound event.
async function finalEvent(db: any, msg: any, outcome: Record<string, unknown>) {
  await rpc(db, "fh_emit_event", { p_org_id: msg.org_id, p_type: "call.inbound", p_client_id: msg.client_id, p_contact_id: msg.contact_id,
    p_payload: { message_id: msg.id, channel: "call", ...outcome, phone_number_id: msg.phone_number_id }, p_source: "voice", p_dedupe_key: `twilio:call:${msg.id}:final` })
    .catch((e) => log("twilio-voice", "call event failed", { message_id: msg.id, error: (e as Error).message }));
}

async function recordingDone(db: any, p: Record<string, unknown>, mid: string | null) {
  if (!mid) return twiml("");
  const rec = p.RecordingUrl ? `${String(p.RecordingUrl)}.mp3` : null;
  const dur = Number(p.RecordingDuration ?? 0);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (rec) patch.recording_url = rec;
  // a Record verb (voicemail) sends RecordingDuration; the Dial record sends RecordingStatus
  if (p.RecordingDuration !== undefined && !p.RecordingStatus) { patch.call_status = "voicemail"; patch.body = `Voicemail (${dur}s)`; }
  const { data: msg } = await db.from("fh_messages").update(patch).eq("id", mid).select("phone_number_id").maybeSingle();
  if (p.RecordingStatus) return twiml("");
  const closing = await closingLine(db, msg?.phone_number_id ?? null);
  return twiml(`<Say voice="Polly.Matthew">${xmlEscape(closing)}</Say><Hangup/>`);
}

async function transcription(db: any, p: Record<string, unknown>, mid: string | null) {
  if (!mid) return text("", 204);
  const t = String(p.TranscriptionText ?? "").trim();
  const failed = String(p.TranscriptionStatus ?? "") === "failed";
  const { data: msg } = await db.from("fh_messages").select("id, org_id, client_id, conversation_id, from_address, transcript").eq("id", mid).maybeSingle();
  if (t) await db.from("fh_messages").update({ transcript: t, body: `Voicemail: ${t.slice(0, 500)}`, updated_at: new Date().toISOString() }).eq("id", mid);
  // A repeat of a transcript already handled, or nothing to say.
  if (!msg || (!t && !failed) || (t && msg.transcript === t)) return text("", 204);
  const from = e164(msg.from_address);
  if (!from) return text("", 204);
  await voicemailLeadOrAlert(db, msg, from, t || "Left a voicemail that could not be transcribed. Listen to it in the inbox.");
  await tick(db);
  return text("", 204);
}

// True while the company's speed_to_lead workflow is on (it sends the new lead
// alert). Unsure is no, so the owner is told; fh_owner_alert keeps a second
// alert about the same lead within five minutes from going out.
async function speedToLeadOn(db: any, orgId: string): Promise<boolean> {
  const { data, error } = await db.from("fh_workflows").select("id").eq("org_id", orgId).eq("key", "speed_to_lead").eq("status", "active").limit(1);
  if (error) { log("twilio-voice", "speed_to_lead lookup failed", error.message); return false; }
  return Boolean(data?.length);
}

// A stranger's voicemail opens a lead (the voicemail channel); someone known
// gets no lead, and the owner is told who called and what they said. When it
// cannot tell, the owner is told, with no lead.
async function voicemailLeadOrAlert(db: any, msg: any, from: string, said: string) {
  let party: string | null | undefined;
  try {
    party = await rpc<string | null>(db, "fh_known_party", { p_org_id: msg.org_id, p_phone: from });
  } catch (e) {
    log("twilio-voice", "known party lookup failed", (e as Error).message);
  }
  if (party === null) {
    const captured = await rpc<{ client_id?: string; duplicate?: boolean } | null>(db, "fh_lead_capture", {
      p_org_id: msg.org_id, p_via: "voicemail", p_name: null, p_phone: from, p_email: null, p_address: null,
      p_message: said, p_attribution: {}, p_dedupe_key: `twilio:voicemail:${msg.id}`, p_sms_consent: false,
      p_data: { message_id: msg.id },
    }).catch((e) => { log("twilio-voice", "voicemail lead failed", { message_id: msg.id, error: (e as Error).message }); return null; });
    // While speed_to_lead is not on (its new lead alert would tell the owner), the owner is texted here.
    if (captured && !captured.duplicate && !await speedToLeadOn(db, msg.org_id)) {
      const client = captured.client_id ?? msg.client_id ?? null;
      const name = await knownPartyName(db, msg.org_id, null, from, client);
      const link = msg.conversation_id ? `/inbox/${msg.conversation_id}` : `/inbox?client=${client}`;
      await rpc(db, "fh_owner_alert", { p_org_id: msg.org_id, p_client_id: client, p_kind: "new_lead", p_text: `New lead: ${name}. Left a voicemail: ${said}`, p_link: link })
        .catch((e) => log("twilio-voice", "voicemail lead alert failed", { message_id: msg.id, error: (e as Error).message }));
    }
    return;
  }
  const name = await knownPartyName(db, msg.org_id, party, from, msg.client_id ?? null);
  const link = msg.conversation_id ? `/inbox/${msg.conversation_id}` : `/inbox?client=${msg.client_id}`;
  await rpc(db, "fh_notify_org", { p_org_id: msg.org_id, p_kind: "voicemail", p_title: `Voicemail from ${name}`, p_body: said, p_link: link, p_to: "owners" })
    .catch((e) => log("twilio-voice", "voicemail alert failed", { message_id: msg.id, error: (e as Error).message }));
}

// Owner first call: whisper who it is, press 1 to connect to the lead. Twilio
// asks for this once the owner picked up, so the call is marked answered (when
// it says nothing yet): a bounce from another dial is then never taken for
// this call, and status() still emits bridge_missed if no key is pressed.
async function connect(db: any, mid: string | null) {
  if (!mid) return twiml("<Hangup/>");
  const { error } = await db.from("fh_messages").update({ call_status: "answered", updated_at: new Date().toISOString() }).eq("id", mid).is("call_status", null);
  if (error) log("twilio-voice", "answered not saved", { message_id: mid, error: error.message });
  const { data: msg } = await db.from("fh_messages").select("body").eq("id", mid).maybeSingle();
  const whisper = msg?.body ?? "New lead waiting. Press 1 to connect.";
  return twiml(
    `<Gather numDigits="1" timeout="8" action="${FUNCTIONS_URL}/twilio-voice?action=bridge&amp;message_id=${mid}">` +
    `<Say voice="Polly.Matthew">${xmlEscape(whisper)}</Say></Gather><Say voice="Polly.Matthew">No answer. Goodbye.</Say><Hangup/>`,
  );
}

async function bridge(db: any, p: Record<string, unknown>, mid: string | null) {
  if (!mid) return twiml("<Hangup/>");
  const { data: msg } = await db.from("fh_messages").select("id, org_id, client_id, to_address, from_address, phone_number_id").eq("id", mid).maybeSingle();
  if (String(p.Digits ?? "") !== "1" || !msg?.to_address) {
    await db.from("fh_messages").update({ call_status: "declined", updated_at: new Date().toISOString() }).eq("id", mid);
    if (msg) await bridgeMissed(db, msg, "declined");
    return twiml(`<Say voice="Polly.Matthew">Okay, not connecting. Goodbye.</Say><Hangup/>`);
  }
  await db.from("fh_messages").update({ call_status: "connecting", updated_at: new Date().toISOString() }).eq("id", mid);
  // Recorded only when the number allows it (voice_record); unknown means no.
  const { data: number } = msg.phone_number_id
    ? await db.from("fh_phone_numbers").select("voice_record").eq("id", msg.phone_number_id).eq("org_id", msg.org_id).maybeSingle()
    : { data: null };
  const record = number?.voice_record === true
    ? ` record="record-from-answer-dual" recordingStatusCallback="${FUNCTIONS_URL}/twilio-voice?action=recording_done&amp;message_id=${mid}"`
    : "";
  const action = ` action="${FUNCTIONS_URL}/twilio-voice?action=bridge_result&amp;message_id=${mid}"`;
  return twiml(`<Say voice="Polly.Matthew">Connecting you now.</Say><Dial callerId="${xmlEscape(msg.from_address ?? "")}"${action}${record}>${xmlEscape(msg.to_address)}</Dial>`);
}

// The owner pressed 1 and the customer's phone was dialed. If the customer did
// not pick up, a booked call did not happen: call.bridge_missed, once per call.
async function bridgeResult(db: any, p: Record<string, unknown>, mid: string | null) {
  const st = String(p.DialCallStatus ?? "");
  if (!mid || !CALL_NOT_ANSWERED.includes(st)) return twiml("<Hangup/>");
  const { data: msg } = await db.from("fh_messages").select("id, org_id, client_id").eq("id", mid).maybeSingle();
  if (msg) {
    await db.from("fh_messages").update({ call_status: "customer_no_answer", updated_at: new Date().toISOString() }).eq("id", mid);
    await bridgeMissed(db, msg, st, "customer_no_answer");
  }
  return twiml(`<Say voice="Polly.Matthew">The customer did not answer. Goodbye.</Say><Hangup/>`);
}

async function drop(db: any, mid: string | null) {
  if (!mid) return twiml("<Hangup/>");
  const { data: o } = await db.from("fh_outbox").select("payload").eq("message_id", mid).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const audio = o?.payload?.audio_url;
  if (!audio) return twiml("<Hangup/>");
  return twiml(`<Pause length="1"/><Play>${xmlEscape(String(audio))}</Play><Hangup/>`);
}

// Outbound call lifecycle
async function status(db: any, p: Record<string, unknown>, mid: string | null) {
  if (!mid) return text("", 204);
  const st = String(p.CallStatus ?? ""); const dur = Number(p.CallDuration ?? 0);
  const { data: msg } = await db.from("fh_messages").select("id, org_id, client_id, channel, direction, call_status").eq("id", mid).maybeSingle();
  const patch: Record<string, unknown> = { provider_status: st, updated_at: new Date().toISOString() };
  if (dur) patch.call_duration_sec = dur;
  if (st === "completed") patch.status = "delivered";
  if (CALL_NOT_ANSWERED.includes(st)) { patch.status = "undelivered"; patch.call_status = st; }
  await db.from("fh_messages").update(patch).eq("id", mid);
  // An owner first call ended. Unless the owner pressed 1 (connecting), a
  // booked call did not happen: not answered, declined, voicemail picked up,
  // no key pressed (answered, reported as Twilio's completed), or bounced back
  // to the office line.
  if (msg && msg.channel === "call" && msg.direction === "outbound"
      && (CALL_NOT_ANSWERED.includes(st) || (st === "completed" && msg.call_status !== "connecting"))) {
    const said = msg.call_status && msg.call_status !== "answered" ? msg.call_status : st;
    await bridgeMissed(db, msg, CALL_NOT_ANSWERED.includes(st) ? st : said);
  }
  return text("", 204);
}
