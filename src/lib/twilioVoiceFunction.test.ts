import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { edgeRuntime } from './edgeRuntimeTestUtils'
import { fakeClient, newState, type FakeState, type Row } from './teamAccountFakeSupabase'

// twilio-voice on the office line (Parker leads phase 1, Task 4).
// Loop guards: the office line rings the owner's 629, and 629 forwards
// unanswered calls to the office line. A call from one of the company's own
// numbers is a bounced bridge or dial and is rejected as busy before Twilio
// answers it; a call forwarded from the owner, or from a caller the owner is
// still being rung for, goes straight to the greeting. A voicemail from a stranger opens a lead; from
// someone known it alerts the owner with their name. A booked call that does
// not connect emits call.bridge_missed.

const TOKEN = 'test-only-twilio-token'
const HOOK = 'https://example.test/functions/v1/twilio-voice'
const ORG = 'org-parker'
const OFFICE = '+16155550199'
const SECOND = '+16155550198'
const OWNER = '+16294019356'
const CALLER = '+16155550101'
const CLIENT_PHONE = '+16155550177'
// Parker's own greeting and closing, set on its number in Task 11.
const GREETING = 'Thanks for calling Parker Construction Co. Please leave a short message and we will text you right back.'
const CLOSING = 'Thanks. We got your message and will text you right back.'
// What every other number says when it has no greeting or closing of its own, as before this branch.
const GENERIC_GREETING = 'Thanks for calling. We are with another customer right now. Leave your name, number, and what you need, and we will call you right back.'
const GENERIC_CLOSING = 'Thank you. We will call you back shortly.'

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const REC = 'https://api.twilio.test/2010/Accounts/AC1/Recordings/RE7'
// fh_known_party as production answers it when only 629 is an owner phone.
const ownerOnly = (args: { p_phone: string }) => (args.p_phone === OWNER ? 'owner' : null)

function twilioRequest(action: string, params: Record<string, string>, messageId?: string, query = '') {
  const url = `${HOOK}?action=${action}${messageId ? `&message_id=${messageId}` : ''}${query}`
  const signed = url + Object.keys(params).sort().map((k) => k + params[k]).join('')
  return new Request(url, { method: 'POST', body: new URLSearchParams(params).toString(), headers: {
    'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': createHmac('sha1', TOKEN).update(signed).digest('base64')
  } })
}

function voice(options: { party?: string | null | ((args: any) => any); number?: Row; tables?: Record<string, Row[]>; rpc?: FakeState['rpc'] } = {}) {
  const state = newState({
    fh_phone_numbers: [
      { id: 'num-1', org_id: ORG, e164: OFFICE, status: 'active', label: 'Parker Construction Co.', voice_forward_to: OWNER,
        voice_timeout_sec: 20, voice_record: false, voicemail_greeting: GREETING, voice_closing: CLOSING, source_tag: null, voice_whisper: null, ...options.number },
      { id: 'num-2', org_id: ORG, e164: SECOND, status: 'active', voice_forward_to: null, voice_record: false },
      { id: 'num-other', org_id: 'org-other', e164: '+16155550150', status: 'active', voice_forward_to: null, voice_record: false },
    ],
    organizations: [{ id: ORG, name: 'Parker Construction Co.' }],
    fh_clients: [{ id: 'client-1', org_id: ORG, name: '+16155550101' }],
    fh_messages: [], fh_outbox: [], fh_subs: [], fh_sub_profiles: [],
    ...options.tables,
  })
  // fh_messages.dedupe_key is unique in production: a repeated webhook cannot store the call twice.
  state.unique = { fh_messages: ['dedupe_key'] }
  const party = options.party === undefined ? null : options.party
  state.rpc = {
    fh_known_party: typeof party === 'function' ? party : () => party,
    fh_resolve_client_locked: () => [{ client_id: 'client-1', is_new: true }],
    fh_conversation_for_client: () => 'conv-1',
    fh_emit_event: () => 'event-1',
    fh_owner_alert: () => 'box-alert-1',
    fh_automation_tick: () => null,
    fh_lead_capture: () => ({ ok: true, client_id: 'client-1', lead_id: 'lead-1' }),
    fh_notify_org: () => 1,
    ...options.rpc,
  }
  const app = edgeRuntime({ TWILIO_AUTH_TOKEN: TOKEN })
  app.createClient.mockImplementation(() => fakeClient(state) as any)
  const handler = app.endpoint('twilio-voice')
  return { state, post: (action: string, params: Record<string, string>, messageId?: string, query = '') => handler(twilioRequest(action, params, messageId, query)) }
}

const rpcCalls = (state: FakeState, fn: string) => state.log.filter((l) => l.op === 'rpc' && l.fn === fn).map((l) => l.payload)
const events = (state: FakeState, type: string) => rpcCalls(state, 'fh_emit_event').filter((e) => e.p_type === type)
const message = (state: FakeState, id: string) => state.tables.fh_messages.find((m) => m.id === id)
const said = (twiml: string) => [...twiml.matchAll(/<Say[^>]*>([^<]*)<\/Say>/g)].map((m) => m[1])
const HANGUP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>'
// Reject as the first verb: Twilio never answers the call, so nothing is billed
// and the forwarding carrier hears busy (twilio.com/docs/voice/twiml/reject).
const REJECT = '<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="busy"/></Response>'

const bridgeCall = (extra: Row = {}) => ({
  id: 'bridge-1', org_id: ORG, client_id: 'client-9', conversation_id: 'conv-9', channel: 'call', direction: 'outbound', status: 'sent',
  from_address: OFFICE, to_address: CLIENT_PHONE, call_status: null, phone_number_id: 'num-1', created_at: ago(40), ...extra,
})
const bridgeBox = (payload: Row = { appointment_id: 'appt-1' }) => ({
  id: 'box-1', org_id: ORG, kind: 'call', message_id: 'bridge-1', status: 'done', payload: { owner_to: OWNER, to: CLIENT_PHONE, from: OFFICE, ...payload }, created_at: ago(45),
})
const ringing = (extra: Row = {}) => ({
  id: 'in-1', org_id: ORG, client_id: 'client-1', contact_id: null, conversation_id: 'conv-1', channel: 'call', direction: 'inbound', status: 'received',
  from_address: CALLER, to_address: OFFICE, call_status: 'ringing', phone_number_id: 'num-1', dedupe_key: 'twilio:CA-original', created_at: ago(15), ...extra,
})

describe('office line loop guards', () => {
  it.each([OFFICE, SECOND])('bounced bridge is rejected as busy, never answered (from %s)', async (from) => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall({ from_address: from })], fh_outbox: [bridgeBox()] } })
    const response = await post('inbound', { CallSid: 'CA-bounce', From: from, To: OFFICE, ForwardedFrom: OWNER })
    expect(await response.text()).toBe(REJECT)
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
    expect(state.log.filter((l) => l.op === 'insert' && l.table === 'fh_messages')).toEqual([])
    expect(message(state, 'bridge-1')?.call_status).toBe('missed')
    expect(events(state, 'call.bridge_missed')).toEqual([{
      p_org_id: ORG, p_type: 'call.bridge_missed', p_client_id: 'client-9', p_contact_id: null,
      p_payload: { appointment_id: 'appt-1', client_id: 'client-9', message_id: 'bridge-1', call_status: 'missed' },
      p_source: 'voice', p_dedupe_key: 'twilio:bridge_missed:bridge-1',
    }])
  })

  it('leaves calls that are not in progress, or not ringing the owner, alone', async () => {
    const { state, post } = voice({ tables: {
      fh_messages: [
        bridgeCall({ id: 'bridge-live', call_status: 'connecting' }),
        bridgeCall({ id: 'bridge-old', created_at: ago(900) }),
        bridgeCall({ id: 'bridge-done', status: 'delivered', created_at: ago(20) }),
        bridgeCall({ id: 'bridge-unanswered', status: 'undelivered', call_status: 'no-answer', created_at: ago(10) }),
        // A caller who hung up during the greeting on a number that never rings the owner.
        ringing({ id: 'in-stale', to_address: OFFICE, phone_number_id: 'num-2', created_at: ago(5) }),
      ],
      fh_outbox: [bridgeBox()],
    } })
    expect(await (await post('inbound', { CallSid: 'CA-bounce', From: OFFICE, To: OFFICE })).text()).toBe(REJECT)
    expect(state.tables.fh_messages.map((m) => [m.id, m.call_status])).toEqual([
      ['bridge-live', 'connecting'], ['bridge-old', null], ['bridge-done', null], ['bridge-unanswered', 'no-answer'], ['in-stale', 'ringing'],
    ])
    expect(events(state, 'call.bridge_missed')).toEqual([])
  })

  it('a bounce never marks a waiting dial: two dials ringing at once each keep their own status', async () => {
    const { state, post } = voice({ tables: { fh_messages: [
      ringing({ id: 'in-1', dedupe_key: 'twilio:CA-one', created_at: ago(12) }),
      ringing({ id: 'in-2', from_address: '+16155550122', dedupe_key: 'twilio:CA-two', created_at: ago(8) }),
    ] } })
    expect(await (await post('inbound', { CallSid: 'CA-loop', From: OFFICE, To: OFFICE, ForwardedFrom: OWNER })).text()).toBe(REJECT)
    expect(state.tables.fh_messages.map((m) => [m.id, m.call_status])).toEqual([['in-1', 'ringing'], ['in-2', 'ringing']])
    expect(rpcCalls(state, 'fh_emit_event')).toEqual([])
    // The owner picked up the older call; the newer one was the leg that bounced.
    expect(await (await post('dial_result', { DialCallStatus: 'completed', DialCallDuration: '42', DialBridged: 'true' }, 'in-1')).text()).toBe(HANGUP)
    const twiml = await (await post('dial_result', { DialCallStatus: 'busy', DialCallDuration: '0' }, 'in-2')).text()
    expect(twiml).toContain('<Record ')
    expect(state.tables.fh_messages.map((m) => [m.id, m.call_status])).toEqual([['in-1', 'completed'], ['in-2', 'busy']])
    expect(events(state, 'call.inbound').map((e) => [e.p_payload.message_id, e.p_payload.call_status])).toEqual([['in-1', 'completed'], ['in-2', 'busy']])
  })

  it.each([
    ['no-answer', '0', undefined, 'no-answer'],
    ['busy', '0', undefined, 'busy'],
    ['failed', '0', undefined, 'failed'],
    ['canceled', '0', undefined, 'canceled'],
    // Twilio reports completed with no time on the line: nobody talked.
    ['completed', '0', undefined, 'missed'],
    ['completed', '', undefined, 'missed'],
    // Answered but never connected to the caller (hung up during the whisper).
    ['completed', '3', 'false', 'missed'],
  ])('a dial that ends %s after %js (bridged %s) is %s and the caller goes to voicemail', async (status, seconds, bridged, want) => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    const params: Record<string, string> = { DialCallStatus: status, DialCallDuration: seconds }
    if (bridged) params.DialBridged = bridged
    const twiml = await (await post('dial_result', params, 'in-1')).text()
    expect(twiml).toContain('<Record ')
    expect(twiml).not.toContain('<Hangup/>')
    expect(message(state, 'in-1')?.call_status).toBe(want)
    expect(events(state, 'call.inbound').map((e) => e.p_payload.call_status)).toEqual([want])
  })

  it('still hangs up after a dial the owner really answered', async () => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    expect(await (await post('dial_result', { DialCallStatus: 'completed', DialCallDuration: '42' }, 'in-1')).text()).toBe(HANGUP)
    expect(message(state, 'in-1')?.call_status).toBe('completed')
  })

  it('forwarded call skips the dial', async () => {
    const { state, post } = voice({ party: ownerOnly, number: { voice_forward_to: '+16155550111' }, tables: { fh_org_settings: [{ org_id: ORG, owner_alert_phone: OWNER }] } })
    const twiml = await (await post('inbound', { CallSid: 'CA-fwd', From: CALLER, To: OFFICE, ForwardedFrom: '(629) 401 9356' })).text()
    // Is the caller the owner? No. Was it forwarded from the owner? Yes.
    expect(rpcCalls(state, 'fh_known_party')).toEqual([{ p_org_id: ORG, p_phone: CALLER }, { p_org_id: ORG, p_phone: OWNER }])
    expect(twiml).toContain('<Record ')
    expect(twiml).not.toContain('<Dial')
    expect(said(twiml)).toEqual([GREETING])
    // The caller is still a call in the inbox, missed, and the text back still goes.
    const stored = state.tables.fh_messages.find((m) => m.dedupe_key === 'twilio:CA-fwd')
    expect(stored).toMatchObject({ client_id: 'client-1', direction: 'inbound', channel: 'call', call_status: 'missed' })
    expect(events(state, 'call.inbound')).toEqual([{
      p_org_id: ORG, p_type: 'call.inbound', p_client_id: 'client-1', p_contact_id: null,
      p_payload: { message_id: stored!.id, channel: 'call', call_status: 'missed', phone_number_id: 'num-1', dial_skipped: 'forwarded_from_owner' },
      p_source: 'voice', p_dedupe_key: `twilio:call:${stored!.id}:final`,
    }])
  })

  it('a call forwarded from the number the office line rings skips the dial even before an alert phone is set', async () => {
    const { post } = voice({ party: null })
    const twiml = await (await post('inbound', { CallSid: 'CA-fwd', From: CALLER, To: OFFICE, ForwardedFrom: OWNER })).text()
    expect(twiml).not.toContain('<Dial')
    expect(twiml).toContain('<Record ')
  })

  it('a call forwarded from anyone else rings the owner as usual', async () => {
    const { state, post } = voice({ party: 'client' })
    const twiml = await (await post('inbound', { CallSid: 'CA-fwd', From: CALLER, To: OFFICE, ForwardedFrom: '+16155550122' })).text()
    expect(twiml).toContain(`<Dial timeout="20" callerId="${OFFICE}"`)
    expect(twiml).toContain(`>${OWNER}</Number></Dial>`)
    expect(events(state, 'call.inbound')).toEqual([])
  })

  it('a repeat caller while the owner is still being rung for them skips the dial', async () => {
    const earlier = ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', created_at: ago(30) })
    const { state, post } = voice({ tables: { fh_messages: [earlier] } })
    const twiml = await (await post('inbound', { CallSid: 'CA-again', From: CALLER, To: OFFICE })).text()
    expect(twiml).not.toContain('<Dial')
    expect(twiml).toContain('<Record ')
    expect(events(state, 'call.inbound').map((e) => e.p_payload.dial_skipped)).toEqual(['repeat_caller'])
  })

  it.each([
    ['two minutes ago', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', created_at: ago(120) })],
    // Still marked ringing, but older than the 20 second ring time plus 15: no report came, and 629 is not ringing now.
    ['made 40 seconds ago, past the ring time', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', created_at: ago(40) })],
    ['on a number that does not ring the owner', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', to_address: SECOND, phone_number_id: 'num-2', created_at: ago(30) })],
    ['from someone else', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', from_address: '+16155550122', created_at: ago(30) })],
    // The owner talked to them; they call back with one more thing.
    ['that the owner answered', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', call_status: 'completed', created_at: ago(40) })],
    ['that already rang out', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', call_status: 'no-answer', created_at: ago(40) })],
    ['that went to voicemail', ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', call_status: 'voicemail', created_at: ago(40) })],
  ])('an earlier call %s still rings the owner', async (_label, earlier) => {
    const { post } = voice({ tables: { fh_messages: [earlier] } })
    expect(await (await post('inbound', { CallSid: 'CA-again', From: CALLER, To: OFFICE })).text()).toContain('<Dial ')
  })

  it.each([
    [45, 55, true], [45, 65, false],
    // Parker's number starts at 15 seconds (plan Task 11).
    [15, 25, true], [15, 33, false],
    // No ring time set: Twilio's default of 20 seconds, as the dial uses.
    [null, 30, true], [null, 40, false],
  ])('with a ring time of %s seconds, a call still ringing from %s seconds ago skips the redial: %s', async (timeout, seconds, skipped) => {
    const earlier = ringing({ id: 'earlier', dedupe_key: 'twilio:CA-earlier', created_at: ago(seconds as number) })
    const { post } = voice({ number: { voice_timeout_sec: timeout }, tables: { fh_messages: [earlier] } })
    const twiml = await (await post('inbound', { CallSid: 'CA-again', From: CALLER, To: OFFICE })).text()
    expect(twiml.includes('<Dial ')).toBe(!skipped)
  })

  it('a caller is looked up under the capture lock and the dial reports back on their message', async () => {
    const { state, post } = voice()
    const twiml = await (await post('inbound', { CallSid: 'CA-new', From: '(615) 555-0101', To: OFFICE })).text()
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([{
      p_org_id: ORG, p_phone: CALLER, p_email: null, p_name: null, p_address: null, p_source: 'inbound_call',
    }])
    expect(rpcCalls(state, 'fh_resolve_client')).toEqual([])
    const stored = state.tables.fh_messages.find((m) => m.dedupe_key === 'twilio:CA-new')
    expect(stored).toMatchObject({ client_id: 'client-1', conversation_id: 'conv-1', call_status: 'ringing', from_address: CALLER })
    expect(twiml).toContain(`action="/functions/v1/twilio-voice?action=dial_result&amp;message_id=${stored!.id}"`)
  })

  it('a repeated webhook for the same call is not a repeat caller, and keeps its message id', async () => {
    const { state, post } = voice()
    const first = await (await post('inbound', { CallSid: 'CA-same', From: CALLER, To: OFFICE })).text()
    const again = await (await post('inbound', { CallSid: 'CA-same', From: CALLER, To: OFFICE })).text()
    expect(state.tables.fh_messages).toHaveLength(1)
    const action = `action="/functions/v1/twilio-voice?action=dial_result&amp;message_id=${state.tables.fh_messages[0].id}"`
    expect(first).toContain(action)
    expect(again).toContain('<Dial ')
    expect(again).toContain(action)
  })
})

// Twilio does not request the Dial action URL when the caller hangs up first
// (support.twilio.com article 55048623661851); the status callback on the
// <Number> noun is sent however the dial ends (twilio.com/docs/voice/twiml/number).
describe('dial outcome from the status callback', () => {
  const final = (state: FakeState) => events(state, 'call.inbound').map((e) => [e.p_payload.message_id, e.p_payload.call_status, e.p_dedupe_key])

  it('the dial asks Twilio for a completed status callback on its message', async () => {
    const { state, post } = voice()
    const twiml = await (await post('inbound', { CallSid: 'CA-new', From: CALLER, To: OFFICE })).text()
    const id = state.tables.fh_messages[0].id
    expect(twiml).toContain(`<Number url="/functions/v1/twilio-voice?action=whisper&amp;text=`)
    expect(twiml).toContain(` statusCallback="/functions/v1/twilio-voice?action=dial_status&amp;message_id=${id}" statusCallbackEvent="completed">${OWNER}</Number>`)
  })

  it.each([
    ['canceled', '0'], ['no-answer', '0'], ['busy', '0'], ['failed', '0'],
    // Completed with no time on the line: nobody talked.
    ['completed', '0'],
  ])('the caller hangs up while 629 rings and no dial result comes (%s): missed, and the text back fires once', async (status, seconds) => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    const params = { CallSid: 'CA-child', ParentCallSid: 'CA-original', CallStatus: status, CallDuration: seconds, CallbackSource: 'call-progress-events' }
    expect((await post('dial_status', params, 'in-1')).status).toBe(204)
    expect(message(state, 'in-1')).toMatchObject({ call_status: 'missed', call_duration_sec: 0 })
    expect(events(state, 'call.inbound')).toEqual([{
      p_org_id: ORG, p_type: 'call.inbound', p_client_id: 'client-1', p_contact_id: null,
      p_payload: { message_id: 'in-1', channel: 'call', call_status: 'missed', phone_number_id: 'num-1' },
      p_source: 'voice', p_dedupe_key: 'twilio:call:in-1:final',
    }])
    expect(rpcCalls(state, 'fh_automation_tick')).toHaveLength(1)
    // Twilio sends it again: nothing more.
    await post('dial_status', params, 'in-1')
    expect(events(state, 'call.inbound')).toHaveLength(1)
  })

  it('the caller talked to the owner and hung up first, then redials: 629 rings again and no missed text goes', async () => {
    const { state, post } = voice()
    await post('inbound', { CallSid: 'CA-first', From: CALLER, To: OFFICE })
    const first = state.tables.fh_messages[0].id
    expect((await post('dial_status', { CallSid: 'CA-child', ParentCallSid: 'CA-first', CallStatus: 'completed', CallDuration: '95' }, first)).status).toBe(204)
    expect(message(state, first)).toMatchObject({ call_status: 'completed', call_duration_sec: 95 })
    const again = await (await post('inbound', { CallSid: 'CA-second', From: CALLER, To: OFFICE })).text()
    expect(again).toContain(`>${OWNER}</Number></Dial>`)
    expect(again).not.toContain('<Record ')
    expect(events(state, 'call.inbound')).toEqual([])
  })

  it.each([
    ['rang out', { CallStatus: 'no-answer', CallDuration: '0' }, { DialCallStatus: 'no-answer', DialCallDuration: '0' }, 'missed', 'missed'],
    ['talked', { CallStatus: 'completed', CallDuration: '60' }, { DialCallStatus: 'completed', DialCallDuration: '60', DialBridged: 'true' }, 'completed', 'completed'],
    // The owner picked up and hung up during the whisper: never joined the caller.
    ['hung up in the whisper', { CallStatus: 'completed', CallDuration: '4' }, { DialCallStatus: 'completed', DialCallDuration: '4', DialBridged: 'false' }, 'missed', 'missed'],
  ])('status callback first, then the dial result (%s): one final event', async (_label, statusParams, resultParams, want, row) => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    await post('dial_status', statusParams, 'in-1')
    const twiml = await (await post('dial_result', resultParams, 'in-1')).text()
    expect(twiml).toContain(want === 'completed' ? '<Hangup/>' : '<Record ')
    expect(message(state, 'in-1')?.call_status).toBe(row)
    expect(final(state)).toEqual([['in-1', want, 'twilio:call:in-1:final']])
  })

  it.each([
    ['rang out', { DialCallStatus: 'no-answer', DialCallDuration: '0' }, { CallStatus: 'no-answer', CallDuration: '0' }, 'no-answer'],
    ['talked', { DialCallStatus: 'completed', DialCallDuration: '60', DialBridged: 'true' }, { CallStatus: 'completed', CallDuration: '60' }, 'completed'],
    ['hung up in the whisper', { DialCallStatus: 'completed', DialCallDuration: '4', DialBridged: 'false' }, { CallStatus: 'completed', CallDuration: '4' }, 'missed'],
  ])('dial result first, then the status callback (%s): one final event, and the dial result stands', async (_label, resultParams, statusParams, want) => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    await post('dial_result', resultParams, 'in-1')
    expect((await post('dial_status', statusParams, 'in-1')).status).toBe(204)
    expect(message(state, 'in-1')?.call_status).toBe(want)
    expect(final(state)).toEqual([['in-1', want, 'twilio:call:in-1:final']])
  })

  it('leaves a call that already went to voicemail, or a report that is not final, alone', async () => {
    const { state, post } = voice({ tables: { fh_messages: [ringing({ id: 'vm-1', call_status: 'voicemail' }), ringing({ id: 'in-2', dedupe_key: 'twilio:CA-two' })] } })
    await post('dial_status', { CallStatus: 'no-answer', CallDuration: '0' }, 'vm-1')
    await post('dial_status', { CallStatus: 'in-progress' }, 'in-2')
    await post('dial_status', { CallStatus: 'ringing' }, 'in-2')
    expect(state.tables.fh_messages.map((m) => [m.id, m.call_status])).toEqual([['vm-1', 'voicemail'], ['in-2', 'ringing']])
    expect(rpcCalls(state, 'fh_emit_event')).toEqual([])
  })

  it('a status callback without a valid Twilio signature changes nothing', async () => {
    const { state } = voice({ tables: { fh_messages: [ringing()] } })
    const app = edgeRuntime({ TWILIO_AUTH_TOKEN: TOKEN })
    app.createClient.mockImplementation(() => fakeClient(state) as any)
    const forged = new Request(`${HOOK}?action=dial_status&message_id=in-1`, { method: 'POST', body: 'CallStatus=no-answer&CallDuration=0', headers: {
      'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': createHmac('sha1', 'not-the-token').update(`${HOOK}?action=dial_status&message_id=in-1CallDuration0CallStatusno-answer`).digest('base64'),
    } })
    expect((await app.endpoint('twilio-voice')(forged)).status).toBe(403)
    expect(message(state, 'in-1')?.call_status).toBe('ringing')
    expect(rpcCalls(state, 'fh_emit_event')).toEqual([])
  })
})

describe('calls nobody can text back', () => {
  const settings = (phone: string | null = OWNER) => ({ fh_org_settings: [{ org_id: ORG, owner_alert_phone: phone }, { org_id: 'org-other', owner_alert_phone: CALLER }] })
  const noReply = (caller: string, from?: string) =>
    `action=recording_done&amp;number_id=num-1&amp;caller=${caller}${from ? `&amp;from=${encodeURIComponent(from)}` : ''}`
  const transcribed = (caller: string, from?: string) =>
    `transcribeCallback="/functions/v1/twilio-voice?action=transcription&amp;number_id=num-1&amp;caller=${caller}${from ? `&amp;from=${encodeURIComponent(from)}` : ''}"`
  function nothingStored(state: FakeState) {
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client')).toEqual([])
    expect(rpcCalls(state, 'fh_conversation_for_client')).toEqual([])
    expect(state.log.filter((l) => l.op === 'insert')).toEqual([])
    expect(rpcCalls(state, 'fh_emit_event')).toEqual([])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
  }

  it.each([
    ['the owner alert phone', { tables: settings() }, OWNER],
    // The phone the office line rings is the owner even when the alert phone is another phone.
    ['the number the office line rings', { tables: settings('+16155550133') }, OWNER],
    // A failed settings lookup still knows the phone the office line rings.
    ['the number the office line rings, when the settings lookup fails', { tables: settings(), failReads: { fh_org_settings: 'permission denied' } }, OWNER],
    ['the alert phone, even when the known party lookup fails', { tables: settings(), party: () => { throw new Error('function fh_known_party does not exist') } }, OWNER],
    ['a manager phone fh_known_party knows', { tables: settings(), party: (a: any) => (a.p_phone === '+16155550144' ? 'owner' : null) }, '+16155550144'],
  ])('the owner calling the office line from %s gets the greeting and voicemail, and nothing else', async (_label, options, from) => {
    const { state, post } = voice(options as any)
    if ((options as any).failReads) state.failReads = (options as any).failReads
    const twiml = await (await post('inbound', { CallSid: 'CA-own', From: from, To: OFFICE })).text()
    expect(said(twiml)).toEqual([GREETING])
    expect(twiml).not.toContain('<Dial')
    expect(twiml).toContain(`<Record maxLength="120" playBeep="true" action="/functions/v1/twilio-voice?${noReply('owner', from)}"`)
    expect(twiml).toContain(transcribed('owner', from))
    nothingStored(state)
  })

  // The owner rules are for a company that set an owner alert phone (Parker,
  // Task 10). Without one, an owner, admin or manager call rings through and
  // is stored like any call, as before.
  it.each([
    ['a manager phone fh_known_party calls owner', '+16155550144', [{ org_id: ORG, owner_alert_phone: null }]],
    ['the phone the office line rings', OWNER, [{ org_id: ORG, owner_alert_phone: null }]],
    ['the phone the office line rings, with no settings row', OWNER, []],
  ])('with no owner alert phone, a call from %s rings through as before', async (_label, from, rows) => {
    const { state, post } = voice({ party: (a: any) => (a.p_phone === '+16155550144' || a.p_phone === OWNER ? 'owner' : null), tables: { fh_org_settings: rows } })
    const twiml = await (await post('inbound', { CallSid: 'CA-staff', From: from, To: OFFICE })).text()
    expect(twiml).toContain(`<Dial timeout="20" callerId="${OFFICE}"`)
    expect(twiml).toContain(`>${OWNER}</Number></Dial>`)
    expect(rpcCalls(state, 'fh_resolve_client_locked').map((c) => c.p_phone)).toEqual([from])
    expect(state.tables.fh_messages).toEqual([expect.objectContaining({ from_address: from, call_status: 'ringing', client_id: 'client-1' })])
  })

  it('the owner hears the closing line, and the transcript reaches the owner with no client', async () => {
    const { state, post } = voice({ tables: settings() })
    const done = await post('recording_done', { RecordingUrl: 'https://api.twilio.test/rec/RE9', RecordingDuration: '6' }, undefined, `&number_id=num-1&caller=owner&from=${encodeURIComponent(OWNER)}`)
    expect(said(await done.text())).toEqual([CLOSING])
    const response = await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: ' Testing the office line. ' }, undefined, `&number_id=num-1&caller=owner&from=${encodeURIComponent(OWNER)}`)
    expect(response.status).toBe(204)
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([{
      p_org_id: ORG, p_client_id: null, p_kind: 'voicemail', p_text: 'Voicemail from (629) 401 9356\nTesting the office line.', p_link: null,
    }])
    // It went to the owner's phone, so no in app copy.
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
    nothingStored(state)
    expect(state.log.filter((l) => l.op === 'update')).toEqual([])
    expect(rpcCalls(state, 'fh_automation_tick')).toHaveLength(1)
  })

  it.each([
    ['nothing queued (no alert phone, or 629 opted out)', () => null],
    ['the owner alert failing', () => { throw new Error('boom') }],
  ])('a no reply voicemail falls back to an in app notice on %s', async (_label, alert) => {
    const { state, post } = voice({ tables: settings(), rpc: { fh_owner_alert: alert } })
    // The transcription callback carries RecordingUrl (twilio.com/docs/voice/twiml/record), so a failed transcript still leaves the recording.
    await post('transcription', { TranscriptionStatus: 'failed', TranscriptionText: '', RecordingUrl: REC }, undefined, '&number_id=num-1&caller=blocked')
    const body = `Left a voicemail that could not be transcribed.\nListen: ${REC}.mp3`
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => c.p_text)).toEqual([`Voicemail from a blocked number\n${body}`])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([{
      p_org_id: ORG, p_kind: 'voicemail', p_title: 'Voicemail from a blocked number', p_body: body, p_link: null, p_to: 'owners',
    }])
  })

  it.each([
    ['no caller id at all', undefined],
    ['an empty caller id', ''],
    ['anonymous', 'anonymous'],
    ['Anonymous spelled on the keypad', '+266696687'],
    ['restricted', 'Restricted'],
    ['restricted spelled on the keypad', '+17378742833'],
    ['unavailable spelled on the keypad', '+86282452253'],
    ['unknown', 'unknown'],
  ])('a blocked caller (%s) rings 629 first, then hears the generic lines, and the owner gets the transcript and recording', async (_label, from) => {
    const { state, post } = voice({ tables: settings() })
    const params: Record<string, string> = { CallSid: 'CA-blocked', To: OFFICE }
    if (from !== undefined) params.From = from
    const twiml = await (await post('inbound', params)).text()
    // Rung like any caller; the dial result carries who it is instead of a message.
    expect(twiml).toContain(`<Dial timeout="20" callerId="${OFFICE}" action="/functions/v1/twilio-voice?action=dial_result&amp;number_id=num-1&amp;caller=blocked">`)
    expect(twiml).toContain(`>${OWNER}</Number></Dial>`)
    expect(twiml).not.toContain('<Record ')
    expect(said(twiml)).toEqual([])
    nothingStored(state)
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
    // 629 does not pick up: the generic greeting, which asks for a name and number and promises no text.
    const vm = await (await post('dial_result', { DialCallStatus: 'no-answer', DialCallDuration: '0' }, undefined, '&number_id=num-1&caller=blocked')).text()
    expect(said(vm)).toEqual([GENERIC_GREETING])
    expect(vm).toContain(noReply('blocked'))
    expect(vm).toContain(transcribed('blocked'))
    const done = await (await post('recording_done', { RecordingUrl: REC, RecordingDuration: '7' }, undefined, '&number_id=num-1&caller=blocked')).text()
    expect(said(done)).toEqual([GENERIC_CLOSING])
    expect(done).toContain('<Hangup/>')
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: 'Call me about the roof.', RecordingUrl: REC }, undefined, '&number_id=num-1&caller=blocked')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => [c.p_client_id, c.p_kind, c.p_text, c.p_link]))
      .toEqual([[null, 'voicemail', `Voicemail from a blocked number\nCall me about the roof.\nListen: ${REC}.mp3`, null]])
    nothingStored(state)
    expect(state.log.filter((l) => l.op === 'update')).toEqual([])
  })

  it('a blocked caller the owner picks up for is just connected, with nothing stored', async () => {
    const { state, post } = voice({ tables: settings() })
    await post('inbound', { CallSid: 'CA-blocked', From: 'anonymous', To: OFFICE })
    expect(await (await post('dial_result', { DialCallStatus: 'completed', DialCallDuration: '80', DialBridged: 'true' }, undefined, '&number_id=num-1&caller=blocked')).text()).toBe(HANGUP)
    nothingStored(state)
  })

  it.each([
    ['forwarded from 629 (it rang there already)', {}, { ForwardedFrom: OWNER }],
    ['on a number that rings nobody', { voice_forward_to: null }, {}],
  ])('a blocked caller %s goes straight to the generic greeting', async (_label, number, extra) => {
    const { state, post } = voice({ number, tables: settings() })
    const twiml = await (await post('inbound', { CallSid: 'CA-blocked', From: 'anonymous', To: OFFICE, ...extra })).text()
    expect(twiml).not.toContain('<Dial')
    expect(said(twiml)).toEqual([GENERIC_GREETING])
    expect(twiml).toContain(noReply('blocked'))
    nothingStored(state)
  })

  it('a no reply voicemail with nothing said, or on a number that is gone, alerts nobody', async () => {
    const { state, post } = voice({ tables: settings() })
    await post('transcription', { TranscriptionStatus: 'in-progress', TranscriptionText: '' }, undefined, '&number_id=num-1&caller=blocked')
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: 'Hello' }, undefined, '&number_id=num-gone&caller=blocked')
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
  })

  it('a bounce shown with the owner caller id while a dial rings the owner is rejected, not answered', async () => {
    const { state, post } = voice({ tables: { ...settings(), fh_messages: [ringing()] } })
    expect(await (await post('inbound', { CallSid: 'CA-loop', From: OWNER, To: OFFICE, ForwardedFrom: OWNER })).text()).toBe(REJECT)
    expect(message(state, 'in-1')?.call_status).toBe('ringing')
    nothingStored(state)
    // With nothing ringing the owner, it is the owner (or a caller forwarded under the owner's caller id).
    const idle = voice({ tables: { ...settings(), fh_messages: [ringing({ call_status: 'no-answer' })] } })
    expect(await (await idle.post('inbound', { CallSid: 'CA-own', From: OWNER, To: OFFICE, ForwardedFrom: OWNER })).text()).toContain('<Record ')
    // A call still marked ringing but older than the ring time (20 seconds plus 15) rings nobody now: the owner calling is the owner.
    const stale = voice({ tables: { ...settings(), fh_messages: [ringing({ created_at: ago(40) })] } })
    const own = await (await stale.post('inbound', { CallSid: 'CA-own', From: OWNER, To: OFFICE })).text()
    expect(own).toContain('<Record ')
    expect(own).toContain('caller=owner')
    // A real caller forwarded from the owner's phone while another dial rings is not a bounce.
    const real = voice({ tables: { ...settings(), fh_messages: [ringing({ from_address: '+16155550122', dedupe_key: 'twilio:CA-other' })] } })
    const twiml = await (await real.post('inbound', { CallSid: 'CA-fwd', From: CALLER, To: OFFICE, ForwardedFrom: OWNER })).text()
    expect(twiml).toContain('<Record ')
    expect(twiml).toContain('message_id=')
  })
})

describe('office line greeting and recording', () => {
  it('greets with the number greeting when one is set, and the generic greeting otherwise', async () => {
    const own = voice({ number: { voice_forward_to: null } })
    expect(said(await (await own.post('inbound', { CallSid: 'CA-1', From: CALLER, To: OFFICE })).text())).toEqual([GREETING])
    for (const greeting of [null, '   ']) {
      const fallback = voice({ number: { voice_forward_to: null, voicemail_greeting: greeting } })
      expect(said(await (await fallback.post('inbound', { CallSid: 'CA-1', From: CALLER, To: OFFICE })).text())).toEqual([GENERIC_GREETING])
    }
    // Another company with no greeting of its own hears exactly what it heard before.
    const other = voice({ number: { voice_forward_to: null, voicemail_greeting: null }, tables: { organizations: [{ id: ORG, name: 'Shyld Roofing' }] } })
    expect(said(await (await other.post('inbound', { CallSid: 'CA-1', From: CALLER, To: OFFICE })).text())).toEqual([GENERIC_GREETING])
  })

  it('closes a voicemail with the number closing line when one is set, and the generic one otherwise', async () => {
    const recorded = { RecordingUrl: 'https://api.twilio.test/rec/RE1', RecordingDuration: '9' }
    const own = voice({ tables: { fh_messages: [ringing()] } })
    expect(said(await (await own.post('recording_done', recorded, 'in-1')).text())).toEqual([CLOSING])
    expect(message(own.state, 'in-1')).toMatchObject({ call_status: 'voicemail', recording_url: 'https://api.twilio.test/rec/RE1.mp3', body: 'Voicemail (9s)' })
    for (const closing of [null, '  ']) {
      const fallback = voice({ number: { voice_closing: closing }, tables: { fh_messages: [ringing()] } })
      const twiml = await (await fallback.post('recording_done', recorded, 'in-1')).text()
      expect(said(twiml)).toEqual([GENERIC_CLOSING])
      expect(twiml).toContain('<Hangup/>')
    }
    // A call with no number on record still gets the generic closing.
    const loose = voice({ tables: { fh_messages: [ringing({ phone_number_id: null })] } })
    expect(said(await (await loose.post('recording_done', recorded, 'in-1')).text())).toEqual([GENERIC_CLOSING])
    // The recording of a connected call only reports; nobody is left to hear anything.
    const dial = voice({ tables: { fh_messages: [ringing()] } })
    expect(await (await dial.post('recording_done', { RecordingUrl: 'https://api.twilio.test/rec/RE2', RecordingStatus: 'completed', RecordingDuration: '50' }, 'in-1')).text())
      .toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
  })

  it('nothing a caller hears has a dash in it', async () => {
    const lines: string[] = []
    const a = voice({ number: { voice_forward_to: null } })
    lines.push(...said(await (await a.post('inbound', { CallSid: 'CA-1', From: CALLER, To: OFFICE })).text()))
    const generic = voice({ number: { voice_forward_to: null, voicemail_greeting: null, voice_closing: null }, tables: { fh_messages: [ringing()] } })
    lines.push(...said(await (await generic.post('inbound', { CallSid: 'CA-1', From: CALLER, To: OFFICE })).text()))
    lines.push(...said(await (await generic.post('recording_done', { RecordingDuration: '4' }, 'in-1')).text()))
    const b = voice({ tables: { fh_messages: [ringing()] } })
    lines.push(...said(await (await b.post('dial_result', { DialCallStatus: 'no-answer' }, 'in-1')).text()))
    lines.push(...said(await (await b.post('recording_done', { RecordingUrl: 'https://api.twilio.test/rec/RE1', RecordingDuration: '9' }, 'in-1')).text()))
    const c = voice({ tables: { fh_messages: [bridgeCall()] } })
    lines.push(...said(await (await c.post('bridge', { Digits: '1' }, 'bridge-1')).text()))
    lines.push(...said(await (await c.post('bridge', { Digits: '3' }, 'bridge-1')).text()))
    expect(lines.length).toBeGreaterThan(4)
    for (const line of lines) expect(line).not.toMatch(/[-\u2013\u2014]/)
  })

  it('bridge records only when allowed', async () => {
    const off = voice({ tables: { fh_messages: [bridgeCall()] } })
    const quiet = await (await off.post('bridge', { Digits: '1' }, 'bridge-1')).text()
    expect(quiet).toContain(`<Dial callerId="${OFFICE}" action="/functions/v1/twilio-voice?action=bridge_result&amp;message_id=bridge-1">${CLIENT_PHONE}</Dial>`)
    expect(quiet).not.toContain('record=')
    expect(message(off.state, 'bridge-1')?.call_status).toBe('connecting')

    const on = voice({ number: { voice_record: true }, tables: { fh_messages: [bridgeCall()] } })
    expect(await (await on.post('bridge', { Digits: '1' }, 'bridge-1')).text())
      .toContain(`<Dial callerId="${OFFICE}" action="/functions/v1/twilio-voice?action=bridge_result&amp;message_id=bridge-1" record="record-from-answer-dual"`)

    // A call with no number on record is not recorded.
    const unknown = voice({ tables: { fh_messages: [bridgeCall({ phone_number_id: null })] } })
    expect(await (await unknown.post('bridge', { Digits: '1' }, 'bridge-1')).text()).not.toContain('record=')

    // The forward to the owner follows the same setting, as before.
    expect(await (await off.post('inbound', { CallSid: 'CA-2', From: CALLER, To: OFFICE })).text()).not.toContain('record=')
  })
})

describe('missed booked calls', () => {
  it('missed bridge emits event when the owner does not answer', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    expect((await post('status', { CallStatus: 'no-answer', CallDuration: '0' }, 'bridge-1')).status).toBe(204)
    expect(message(state, 'bridge-1')).toMatchObject({ call_status: 'no-answer', status: 'undelivered' })
    expect(events(state, 'call.bridge_missed')).toEqual([{
      p_org_id: ORG, p_type: 'call.bridge_missed', p_client_id: 'client-9', p_contact_id: null,
      p_payload: { appointment_id: 'appt-1', client_id: 'client-9', message_id: 'bridge-1', call_status: 'no-answer' },
      p_source: 'voice', p_dedupe_key: 'twilio:bridge_missed:bridge-1',
    }])
  })

  it('missed bridge emits event when the owner declines at the press 1 prompt', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    await post('bridge', { Digits: '2' }, 'bridge-1')
    expect(message(state, 'bridge-1')?.call_status).toBe('declined')
    expect(events(state, 'call.bridge_missed')).toHaveLength(1)
    await post('status', { CallStatus: 'completed', CallDuration: '9' }, 'bridge-1')
    const missed = events(state, 'call.bridge_missed')
    // One emit from the key press and one from the status report, both with
    // the call's one key, so the database keeps a single event.
    expect(missed).toHaveLength(2)
    expect(missed.map((e) => e.p_dedupe_key)).toEqual(['twilio:bridge_missed:bridge-1', 'twilio:bridge_missed:bridge-1'])
    expect(missed.every((e) => e.p_payload.appointment_id === 'appt-1')).toBe(true)
  })

  it('missed bridge emits event when the owner answers but never presses 1', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    await post('status', { CallStatus: 'completed', CallDuration: '14' }, 'bridge-1')
    expect(events(state, 'call.bridge_missed').map((e) => e.p_payload.call_status)).toEqual(['completed'])
  })

  it('a bounce while the owner sits at the press 1 prompt leaves the booked call alone; no key pressed still emits once', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    // The owner picked up the booked call: Twilio asks for the press 1 prompt.
    expect(await (await post('connect', {}, 'bridge-1')).text()).toContain('<Gather numDigits="1"')
    expect(message(state, 'bridge-1')?.call_status).toBe('answered')
    // Meanwhile another dial to 629 finds it busy and the carrier forwards that leg back to the office line.
    expect(await (await post('inbound', { CallSid: 'CA-bounce', From: OFFICE, To: OFFICE, ForwardedFrom: OWNER })).text()).toBe(REJECT)
    expect(message(state, 'bridge-1')?.call_status).toBe('answered')
    expect(events(state, 'call.bridge_missed')).toEqual([])
    // The owner hangs up without pressing a key: the booked call did not happen.
    await post('status', { CallStatus: 'completed', CallDuration: '12' }, 'bridge-1')
    expect(events(state, 'call.bridge_missed')).toEqual([{
      p_org_id: ORG, p_type: 'call.bridge_missed', p_client_id: 'client-9', p_contact_id: null,
      p_payload: { appointment_id: 'appt-1', client_id: 'client-9', message_id: 'bridge-1', call_status: 'completed' },
      p_source: 'voice', p_dedupe_key: 'twilio:bridge_missed:bridge-1',
    }])
  })

  it('the press 1 prompt never overwrites what the call already says', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall({ call_status: 'connecting' })] } })
    await post('connect', {}, 'bridge-1')
    expect(message(state, 'bridge-1')?.call_status).toBe('connecting')
  })

  it('a bridge that connected emits nothing', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    await post('bridge', { Digits: '1' }, 'bridge-1')
    await post('status', { CallStatus: 'completed', CallDuration: '300' }, 'bridge-1')
    expect(events(state, 'call.bridge_missed')).toEqual([])
    expect(message(state, 'bridge-1')).toMatchObject({ call_status: 'connecting', status: 'delivered' })
  })

  it.each(['no-answer', 'busy', 'failed', 'canceled'])('the owner pressed 1 but the customer did not pick up (%s): call.bridge_missed', async (st) => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    await post('bridge', { Digits: '1' }, 'bridge-1')
    const twiml = await (await post('bridge_result', { DialCallStatus: st, DialCallDuration: '0' }, 'bridge-1')).text()
    // The owner hears why the call ended, with no dash.
    expect(said(twiml)).toEqual(['The customer did not answer. Goodbye.'])
    expect(twiml).toContain('<Hangup/>')
    expect(message(state, 'bridge-1')?.call_status).toBe('customer_no_answer')
    expect(events(state, 'call.bridge_missed')).toEqual([{
      p_org_id: ORG, p_type: 'call.bridge_missed', p_client_id: 'client-9', p_contact_id: null,
      p_payload: { appointment_id: 'appt-1', client_id: 'client-9', message_id: 'bridge-1', call_status: st, reason: 'customer_no_answer' },
      p_source: 'voice', p_dedupe_key: 'twilio:bridge_missed:bridge-1',
    }])
    // The owner's leg then ends; any report of it keeps the one key.
    await post('status', { CallStatus: 'completed', CallDuration: '30' }, 'bridge-1')
    expect(new Set(events(state, 'call.bridge_missed').map((e) => e.p_dedupe_key))).toEqual(new Set(['twilio:bridge_missed:bridge-1']))
  })

  it('the customer picked up: nothing is emitted, before or after the owner hangs up', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox()] } })
    await post('bridge', { Digits: '1' }, 'bridge-1')
    expect(await (await post('bridge_result', { DialCallStatus: 'completed', DialCallDuration: '240' }, 'bridge-1')).text()).toBe(HANGUP)
    await post('status', { CallStatus: 'completed', CallDuration: '260' }, 'bridge-1')
    expect(events(state, 'call.bridge_missed')).toEqual([])
    expect(message(state, 'bridge-1')?.call_status).toBe('connecting')
  })

  it('an owner first call that is not a booked call emits nothing', async () => {
    const { state, post } = voice({ tables: { fh_messages: [bridgeCall()], fh_outbox: [bridgeBox({ appointment_id: null })] } })
    await post('status', { CallStatus: 'no-answer' }, 'bridge-1')
    await post('bridge', { Digits: '2' }, 'bridge-1')
    expect(events(state, 'call.bridge_missed')).toEqual([])
  })
})

describe('missed calls and voicemail', () => {
  const voicemail = (extra: Row = {}) => ringing({ id: 'vm-1', call_status: 'voicemail', body: 'Voicemail (9s)', transcript: null, ...extra })
  const transcript = 'Hi this is Dana. I need a new deck out back. Call me at this number.'

  it('hang up without voicemail creates no lead', async () => {
    const { state, post } = voice({ tables: { fh_messages: [ringing()] } })
    const twiml = await (await post('dial_result', { DialCallStatus: 'no-answer', DialCallDuration: '0' }, 'in-1')).text()
    expect(twiml).toContain('<Record ')
    expect(events(state, 'call.inbound')).toEqual([{
      p_org_id: ORG, p_type: 'call.inbound', p_client_id: 'client-1', p_contact_id: null,
      p_payload: { message_id: 'in-1', channel: 'call', call_status: 'no-answer', phone_number_id: 'num-1' },
      p_source: 'voice', p_dedupe_key: 'twilio:call:in-1:final',
    }])
    // The caller hangs up during the greeting: Twilio sends nothing more.
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
  })

  // speed_to_lead turned on: its new lead alert tells the owner.
  const speedToLeadOn = { fh_workflows: [{ id: 'wf-stl', org_id: ORG, key: 'speed_to_lead', status: 'active' }] }

  it('voicemail from unknown caller becomes a lead', async () => {
    const { state, post } = voice({ party: null, tables: { fh_messages: [voicemail()], ...speedToLeadOn } })
    const response = await post('transcription', { CallSid: 'CA-original', RecordingSid: 'RE1', TranscriptionStatus: 'completed', TranscriptionText: `  ${transcript} ` }, 'vm-1')
    expect(response.status).toBe(204)
    expect(message(state, 'vm-1')).toMatchObject({ transcript, body: `Voicemail: ${transcript}` })
    expect(rpcCalls(state, 'fh_known_party')).toEqual([{ p_org_id: ORG, p_phone: CALLER }])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([{
      p_org_id: ORG, p_via: 'voicemail', p_name: null, p_phone: CALLER, p_email: null, p_address: null,
      p_message: transcript, p_attribution: {}, p_dedupe_key: 'twilio:voicemail:vm-1', p_sms_consent: false,
      p_data: { message_id: 'vm-1' },
    }])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
    const captured = state.log.findIndex((l) => l.op === 'rpc' && l.fn === 'fh_lead_capture')
    expect(state.log.findIndex((l, i) => i > captured && l.op === 'rpc' && l.fn === 'fh_automation_tick')).toBeGreaterThan(captured)
  })

  it.each([
    ['speed_to_lead is not set up', {}],
    ['speed_to_lead is paused', { fh_workflows: [{ id: 'wf-stl', org_id: ORG, key: 'speed_to_lead', status: 'paused' }] }],
  ])('while %s, a stranger\'s voicemail that opens a lead alerts the owner directly', async (_why, tables) => {
    const { state, post } = voice({ party: null, tables: { fh_messages: [voicemail()], ...tables } })
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(state, 'fh_lead_capture')).toHaveLength(1)
    const alerts = rpcCalls(state, 'fh_owner_alert')
    expect(alerts).toEqual([{
      p_org_id: ORG, p_client_id: 'client-1', p_kind: 'new_lead', p_text: `New lead: (615) 555 0101. Left a voicemail: ${transcript}`,
      p_link: alerts[0]?.p_link,
    }])
    expect(alerts[0].p_link).toMatch(/^\/inbox(\/|\?client=)/)
    expect(alerts[0].p_text).not.toMatch(/[-\u2013\u2014]|\bstop\b/i)
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
  })

  it('a voicemail lead that cannot tell whether speed_to_lead is on alerts the owner; a known caller still gets the voicemail notice only', async () => {
    const unsure = voice({ party: null, tables: { fh_messages: [voicemail()], ...speedToLeadOn } })
    unsure.state.failReads = { fh_workflows: 'permission denied' }
    await unsure.post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(unsure.state, 'fh_owner_alert')).toHaveLength(1)
    const known = voice({ party: 'sub', tables: { fh_messages: [voicemail()] } })
    await known.post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(known.state, 'fh_owner_alert')).toEqual([])
    expect(rpcCalls(known.state, 'fh_notify_org').map((n) => n.p_kind)).toEqual(['voicemail'])
  })

  it('a voicemail that could not be transcribed still becomes a lead', async () => {
    const { state, post } = voice({ party: null, tables: { fh_messages: [voicemail()] } })
    await post('transcription', { TranscriptionStatus: 'failed', TranscriptionText: '' }, 'vm-1')
    expect(rpcCalls(state, 'fh_lead_capture').map((c) => c.p_message)).toEqual(['Left a voicemail that could not be transcribed. Listen to it in the inbox.'])
    expect(message(state, 'vm-1')?.transcript).toBe(null)
  })

  it('a repeated transcription callback does nothing twice', async () => {
    const { state, post } = voice({ party: null, tables: { fh_messages: [voicemail({ transcript })] } })
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
  })

  it('voicemail from a known party alerts with the transcript', async () => {
    const { state, post } = voice({ party: 'sub', tables: {
      fh_messages: [voicemail()],
      fh_subs: [{ id: 'sub-other', org_id: 'org-other', name: 'Not Ours', phone: '615.555.0101' }, { id: 'sub-1', org_id: ORG, name: ' Mike Jones ', phone: '615.555.0101' }],
    } })
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: 'Running late to the Smith job, there by ten.' }, 'vm-1')
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([{
      p_org_id: ORG, p_kind: 'voicemail', p_title: 'Voicemail from Mike Jones', p_body: 'Running late to the Smith job, there by ten.',
      p_link: '/inbox/conv-1', p_to: 'owners',
    }])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
  })

  it('names a known client by the client name, and anyone else by the number', async () => {
    const named = voice({ party: 'client', tables: { fh_messages: [voicemail({ client_id: 'client-2' })], fh_clients: [{ id: 'client-2', org_id: ORG, name: 'Dana Fields' }] } })
    await named.post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(named.state, 'fh_notify_org').map((c) => c.p_title)).toEqual(['Voicemail from Dana Fields'])

    const partner = voice({ party: 'partner', tables: { fh_messages: [voicemail({ conversation_id: null })] } })
    await partner.post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(partner.state, 'fh_notify_org').map((c) => [c.p_title, c.p_link])).toEqual([['Voicemail from (615) 555 0101', '/inbox?client=client-1']])
    expect(rpcCalls(partner.state, 'fh_lead_capture')).toEqual([])
  })

  it('alerts the owner, with no lead, when it cannot tell who called', async () => {
    const { state, post } = voice({ party: () => { throw new Error('function fh_known_party does not exist') }, tables: { fh_messages: [voicemail()] } })
    await post('transcription', { TranscriptionStatus: 'completed', TranscriptionText: transcript }, 'vm-1')
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org').map((c) => [c.p_kind, c.p_title, c.p_body])).toEqual([['voicemail', 'Voicemail from (615) 555 0101', transcript]])
  })
})
