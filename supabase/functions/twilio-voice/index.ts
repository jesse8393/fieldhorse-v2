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
//     still being rung for (an earlier call in the last 90 seconds, never
//     answered), skips the dial: greeting and voicemail, marked missed so the
//     text back still goes.
// Voicemail transcripts: a stranger's opens a voicemail lead; someone known
// (fh_known_party) alerts the owner with their name and the transcript.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin, readBody, twiml, twilioSignatureOk, xmlEscape, e164, rpc, log, text, FUNCTIONS_URL, tick } from "./lib.ts";

// A caller the owner is still being rung for, from a call this recent, is not rung for again.
const REPEAT_CALLER_SECONDS = 90;
// How far back a bounced call looks for the bridge or dial it came from.
const BOUNCE_LOOKBACK_SECONDS = 300;
// Twilio outbound call statuses that mean the owner's phone never connected.
const CALL_NOT_ANSWERED = ["busy", "no-answer", "failed", "canceled"];
// Message statuses of an outbound call that has ended (or never started).
const CALL_FINISHED = ["delivered", "undelivered", "failed", "canceled"];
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

  try {
    switch (action) {
      case "inbound": return await inbound(db, p);
      case "whisper": return twiml(`<Say voice="Polly.Matthew">${xmlEscape(url.searchParams.get("text") ?? "Incoming call")}</Say>`);
      case "dial_result": return await dialResult(db, p, messageId);
      case "recording_done": return await recordingDone(db, p, messageId);
      case "transcription": return await transcription(db, p, messageId);
      case "connect": return await connect(db, messageId);
      case "bridge": return await bridge(db, p, messageId);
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
  const { data: found, error: numbersError } = await db.from("fh_phone_numbers").select("id, e164, voice_forward_to").eq("org_id", number.org_id);
  // Without the list, the number called is still known to be ours.
  if (numbersError) log("twilio-voice", "org numbers lookup failed", numbersError.message);
  const orgNumbers: any[] = numbersError ? [number] : (found ?? []);
  if (from && orgNumbers.some((n: any) => e164(n.e164) === from)) {
    await markBounced(db, number.org_id, from, e164(p.ForwardedFrom));
    // Reject first: Twilio never answers it, so the leg that rang the owner
    // ends unanswered (busy) and its own dial result or status says so.
    return twiml(`<Reject reason="busy"/>`);
  }

  let clientId: string | null = null; let conversationId: string | null = null;
  if (from) {
    const resolved = await rpc<any>(db, "fh_resolve_client", { p_org_id: number.org_id, p_phone: from, p_email: null, p_name: null, p_address: null, p_source: number.source_tag ? `call:${number.source_tag}` : "inbound_call" });
    const r = Array.isArray(resolved) ? resolved[0] : resolved;
    clientId = r.client_id;
    conversationId = await rpc<string>(db, "fh_conversation_for_client", { p_org_id: number.org_id, p_client_id: clientId });
    await db.from("fh_messages").insert({
      org_id: number.org_id, conversation_id: conversationId, client_id: clientId, channel: "call", direction: "inbound", status: "received",
      call_status: "ringing", from_address: from, to_address: to, provider: "twilio", provider_message_id: sid, sent_by_kind: "contact",
      phone_number_id: number.id, dedupe_key: `twilio:${sid}`, body: `Incoming call${number.source_tag ? " via " + number.source_tag : ""}`,
    });
  }
  const { data: msg } = await db.from("fh_messages").select("id").eq("dedupe_key", `twilio:${sid}`).maybeSingle();
  const mid = msg?.id ?? "";
  const forward = e164(number.voice_forward_to);
  if (!forward) return voicemailPrompt(number, mid);

  const skip = await skipDial(db, number, orgNumbers, forward, from, e164(p.ForwardedFrom), sid);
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

  const whisper = number.voice_whisper ?? `Call from ${number.label ?? "your business line"}${number.source_tag ? ", " + number.source_tag : ""}.`;
  const record = number.voice_record ? ` record="record-from-answer-dual" recordingStatusCallback="${FUNCTIONS_URL}/twilio-voice?action=recording_done&amp;message_id=${mid}"` : "";
  return twiml(
    `<Dial timeout="${number.voice_timeout_sec ?? 20}" callerId="${xmlEscape(to)}" action="${FUNCTIONS_URL}/twilio-voice?action=dial_result&amp;message_id=${mid}"${record}>` +
    `<Number url="${FUNCTIONS_URL}/twilio-voice?action=whisper&amp;text=${encodeURIComponent(whisper)}">${xmlEscape(forward)}</Number></Dial>`,
  );
}

// Why the owner is not rung for this call, or null to ring them.
//   forwarded_from_owner  the owner's phone forwarded it here unanswered
//   repeat_caller         the owner is still being rung for an earlier call from
//                         this caller, made in the last 90 seconds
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
  const since = new Date(Date.now() - REPEAT_CALLER_SECONDS * 1000).toISOString();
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

// A call from one of our own numbers. It may be a booked call bridge to the
// owner from that number (sent, no key pressed, not finished, in the last few
// minutes): the newest is marked missed. A caller waiting on a dial to the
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
async function bridgeMissed(db: any, msg: { id: string; org_id: string; client_id: string | null }, callStatus: string) {
  const { data: box, error } = await db.from("fh_outbox").select("payload")
    .eq("org_id", msg.org_id).eq("message_id", msg.id).eq("kind", "call").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) { log("twilio-voice", "bridge outbox lookup failed", error.message); return; }
  const appointmentId = box?.payload?.appointment_id;
  if (!appointmentId) return;
  await rpc(db, "fh_emit_event", { p_org_id: msg.org_id, p_type: "call.bridge_missed", p_client_id: msg.client_id, p_contact_id: null,
    p_payload: { appointment_id: appointmentId, client_id: msg.client_id, message_id: msg.id, call_status: callStatus },
    p_source: "voice", p_dedupe_key: `twilio:bridge_missed:${msg.id}` })
    .catch((e) => log("twilio-voice", "bridge missed event failed", (e as Error).message));
  await tick(db);
}

// The number's own greeting, or the generic one every number had before.
function voicemailPrompt(number: any, mid: string) {
  const greeting = String(number.voicemail_greeting ?? "").trim() || GENERIC_GREETING;
  return twiml(
    `<Say voice="Polly.Matthew">${xmlEscape(greeting)}</Say>` +
    `<Record maxLength="120" playBeep="true" action="${FUNCTIONS_URL}/twilio-voice?action=recording_done&amp;message_id=${mid}" transcribe="true" transcribeCallback="${FUNCTIONS_URL}/twilio-voice?action=transcription&amp;message_id=${mid}" />`,
  );
}

// What a caller hears after leaving a voicemail: the number's own closing line
// (voice_closing), or the generic one.
async function closingLine(db: any, numberId: string | null): Promise<string> {
  if (!numberId) return GENERIC_CLOSING;
  const { data, error } = await db.from("fh_phone_numbers").select("voice_closing").eq("id", numberId).maybeSingle();
  if (error) log("twilio-voice", "closing line lookup failed", error.message);
  return String(data?.voice_closing ?? "").trim() || GENERIC_CLOSING;
}

// The forward leg ended: answered, or missed
async function dialResult(db: any, p: Record<string, unknown>, mid: string | null) {
  const st = String(p.DialCallStatus ?? "");
  const dur = Number(p.DialCallDuration ?? 0);
  if (!mid) return twiml("");
  const { data: msg } = await db.from("fh_messages").select("id, org_id, client_id, contact_id, phone_number_id, to_address").eq("id", mid).maybeSingle();
  if (!msg) return twiml("");
  const { data: number } = await db.from("fh_phone_numbers").select("*").eq("id", msg.phone_number_id).maybeSingle();
  // Answered and connected to the caller. DialBridged false means the owner's
  // phone picked up but never joined the caller (hung up during the whisper).
  if (st === "completed" && dur > 0 && String(p.DialBridged ?? "") !== "false") {
    await db.from("fh_messages").update({ call_status: "completed", call_duration_sec: dur, status: "received", updated_at: new Date().toISOString() }).eq("id", mid);
    await rpc(db, "fh_emit_event", { p_org_id: msg.org_id, p_type: "call.inbound", p_client_id: msg.client_id, p_contact_id: msg.contact_id,
      p_payload: { message_id: mid, channel: "call", call_status: "completed", duration_sec: dur, phone_number_id: msg.phone_number_id }, p_source: "voice", p_dedupe_key: `twilio:call:${mid}:final` }).catch(() => {});
    return twiml("<Hangup/>");
  }
  // Not answered: Twilio's own status, or missed when it says completed with
  // nobody on the line.
  const missed = CALL_NOT_ANSWERED.includes(st) ? st : st === "completed" ? "missed" : (st || "no-answer");
  await db.from("fh_messages").update({ call_status: missed, call_duration_sec: dur, updated_at: new Date().toISOString() }).eq("id", mid);
  await rpc(db, "fh_emit_event", { p_org_id: msg.org_id, p_type: "call.inbound", p_client_id: msg.client_id, p_contact_id: msg.contact_id,
    p_payload: { message_id: mid, channel: "call", call_status: missed, phone_number_id: msg.phone_number_id }, p_source: "voice", p_dedupe_key: `twilio:call:${mid}:final` }).catch(() => {});
  await tick(db);
  return voicemailPrompt(number ?? {}, mid);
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
    await rpc(db, "fh_lead_capture", {
      p_org_id: msg.org_id, p_via: "voicemail", p_name: null, p_phone: from, p_email: null, p_address: null,
      p_message: said, p_attribution: {}, p_dedupe_key: `twilio:voicemail:${msg.id}`, p_sms_consent: false,
      p_data: { message_id: msg.id },
    }).catch((e) => log("twilio-voice", "voicemail lead failed", { message_id: msg.id, error: (e as Error).message }));
    return;
  }
  const name = await callerName(db, msg, party ?? null, from);
  const link = msg.conversation_id ? `/inbox/${msg.conversation_id}` : `/inbox?client=${msg.client_id}`;
  await rpc(db, "fh_notify_org", { p_org_id: msg.org_id, p_kind: "voicemail", p_title: `Voicemail from ${name}`, p_body: said, p_link: link, p_to: "owners" })
    .catch((e) => log("twilio-voice", "voicemail alert failed", { message_id: msg.id, error: (e as Error).message }));
}

// A sub by their sub record, anyone else by the client name, else the number.
async function callerName(db: any, msg: any, party: string | null, from: string): Promise<string> {
  if (party === "sub") {
    for (const table of ["fh_subs", "fh_sub_profiles"]) {
      const { data } = await db.from(table).select("name, phone").eq("org_id", msg.org_id);
      const hit = (data ?? []).find((r: any) => e164(r.phone) === from && String(r.name ?? "").trim());
      if (hit) return String(hit.name).trim();
    }
  }
  if (msg.client_id) {
    const { data: client } = await db.from("fh_clients").select("name").eq("id", msg.client_id).eq("org_id", msg.org_id).maybeSingle();
    const name = String(client?.name ?? "").trim();
    // A client made from a bare call is named by its phone number.
    if (name && !e164(name)) return name;
  }
  return spokenNumber(from);
}

// (615) 555 0101, with no dash.
function spokenNumber(phone: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]} ${m[3]}` : phone;
}

// Owner first call: whisper who it is, press 1 to connect to the lead
async function connect(db: any, mid: string | null) {
  if (!mid) return twiml("<Hangup/>");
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
  return twiml(`<Say voice="Polly.Matthew">Connecting you now.</Say><Dial callerId="${xmlEscape(msg.from_address ?? "")}"${record}>${xmlEscape(msg.to_address)}</Dial>`);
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
  // no key pressed, or bounced back to the office line.
  if (msg && msg.channel === "call" && msg.direction === "outbound"
      && (CALL_NOT_ANSWERED.includes(st) || (st === "completed" && msg.call_status !== "connecting"))) {
    await bridgeMissed(db, msg, CALL_NOT_ANSWERED.includes(st) ? st : (msg.call_status ?? st));
  }
  return text("", 204);
}
