// twilio-sms: inbound SMS / MMS and delivery status callbacks from Twilio.
// Configure on each Twilio number:
//   Messaging  "A message comes in"  POST  {FUNCTIONS_URL}/twilio-sms
// Status callbacks are set per message by the worker ({FUNCTIONS_URL}/twilio-sms?event=status).
//
// Who sent it is checked first, before anyone is looked up as a client: the
// owner alert phone and the numbers the office line rings are compared
// directly, then fh_known_party. The owner rules below are for a company that
// set an owner alert phone (Parker does, plan Task 10). Without one, an owner,
// admin or manager text is stored as a normal inbound text, as before this
// branch: no lead, no owner alert, no owner command.
//   owner     never becomes a client, a message or a lead. A reply of 1 from
//             the owner alert phone takes over the client on the newest new
//             lead alert of the last day that went out, whose lead is still
//             open and whom the agents work (agent_lead). A text that is only STOP (or another opt out keyword,
//             never a sentence) records the phone in fh_opt_out_phones (owner
//             alerts then queue nothing instead of failing) and tells the owner
//             in the app to text START, which lifts it. Any other text is
//             dropped with no reply.
//   null      a stranger: the text is stored as before, then it opens an office
//             line lead (fh_lead_capture) unless it is a keyword or the client
//             already has an open lead. While speed_to_lead is not on (its new
//             lead alert tells the owner), the owner gets "New lead: ..." here.
//   sub, partner, client
//             stored as before, never a lead. The owner gets "Text from
//             {name}: {text}" (fh_owner_alert, kind text) unless it is a client
//             whose open lead the agents are working.
// If the lookup fails the text is stored as before, with no lead and no owner
// command, and the owner gets it the same way.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin, readBody, twiml, twilioSignatureOk, xmlEscape, e164, spokenPhone, knownPartyName, rpc, log, text, tick } from "./lib.ts";

// Carrier opt out keywords. A text that is only one of these, in any case and
// with any spacing or punctuation around it, opts out.
const STOP_WORDS = new Set(["stop", "stopall", "stop all", "unsubscribe", "cancel", "end", "quit", "revoke", "optout", "opt out"]);
// Plain requests to stop anywhere in a longer text, such as "Stop texting me"
// or "please stop". "Stop by Tuesday" is not one.
const STOP_PHRASE = /\b(unsubscribe|revoke|opt ?out|opt me out|stop (texting|messaging|sending|contacting)|please stop(?! by\b))\b/;
// Only an explicit opt in keyword is consent to marketing texts. "Yes" is an
// answer to a question, so it is kept as an ordinary text.
const START_WORDS = new Set(["start", "unstop", "subscribe"]);
// The new lead alert text says "Reply 1 to take this one."
const TAKE_OVER_WORD = "1";
// How many of the newest owner alerts a reply of 1 looks through for one that went out.
const ALERTS_TO_CHECK = 25;
// A reply of 1 acts on a new lead alert at most this old.
const TAKE_OVER_WINDOW_HOURS = 24;
// How much of a known party's text goes into the owner alert.
const ALERT_TEXT_CHARS = 160;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return text("ok");
  const { data: p } = await readBody(req);
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  if (!(await twilioSignatureOk(req, p, authToken))) {
    log("twilio-sms", "bad signature", { url: req.url });
    return text("forbidden", 403);
  }
  const db = admin();
  const url = new URL(req.url);

  // ---------------------------------------------------------- delivery status
  if (url.searchParams.get("event") === "status" || (p.MessageStatus && !p.Body && !p.NumMedia)) {
    const sid = String(p.MessageSid ?? p.SmsSid ?? "");
    const status = String(p.MessageStatus ?? p.SmsStatus ?? "");
    const err = p.ErrorCode ? `Twilio error ${p.ErrorCode}` : null;
    if (sid && status) {
      await rpc(db, "fh_message_provider_status", { p_provider: "twilio", p_provider_message_id: sid, p_status: status, p_error: err, p_extra: { error_code: p.ErrorCode ?? null } }).catch((e) => log("twilio-sms", "status rpc failed", e.message));
    }
    return text("", 204);
  }

  // ---------------------------------------------------------- inbound message
  const sid = String(p.MessageSid ?? p.SmsSid ?? "");
  const from = e164(p.From);
  const to = e164(p.To);
  const body = String(p.Body ?? "").trim();
  if (!sid || !from || !to) return twiml("");

  const { data: number } = await db.from("fh_phone_numbers").select("id, org_id, status").eq("e164", to).maybeSingle();
  if (!number) { log("twilio-sms", "unknown number", { to }); return twiml(""); }

  // keyword handling (Twilio Advanced Opt Out also enforces these at the carrier edge)
  const word = body.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

  // Who sent it, before anyone is looked up as a client. undefined: the lookup failed.
  const sender = await whoSent(db, number.org_id, from);
  const party = sender.party;
  if (party === "owner" && sender.ownerRules) return ownerText(db, number.org_id, from, word, sender.alertPhone);

  const resolved = await rpc<{ client_id: string; is_new: boolean }[] | { client_id: string; is_new: boolean }>(db, "fh_resolve_client_locked", {
    p_org_id: number.org_id, p_phone: from, p_email: null, p_name: null, p_address: null, p_source: "inbound_sms",
  });
  const r = Array.isArray(resolved) ? resolved[0] : resolved;
  const clientId = r.client_id;
  const conversationId = await rpc<string>(db, "fh_conversation_for_client", { p_org_id: number.org_id, p_client_id: clientId });

  let reply: string | null = null;
  const keyword = STOP_WORDS.has(word) || STOP_PHRASE.test(word) || START_WORDS.has(word) || word === "help";
  if (STOP_WORDS.has(word) || STOP_PHRASE.test(word)) {
    await rpc(db, "fh_consent_set", { p_org_id: number.org_id, p_client_id: clientId, p_channel: "sms", p_status: "opted_out", p_source: "keyword:STOP" });
  } else if (START_WORDS.has(word)) {
    await rpc(db, "fh_consent_set", { p_org_id: number.org_id, p_client_id: clientId, p_channel: "sms", p_status: "opted_in", p_source: "keyword:START" });
  } else if (word === "help") {
    const { data: org } = await db.rpc("fh_org_ctx", { p_org_id: number.org_id });
    // The office line they texted, as people say it, with no dash.
    reply = `${org?.name ?? "We"}: reply STOP to opt out, START to opt back in. Call ${spokenPhone(to)} for help.`;
  }

  const media: { url: string; type: string }[] = [];
  const n = Number(p.NumMedia ?? 0);
  for (let i = 0; i < n; i++) {
    const u = p[`MediaUrl${i}`]; if (u) media.push({ url: String(u), type: String(p[`MediaContentType${i}`] ?? "") });
  }

  const { error } = await db.from("fh_messages").insert({
    org_id: number.org_id, conversation_id: conversationId, client_id: clientId,
    channel: media.length ? "mms" : "sms", direction: "inbound", status: "received",
    body, from_address: from, to_address: to, media, provider: "twilio", provider_message_id: sid,
    sent_by_kind: "contact", phone_number_id: number.id, dedupe_key: `twilio:${sid}`,
  });
  if (error && !String(error.message).includes("duplicate")) log("twilio-sms", "insert failed", error.message);

  // After the text itself is stored: a stranger's text opens an office line
  // lead; anyone else's may need the owner.
  // An owner, admin or manager reaching here is at a company with no owner
  // alert phone: their text is only stored, as before.
  if (party === null && !keyword) await officeLineLead(db, number.org_id, clientId, conversationId, from, sid, body);
  else if (!keyword && party !== "owner") await knownPartyText(db, number.org_id, clientId, conversationId, party, from, body);

  // react now instead of waiting for the next cron minute
  await tick(db);

  return twiml(reply ? `<Message>${xmlEscape(reply)}</Message>` : "");
});

// Who texted. The owner's phones are compared directly first (the owner alert
// phone, and the numbers the office line rings), so a failed fh_known_party
// still knows 629; then fh_known_party. alertPhone: it is the owner alert
// phone. ownerRules: the company has an owner alert phone, so the owner rules
// apply; a failed settings lookup counts as yes, so 629 is still known.
async function whoSent(db: any, orgId: string, from: string): Promise<{ party: string | null | undefined; alertPhone: boolean; ownerRules: boolean }> {
  const [settings, numbers] = await Promise.all([
    db.from("fh_org_settings").select("owner_alert_phone").eq("org_id", orgId).maybeSingle(),
    db.from("fh_phone_numbers").select("voice_forward_to").eq("org_id", orgId),
  ]);
  if (settings.error) log("twilio-sms", "owner alert phone lookup failed", settings.error.message);
  if (numbers.error) log("twilio-sms", "office line numbers lookup failed", numbers.error.message);
  const alert = e164(settings.data?.owner_alert_phone);
  const ownerRules = Boolean(settings.error) || Boolean(alert);
  const alertPhone = alert === from;
  if (ownerRules && (alertPhone || (numbers.data ?? []).some((n: any) => e164(n.voice_forward_to) === from))) return { party: "owner", alertPhone, ownerRules };
  try {
    return { party: await rpc<string | null>(db, "fh_known_party", { p_org_id: orgId, p_phone: from }), alertPhone: false, ownerRules };
  } catch (e) {
    log("twilio-sms", "known party lookup failed", (e as Error).message);
    return { party: undefined, alertPhone: false, ownerRules };
  }
}

// The owner texted the office line. Nothing is stored and no client is looked
// up. A reply of 1, from the owner alert phone only, takes over the client on
// the newest new lead alert of this company from the last day that went out
// (its outbox row is done), whose lead is still open and whom the agents work
// (tagged agent_lead by speed_to_lead, Task 10; a current client's request or
// a lead the owner already has is skipped); anything else is dropped.
async function ownerText(db: any, orgId: string, from: string, word: string, alertPhone: boolean): Promise<Response> {
  // Only a text that is nothing but an opt out keyword opts 629 out. A
  // sentence such as "stop sending me test alerts" is the owner talking.
  if (STOP_WORDS.has(word)) return ownerOptOut(db, orgId, from);
  if (START_WORDS.has(word)) return ownerOptIn(db, orgId, from);
  if (word !== TAKE_OVER_WORD || !alertPhone) return twiml("");
  const since = new Date(Date.now() - TAKE_OVER_WINDOW_HOURS * 3600_000).toISOString();
  const { data: alerts, error } = await db.from("fh_owner_alerts").select("client_id, outbox_id, created_at")
    .eq("org_id", orgId).eq("kind", "new_lead").not("client_id", "is", null).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(ALERTS_TO_CHECK);
  if (error) { log("twilio-sms", "owner alert lookup failed", error.message); return twiml(`<Message>${xmlEscape(OWNER_FAILED)}</Message>`); }
  const boxIds = (alerts ?? []).map((a: any) => a.outbox_id).filter(Boolean);
  const clientIds = [...new Set((alerts ?? []).map((a: any) => a.client_id))];
  let sent = new Set<string>(); let open = new Set<string>(); let worked = new Set<string>();
  if (boxIds.length) {
    const [boxes, leads, tagged] = await Promise.all([
      db.from("fh_outbox").select("id").eq("org_id", orgId).in("id", boxIds).eq("status", "done"),
      db.from("fh_leads").select("client_id").eq("org_id", orgId).eq("status", "open").in("client_id", clientIds),
      db.from("fh_client_tags").select("client_id").eq("org_id", orgId).eq("tag", "agent_lead").in("client_id", clientIds),
    ]);
    if (boxes.error || leads.error || tagged.error) {
      log("twilio-sms", "owner alert lookup failed", boxes.error?.message ?? leads.error?.message ?? tagged.error?.message);
      return twiml(`<Message>${xmlEscape(OWNER_FAILED)}</Message>`);
    }
    sent = new Set((boxes.data ?? []).map((b: any) => b.id));
    open = new Set((leads.data ?? []).map((l: any) => l.client_id));
    worked = new Set((tagged.data ?? []).map((t: any) => t.client_id));
  }
  const target = (alerts ?? []).find((a: any) => a.outbox_id && sent.has(a.outbox_id) && open.has(a.client_id) && worked.has(a.client_id));
  if (!target) return twiml(`<Message>${xmlEscape("Nothing to stop. No lead alert has gone out yet.")}</Message>`);
  try {
    await rpc(db, "fh_owner_takeover_internal", { p_org_id: orgId, p_client_id: target.client_id, p_source: "owner_reply" });
  } catch (e) {
    log("twilio-sms", "owner takeover failed", { client_id: target.client_id, error: (e as Error).message });
    return twiml(`<Message>${xmlEscape(OWNER_FAILED)}</Message>`);
  }
  const { data: client } = await db.from("fh_clients").select("name").eq("id", target.client_id).eq("org_id", orgId).maybeSingle();
  const name = String(client?.name ?? "").trim();
  // A client made from a bare text is named by its phone number; say no name then.
  const stopped = name && !e164(name) ? `The agents stopped for ${name}.` : "The agents stopped.";
  return twiml(`<Message>${xmlEscape(`Got it. ${stopped} That lead is yours.`)}</Message>`);
}

const OWNER_FAILED = "That did not go through. Open the lead in Fieldhorse to take it over.";

// The owner texted STOP: the carrier now blocks office line texts to that
// phone. Recording the opt out makes fh_owner_alert queue nothing for it
// instead of texts that fail, and the owner is told in the app how to undo it.
// No email path for owner notices exists in this repo, so the app notice is it.
async function ownerOptOut(db: any, orgId: string, from: string): Promise<Response> {
  const { error } = await db.from("fh_opt_out_phones")
    .upsert({ org_id: orgId, phone_e164: from, restarted_at: null }, { onConflict: "org_id,phone_e164" });
  if (error) log("twilio-sms", "owner opt out not saved", error.message);
  await rpc(db, "fh_notify_org", {
    p_org_id: orgId, p_kind: "escalation", p_title: "Owner alerts are off",
    p_body: `${spokenPhone(from)} is opted out of office line texts, so alerts cannot reach it. Text START to the office line from that phone to turn them back on.`,
    p_link: null, p_to: "owners",
  }).catch((e) => log("twilio-sms", "owner opt out notice failed", (e as Error).message));
  return twiml("");
}

// The owner texted START: alerts can go to that phone again.
async function ownerOptIn(db: any, orgId: string, from: string): Promise<Response> {
  const { error } = await db.from("fh_opt_out_phones").update({ restarted_at: new Date().toISOString() })
    .eq("org_id", orgId).eq("phone_e164", from).is("restarted_at", null);
  if (error) log("twilio-sms", "owner opt in not saved", error.message);
  return twiml("");
}

// A text from someone already known goes to the owner, by name, unless the
// agents are working their open lead: a sub or a job partner; a client with no
// open lead (spec section 5: known people skip the lead flow, and the owner
// gets the alert with their name); a client whose lead the owner took over
// (tag owner_handling), or that lead_qualifier_ai leaves alone (Task 10: no
// agent_lead tag, as on every lead from before go live, or tagged
// active_client or needs_owner, or the workflow or its agent is not on); or
// anyone, when the known party lookup
// failed, so nothing slips. When it cannot tell whether the agents have it,
// the owner gets it. A failure here never loses the text, which is already
// stored.
async function knownPartyText(db: any, orgId: string, clientId: string, conversationId: string, party: string | null | undefined, from: string, body: string) {
  try {
    if (party === "client" && await agentsHaveIt(db, orgId, clientId)) return;
    const name = await knownPartyName(db, orgId, party, from, clientId);
    const said = Array.from(body).slice(0, ALERT_TEXT_CHARS).join("") || "Sent a picture or an empty text.";
    await rpc(db, "fh_owner_alert", {
      p_org_id: orgId, p_client_id: clientId, p_kind: "text", p_text: `Text from ${name}: ${said}`, p_link: `/inbox/${conversationId}`,
    });
  } catch (e) {
    log("twilio-sms", "known party alert failed", { client_id: clientId, error: (e as Error).message });
  }
}

// True while the company's speed_to_lead workflow is on (it sends the new lead
// alert). Unsure is no, so the owner is told; fh_owner_alert keeps a second
// alert about the same lead within five minutes from going out.
async function speedToLeadOn(db: any, orgId: string): Promise<boolean> {
  const { data, error } = await db.from("fh_workflows").select("id").eq("org_id", orgId).eq("key", "speed_to_lead").eq("status", "active").limit(1);
  if (error) { log("twilio-sms", "speed_to_lead lookup failed", error.message); return false; }
  return Boolean(data?.length);
}

// Tags that keep lead_qualifier_ai off a client (its trigger filter in
// supabase/manual/20261201_parker_phase1_data.sql).
const AGENTS_LEAVE_ALONE = ["owner_handling", "active_client", "needs_owner"];

// The client has an open lead that lead_qualifier_ai answers: the workflow is
// on and its lead_qualifier agent active in this company, and the client is
// tagged agent_lead and none of AGENTS_LEAVE_ALONE. Unsure is no.
async function agentsHaveIt(db: any, orgId: string, clientId: string): Promise<boolean> {
  const [leads, tags, workflow, agent] = await Promise.all([
    db.from("fh_leads").select("id").eq("org_id", orgId).eq("client_id", clientId).eq("status", "open").limit(1),
    db.from("fh_client_tags").select("tag").eq("org_id", orgId).eq("client_id", clientId).in("tag", ["agent_lead", ...AGENTS_LEAVE_ALONE]),
    db.from("fh_workflows").select("id").eq("org_id", orgId).eq("key", "lead_qualifier_ai").eq("status", "active").limit(1),
    db.from("fh_agents").select("id").eq("org_id", orgId).eq("key", "lead_qualifier").eq("status", "active").limit(1),
  ]);
  const failed = leads.error ?? tags.error ?? workflow.error ?? agent.error;
  if (failed) {
    log("twilio-sms", "open lead lookup failed", failed.message);
    return false;
  }
  const has = new Set((tags.data ?? []).map((t: any) => t.tag));
  return Boolean(leads.data?.length) && Boolean(workflow.data?.length) && Boolean(agent.data?.length)
    && has.has("agent_lead") && !AGENTS_LEAVE_ALONE.some((t) => has.has(t));
}

// Open an office line lead for a stranger's text. fh_lead_capture resolves the
// client again under the capture lock and reuses an open lead; the dedupe key
// keeps a repeated delivery of the same text from capturing twice. A failure
// here never loses the text, which is already stored. While speed_to_lead is
// not on for the company (its new lead alert would tell the owner), the
// owner is texted about the new lead here.
async function officeLineLead(db: any, orgId: string, clientId: string, conversationId: string, from: string, sid: string, body: string) {
  try {
    const { data: open, error } = await db.from("fh_leads").select("id").eq("org_id", orgId).eq("client_id", clientId).eq("status", "open").limit(1);
    if (error) throw new Error(`open lead lookup failed: ${error.message}`);
    if (open?.length) return;
    const captured = await rpc<{ client_id?: string; duplicate?: boolean } | null>(db, "fh_lead_capture", {
      p_org_id: orgId, p_via: "office_line", p_name: null, p_phone: from, p_email: null, p_address: null,
      p_message: body || null, p_attribution: {}, p_dedupe_key: `twilio:${sid}:lead`, p_sms_consent: false,
      p_data: { message_sid: sid },
    });
    // The text was filed under the client fh_resolve_client_locked found while
    // holding the capture lock, and fh_lead_capture resolves again under that
    // same lock, so the two should agree. If they ever do not (a merge or an
    // edit to the client in between), say so.
    if (captured?.client_id && captured.client_id !== clientId) {
      log("twilio-sms", "lead captured on another client", { message_client_id: clientId, lead_client_id: captured.client_id, sid });
    }
    if (captured && !captured.duplicate && !await speedToLeadOn(db, orgId)) {
      const leadClient = captured.client_id ?? clientId;
      const name = await knownPartyName(db, orgId, null, from, leadClient);
      const said = Array.from(body).slice(0, ALERT_TEXT_CHARS).join("") || "Sent a picture or an empty text.";
      await rpc(db, "fh_owner_alert", {
        p_org_id: orgId, p_client_id: leadClient, p_kind: "new_lead", p_text: `New lead: ${name}. Texted the office line: ${said}`, p_link: `/inbox/${conversationId}`,
      });
    }
  } catch (e) {
    log("twilio-sms", "office line lead failed", { sid, error: (e as Error).message });
  }
}
