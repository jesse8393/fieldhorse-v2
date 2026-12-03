import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { edgeRuntime } from './edgeRuntimeTestUtils'
import { fakeClient, newState, type FakeState, type Row } from './teamAccountFakeSupabase'

// twilio-sms on the office line (Parker leads phase 1, Task 3). The owner's
// own phone is checked before anyone is looked up as a client, so the owner
// never becomes a client or a lead; a reply of 1 takes over the client on the
// newest owner alert that actually went out; a stranger's text is stored and
// then opens an office line lead; known people and keywords never do.

const TOKEN = 'test-only-twilio-token'
const HOOK = 'https://example.test/functions/v1/twilio-sms'
const ORG = 'org-parker'
const OFFICE = '+16155550199'
const OWNER = '+16294019356'
const STRANGER = '+16155550101'

function inbound(body: string, from = STRANGER, sid = 'SM-test-1') {
  const params: Record<string, string> = { MessageSid: sid, From: from, To: OFFICE, Body: body, NumMedia: '0' }
  const signed = HOOK + Object.keys(params).sort().map((k) => k + params[k]).join('')
  return new Request(HOOK, { method: 'POST', body: new URLSearchParams(params).toString(), headers: {
    'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': createHmac('sha1', TOKEN).update(signed).digest('base64')
  } })
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function office(options: { party?: string | null | ((args: any) => any); tables?: Record<string, Row[]>; rpc?: FakeState['rpc'] } = {}) {
  const state = newState({
    fh_phone_numbers: [{ id: 'num-1', org_id: ORG, status: 'active', e164: OFFICE, voice_forward_to: OWNER }],
    // Task 10 sets Parker's alert phone to 629; another company has its own.
    fh_org_settings: [{ org_id: ORG, owner_alert_phone: OWNER }, { org_id: 'org-other', owner_alert_phone: STRANGER }],
    fh_clients: [{ id: 'client-1', org_id: ORG, name: '+16155550101' }],
    fh_messages: [], fh_leads: [], fh_owner_alerts: [], fh_outbox: [], fh_client_tags: [], fh_opt_out_phones: [], fh_subs: [], fh_sub_profiles: [],
    ...options.tables,
  })
  const party = options.party === undefined ? null : options.party
  state.rpc = {
    fh_known_party: typeof party === 'function' ? party : () => party,
    fh_resolve_client_locked: () => [{ client_id: 'client-1', is_new: true }],
    fh_conversation_for_client: () => 'conv-1',
    fh_consent_set: () => null,
    fh_automation_tick: () => null,
    fh_org_ctx: () => ({ name: 'Parker Construction Co.', phone: '+16155550100' }),
    fh_lead_capture: () => ({ ok: true, client_id: 'client-1', is_new: false, lead_id: 'lead-1' }),
    fh_owner_takeover_internal: () => null,
    fh_notify_org: () => 1,
    fh_owner_alert: () => 'box-alert-1',
    ...options.rpc,
  }
  const app = edgeRuntime({ TWILIO_AUTH_TOKEN: TOKEN })
  app.createClient.mockImplementation(() => fakeClient(state) as any)
  const handler = app.endpoint('twilio-sms')
  return { state, send: (body: string, from?: string, sid?: string) => handler(inbound(body, from, sid)) }
}

const rpcCalls = (state: FakeState, fn: string) => state.log.filter((l) => l.op === 'rpc' && l.fn === fn).map((l) => l.payload)
const position = (state: FakeState, match: (l: FakeState['log'][number]) => boolean) => state.log.findIndex(match)
const inserts = (state: FakeState, table: string) => state.log.filter((l) => l.op === 'insert' && l.table === table)
const spokenAlert = (state: FakeState) => rpcCalls(state, 'fh_owner_alert').map((c) => c.p_text).join(' ')
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
const spoken = (twiml: string) => [...twiml.matchAll(/<Message>([^<]*)<\/Message>/g)].map((m) => m[1]).join(' ')

describe('office line texts from the owner', () => {
  const alerts = {
    fh_owner_alerts: [
      { id: 'alert-1', org_id: ORG, client_id: 'client-old', kind: 'new_lead', outbox_id: 'box-1', created_at: ago(300) },
      { id: 'alert-2', org_id: ORG, client_id: 'client-new', kind: 'new_lead', outbox_id: 'box-2', created_at: ago(240) },
      // Newer, but still waiting out quiet hours: the owner has not seen it.
      { id: 'alert-3', org_id: ORG, client_id: 'client-queued', kind: 'new_lead', outbox_id: 'box-3', created_at: ago(180) },
      // Newer and sent, but about no client.
      { id: 'alert-4', org_id: ORG, client_id: null, kind: 'escalation', outbox_id: 'box-4', created_at: ago(120) },
      // Newest of all, sent, but another company's.
      { id: 'alert-5', org_id: 'org-other', client_id: 'client-foreign', kind: 'new_lead', outbox_id: 'box-5', created_at: ago(60) },
    ],
    fh_outbox: [
      { id: 'box-1', org_id: ORG, status: 'done' }, { id: 'box-2', org_id: ORG, status: 'done' }, { id: 'box-3', org_id: ORG, status: 'queued' },
      { id: 'box-4', org_id: ORG, status: 'done' }, { id: 'box-5', org_id: 'org-other', status: 'done' },
    ],
    fh_clients: [{ id: 'client-new', org_id: ORG, name: 'Mary Smith' }, { id: 'client-old', org_id: ORG, name: 'Old Lead' }],
    fh_leads: [
      { id: 'lead-new', org_id: ORG, client_id: 'client-new', status: 'open' }, { id: 'lead-old', org_id: ORG, client_id: 'client-old', status: 'open' },
      { id: 'lead-queued', org_id: ORG, client_id: 'client-queued', status: 'open' }, { id: 'lead-foreign', org_id: 'org-other', client_id: 'client-foreign', status: 'open' },
    ],
    // speed_to_lead tags every lead the agents work (Task 10); a reply of 1 takes over only those.
    fh_client_tags: ['client-new', 'client-old', 'client-queued'].map((client_id) => ({ client_id, org_id: ORG, tag: 'agent_lead' }))
      .concat([{ client_id: 'client-foreign', org_id: 'org-other', tag: 'agent_lead' }]),
  }

  it('owner reply 1 takes over the latest alerted client', async () => {
    const { state, send } = office({ party: 'owner', tables: alerts })
    const response = await send(' 1. ', OWNER)
    expect(response.status).toBe(200)
    // 629 is the alert phone, known without asking fh_known_party.
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([{ p_org_id: ORG, p_client_id: 'client-new', p_source: 'owner_reply' }])
    expect(rpcCalls(state, 'fh_owner_takeover')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(rpcCalls(state, 'fh_conversation_for_client')).toEqual([])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
    const twiml = await response.text()
    expect(twiml).toContain('<Message>Got it. The agents stopped for Mary Smith. That lead is yours.</Message>')
    // Every reply the owner can get, with no dash of any kind.
    expect(spoken(twiml)).not.toMatch(/[-\u2013\u2014]/)
  })

  it('a reply of 1 takes over only a client the agents work (tagged agent_lead)', async () => {
    // The newest sent alert is a current client's request (existing_client_request) or a lead the owner already has: no agent_lead.
    const untagged = { ...alerts, fh_client_tags: alerts.fh_client_tags.filter((t) => t.client_id !== 'client-new') }
    const { state, send } = office({ party: 'owner', tables: untagged })
    await send('1', OWNER)
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([{ p_org_id: ORG, p_client_id: 'client-old', p_source: 'owner_reply' }])
    // Another company's agent_lead tag on the same client id does not count.
    const foreignTag = office({ party: 'owner', tables: { ...alerts, fh_client_tags: [{ client_id: 'client-new', org_id: 'org-other', tag: 'agent_lead' }] } })
    const twiml = await (await foreignTag.send('1', OWNER)).text()
    expect(rpcCalls(foreignTag.state, 'fh_owner_takeover_internal')).toEqual([])
    expect(twiml).toContain('<Message>Nothing to stop. No lead alert has gone out yet.</Message>')
  })

  it('says no name when the client is only a phone number', async () => {
    const { state, send } = office({ party: 'owner', tables: { ...alerts, fh_clients: [{ id: 'client-new', org_id: ORG, name: '+16155550123' }] } })
    const twiml = await (await send('1', OWNER)).text()
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toHaveLength(1)
    expect(twiml).toContain('<Message>Got it. The agents stopped. That lead is yours.</Message>')
  })

  it('owner reply 1 with no alert sent yet changes nothing', async () => {
    const { state, send } = office({ party: 'owner', tables: {
      fh_owner_alerts: [{ id: 'alert-3', org_id: ORG, client_id: 'client-queued', kind: 'new_lead', outbox_id: 'box-3', created_at: ago(30) }],
      fh_outbox: [{ id: 'box-3', org_id: ORG, status: 'queued' }],
      fh_leads: [{ id: 'lead-queued', org_id: ORG, client_id: 'client-queued', status: 'open' }],
    } })
    const twiml = await (await send('1', OWNER)).text()
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
    expect(twiml).toContain('<Message>Nothing to stop. No lead alert has gone out yet.</Message>')
    expect(spoken(twiml)).not.toMatch(/[-\u2013\u2014]/)
  })

  it('tells the owner when the takeover fails', async () => {
    const { state, send } = office({ party: 'owner', tables: alerts, rpc: { fh_owner_takeover_internal: () => { throw new Error('boom') } } })
    const twiml = await (await send('1', OWNER)).text()
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toHaveLength(1)
    expect(twiml).toContain('<Message>That did not go through. Open the lead in Fieldhorse to take it over.</Message>')
    expect(spoken(twiml)).not.toMatch(/[-\u2013\u2014]/)
    expect(inserts(state, 'fh_messages')).toEqual([])
  })

  it('takes over only a new lead alert from the last day whose lead is still open', async () => {
    const tables = {
      ...alerts,
      fh_owner_alerts: [
        { id: 'alert-lead', org_id: ORG, client_id: 'client-new', kind: 'new_lead', outbox_id: 'box-1', created_at: ago(600) },
        // Newer, sent, about a client, but not a new lead alert.
        { id: 'alert-draft', org_id: ORG, client_id: 'client-old', kind: 'ai_draft', outbox_id: 'box-2', created_at: ago(30) },
        { id: 'alert-text', org_id: ORG, client_id: 'client-old', kind: 'text', outbox_id: 'box-4', created_at: ago(20) },
        // A new lead alert whose lead was already quoted or lost.
        { id: 'alert-closed', org_id: ORG, client_id: 'client-closed', kind: 'new_lead', outbox_id: 'box-5', created_at: ago(10) },
      ],
      fh_outbox: [{ id: 'box-1', org_id: ORG, status: 'done' }, { id: 'box-2', org_id: ORG, status: 'done' }, { id: 'box-4', org_id: ORG, status: 'done' }, { id: 'box-5', org_id: ORG, status: 'done' }],
      fh_leads: [{ id: 'lead-new', org_id: ORG, client_id: 'client-new', status: 'open' }, { id: 'lead-closed', org_id: ORG, client_id: 'client-closed', status: 'quoted' }],
    }
    const { state, send } = office({ party: 'owner', tables })
    await send('1', OWNER)
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([{ p_org_id: ORG, p_client_id: 'client-new', p_source: 'owner_reply' }])

    // A day later, that alert is too old to act on.
    const stale = office({ party: 'owner', tables: { ...tables, fh_owner_alerts: [{ ...tables.fh_owner_alerts[0], created_at: ago(24 * 60 + 5) }] } })
    const twiml = await (await stale.send('1', OWNER)).text()
    expect(rpcCalls(stale.state, 'fh_owner_takeover_internal')).toEqual([])
    expect(twiml).toContain('<Message>Nothing to stop. No lead alert has gone out yet.</Message>')
  })

  it('reply 1 works from the alert phone even when the known party lookup fails', async () => {
    const { state, send } = office({ party: () => { throw new Error('function fh_known_party does not exist') }, tables: alerts })
    const twiml = await (await send('1', OWNER)).text()
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([{ p_org_id: ORG, p_client_id: 'client-new', p_source: 'owner_reply' }])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
    expect(twiml).toContain('That lead is yours.')
  })

  it.each([
    ['a manager phone fh_known_party calls owner', (a: any) => (a.p_phone === '+16155550144' ? 'owner' : null), '+16155550144', undefined],
    ['the phone the office line rings, when the alert phone is another phone', () => null, OWNER, [{ org_id: ORG, owner_alert_phone: '+16155550144' }]],
  ])('reply 1 from %s takes nothing over and stores nothing', async (_label, party, from, settings) => {
    const { state, send } = office({ party, tables: { ...alerts, ...(settings ? { fh_org_settings: settings } : {}) } })
    const response = await send('1', from)
    expect(await response.text()).toBe(EMPTY)
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
  })

  it('the phone the office line rings is the owner without asking fh_known_party', async () => {
    const { state, send } = office({ party: null, tables: { ...alerts, fh_org_settings: [{ org_id: ORG, owner_alert_phone: '+16155550144' }] } })
    expect(await (await send('hello', OWNER)).text()).toBe(EMPTY)
    expect(rpcCalls(state, 'fh_known_party')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
  })

  it.each(['STOP', 'stop.', 'Unsubscribe'])('owner %j keeps alerts from failing and tells the owner in the app', async (body) => {
    const { state, send } = office({ party: 'owner', tables: alerts })
    expect(await (await send(body, OWNER)).text()).toBe(EMPTY)
    // fh_owner_alert finds 629 opted out and queues nothing, instead of texting a phone the carrier now blocks.
    expect(state.tables.fh_opt_out_phones).toEqual([expect.objectContaining({ org_id: ORG, phone_e164: OWNER, restarted_at: null })])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([{
      p_org_id: ORG, p_kind: 'escalation', p_title: 'Owner alerts are off',
      p_body: '(629) 401 9356 is opted out of office line texts, so alerts cannot reach it. Text START to the office line from that phone to turn them back on.',
      p_link: null, p_to: 'owners',
    }])
    // Never a client, a consent row or a customer message.
    expect(rpcCalls(state, 'fh_consent_set')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
  })

  it.each(['stop sending me test alerts', 'Please stop', 'Stop texting me these', 'opt me out of the test'])('owner %j is a sentence, not an opt out: alerts stay on', async (body) => {
    const { state, send } = office({ party: 'owner', tables: alerts })
    expect(await (await send(body, OWNER)).text()).toBe(EMPTY)
    expect(state.tables.fh_opt_out_phones).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    expect(rpcCalls(state, 'fh_consent_set')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
  })

  it('owner START turns alerts back on, and a later STOP turns them off again', async () => {
    const optedOut = { org_id: ORG, phone_e164: OWNER, created_at: ago(600), restarted_at: null }
    const other = { org_id: 'org-other', phone_e164: OWNER, created_at: ago(600), restarted_at: null }
    const { state, send } = office({ party: 'owner', tables: { fh_opt_out_phones: [optedOut, other] } })
    expect(await (await send('START', OWNER)).text()).toBe(EMPTY)
    expect(state.tables.fh_opt_out_phones[0].restarted_at).toEqual(expect.any(String))
    // Another company's opt out is that company's.
    expect(state.tables.fh_opt_out_phones[1].restarted_at).toBe(null)
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    expect(rpcCalls(state, 'fh_consent_set')).toEqual([])
    await send('STOP', OWNER, 'SM-test-2')
    expect(state.tables.fh_opt_out_phones).toHaveLength(2)
    expect(state.tables.fh_opt_out_phones[0]).toMatchObject({ phone_e164: OWNER, restarted_at: null, created_at: optedOut.created_at })
    expect(inserts(state, 'fh_messages')).toEqual([])
  })

  it('owner STOP still tells the owner in the app when the opt out cannot be saved', async () => {
    const { state, send } = office({ party: 'owner' })
    state.failWrites = { fh_opt_out_phones: 'permission denied' }
    expect(await (await send('STOP', OWNER)).text()).toBe(EMPTY)
    expect(rpcCalls(state, 'fh_notify_org').map((c) => c.p_title)).toEqual(['Owner alerts are off'])
  })

  it.each(['hello', '2', '11', 'Help', ''])('owner other text %j is ignored', async (body) => {
    const { state, send } = office({ party: 'owner', tables: alerts })
    const response = await send(body, OWNER)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(EMPTY)
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(rpcCalls(state, 'fh_consent_set')).toEqual([])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
    expect(state.tables.fh_opt_out_phones).toEqual([])
    expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
  })
})

// The owner rules (owner texts never stored, reply 1, owner STOP) are for a
// company that set an owner alert phone, as Parker does in Task 10. Without
// one, an owner, admin or manager text is a normal inbound text, as before.
describe('a company with no owner alert phone', () => {
  const MANAGER = '+16155550144'
  // fh_known_party knows both as owner, admin or manager profile phones.
  const managerIsOwner = (a: any) => (a.p_phone === MANAGER || a.p_phone === OWNER ? 'owner' : null)
  const noAlertPhone = [
    ['no settings row', []],
    ['no alert phone', [{ org_id: ORG, owner_alert_phone: null }, { org_id: 'org-other', owner_alert_phone: OWNER }]],
  ] as const

  describe.each(noAlertPhone)('(%s)', (_label, settings) => {
    it.each([
      ['a manager phone fh_known_party calls owner', MANAGER, 'hello'],
      ['a manager phone fh_known_party calls owner', MANAGER, '1'],
      ['the phone the office line rings, an owner profile phone', OWNER, 'hello'],
      ['the phone the office line rings, an owner profile phone', OWNER, '1'],
    ])('a text from %s at %s saying %j is stored as a normal inbound text', async (_who, from, body) => {
      const { state, send } = office({ party: managerIsOwner, tables: { fh_org_settings: [...settings] } })
      expect(await (await send(body, from)).text()).toBe(EMPTY)
      expect(rpcCalls(state, 'fh_resolve_client_locked').map((c) => c.p_phone)).toEqual([from])
      expect(state.tables.fh_messages).toHaveLength(1)
      expect(state.tables.fh_messages[0]).toMatchObject({ client_id: 'client-1', direction: 'inbound', body, from_address: from })
      // Not a lead, not an owner alert, not an owner command.
      expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
      expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
      expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
      expect(rpcCalls(state, 'fh_automation_tick')).toHaveLength(1)
    })

    it('their STOP opts their client out as before, with no owner opt out', async () => {
      const { state, send } = office({ party: managerIsOwner, tables: { fh_org_settings: [...settings] } })
      await send('STOP', MANAGER)
      expect(rpcCalls(state, 'fh_consent_set')).toEqual([{ p_org_id: ORG, p_client_id: 'client-1', p_channel: 'sms', p_status: 'opted_out', p_source: 'keyword:STOP' }])
      expect(state.tables.fh_messages).toHaveLength(1)
      expect(state.tables.fh_opt_out_phones).toEqual([])
      expect(rpcCalls(state, 'fh_notify_org')).toEqual([])
    })
  })

  it('when the settings lookup fails, the phone the office line rings is still the owner', async () => {
    const { state, send } = office({ party: null })
    state.failReads = { fh_org_settings: 'permission denied' }
    expect(await (await send('hello', OWNER)).text()).toBe(EMPTY)
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([])
    expect(inserts(state, 'fh_messages')).toEqual([])
  })
})

describe('office line texts from everyone else', () => {
  // speed_to_lead turned on: its new lead alert tells the owner.
  const speedToLeadOn = { fh_workflows: [{ id: 'wf-stl', org_id: ORG, key: 'speed_to_lead', status: 'active' }] }

  it('unknown sender becomes an office line lead', async () => {
    const { state, send } = office({ party: null, tables: speedToLeadOn })
    const response = await send('Need a quote on a privacy fence', STRANGER, 'SM-fence-1')
    // Looked up under the capture lock, so a call or a capture at the same moment finds the same client.
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toEqual([{
      p_org_id: ORG, p_phone: STRANGER, p_email: null, p_name: null, p_address: null, p_source: 'inbound_sms',
    }])
    expect(rpcCalls(state, 'fh_resolve_client')).toEqual([])
    // A stranger is a lead, and the lead alert tells the owner; no text alert as well.
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(EMPTY)
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(state.tables.fh_messages[0]).toMatchObject({ client_id: 'client-1', direction: 'inbound', body: 'Need a quote on a privacy fence', dedupe_key: 'twilio:SM-fence-1' })
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([{
      p_org_id: ORG, p_via: 'office_line', p_name: null, p_phone: STRANGER, p_email: null, p_address: null,
      p_message: 'Need a quote on a privacy fence', p_attribution: {}, p_dedupe_key: 'twilio:SM-fence-1:lead',
      p_sms_consent: false, p_data: { message_sid: 'SM-fence-1' },
    }])
    const stored = position(state, (l) => l.op === 'insert' && l.table === 'fh_messages')
    const captured = position(state, (l) => l.op === 'rpc' && l.fn === 'fh_lead_capture')
    const ticked = position(state, (l) => l.op === 'rpc' && l.fn === 'fh_automation_tick')
    expect(stored).toBeGreaterThan(-1)
    expect(captured).toBeGreaterThan(stored)
    expect(ticked).toBeGreaterThan(captured)
  })

  it.each([
    ['speed_to_lead is not set up', {}],
    ['speed_to_lead is paused', { fh_workflows: [{ id: 'wf-stl', org_id: ORG, key: 'speed_to_lead', status: 'paused' }] }],
    ['only another company has speed_to_lead on', { fh_workflows: [{ id: 'wf-x', org_id: 'org-other', key: 'speed_to_lead', status: 'active' }] }],
  ])('while %s, a stranger whose text opens a lead alerts the owner directly', async (_why, tables) => {
    const { state, send } = office({ party: null, tables })
    await send('Need a quote on a privacy fence', STRANGER, 'SM-fence-2')
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([{
      p_org_id: ORG, p_client_id: 'client-1', p_kind: 'new_lead', p_text: 'New lead: (615) 555 0101. Texted the office line: Need a quote on a privacy fence', p_link: '/inbox/conv-1',
    }])
    const captured = position(state, (l) => l.op === 'rpc' && l.fn === 'fh_lead_capture')
    expect(position(state, (l) => l.op === 'rpc' && l.fn === 'fh_owner_alert')).toBeGreaterThan(captured)
    expect(spokenAlert(state)).not.toMatch(/[-\u2013\u2014]|\bstop\b/i)
  })

  it('when it cannot tell whether speed_to_lead is on, the owner is alerted; a repeated delivery is not', async () => {
    const unsure = office({ party: null, tables: speedToLeadOn })
    unsure.state.failReads = { fh_workflows: 'permission denied' }
    await unsure.send('Need a quote on a privacy fence', STRANGER, 'SM-fence-3')
    expect(rpcCalls(unsure.state, 'fh_owner_alert')).toHaveLength(1)
    const repeat = office({ party: null, rpc: { fh_lead_capture: () => ({ ok: true, duplicate: true }) } })
    await repeat.send('Need a quote on a privacy fence', STRANGER, 'SM-fence-4')
    expect(rpcCalls(repeat.state, 'fh_owner_alert')).toEqual([])
  })

  it('a stranger whose client already has an open lead is not captured twice', async () => {
    const { state, send } = office({ party: null, tables: { fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }] } })
    await send('Me again')
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
  })

  // The agents are working a lead only when lead_qualifier_ai is on and the lead_qualifier agent is active.
  const agentsOn = {
    fh_workflows: [{ id: 'wf-1', org_id: ORG, key: 'lead_qualifier_ai', status: 'active' }],
    fh_agents: [{ id: 'agent-1', org_id: ORG, key: 'lead_qualifier', status: 'active' }],
  }

  it('known client text on an open lead the agents are working is not a new lead and does not alert', async () => {
    const { state, send } = office({ party: 'client', tables: {
      ...agentsOn,
      fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }],
      // speed_to_lead tags a lead agent_lead (Task 10); lead_qualifier_ai answers only those.
      // A tag on another client, or another tag on this one, changes nothing.
      fh_client_tags: [{ client_id: 'client-2', org_id: ORG, tag: 'owner_handling' }, { client_id: 'client-1', org_id: ORG, tag: 'website_lead' },
        { client_id: 'client-1', org_id: ORG, tag: 'agent_lead' }, { client_id: 'client-2', org_id: ORG, tag: 'needs_owner' }],
    } })
    await send('Tuesday works for the call')
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_resolve_client_locked')).toHaveLength(1)
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
  })

  it('a sub texting alerts the owner by the sub name, and is never a lead', async () => {
    const { state, send } = office({ party: 'sub', tables: {
      fh_subs: [{ id: 'sub-other', org_id: 'org-other', name: 'Not Ours', phone: '615.555.0101' }, { id: 'sub-1', org_id: ORG, name: ' Mike Jones ', phone: '(615) 555-0101' }],
    } })
    await send('Running 20 minutes late to the Smith job')
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([{
      p_org_id: ORG, p_client_id: 'client-1', p_kind: 'text', p_text: 'Text from Mike Jones: Running 20 minutes late to the Smith job', p_link: '/inbox/conv-1',
    }])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    // The alert goes after the text is stored, and the tick sends it.
    const stored = position(state, (l) => l.op === 'insert' && l.table === 'fh_messages')
    const alerted = position(state, (l) => l.op === 'rpc' && l.fn === 'fh_owner_alert')
    expect(alerted).toBeGreaterThan(stored)
    expect(position(state, (l) => l.op === 'rpc' && l.fn === 'fh_automation_tick')).toBeGreaterThan(alerted)
  })

  it('a sub only in the sub directory is named from it', async () => {
    const { state, send } = office({ party: 'sub', tables: { fh_sub_profiles: [{ id: 'sp-1', org_id: ORG, name: 'Ace Concrete', phone: '6155550101' }] } })
    await send('Pour moved to Friday')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => c.p_text)).toEqual(['Text from Ace Concrete: Pour moved to Friday'])
  })

  it('a partner is named by the client name, or by the number with no dash', async () => {
    const named = office({ party: 'partner', tables: { fh_clients: [{ id: 'client-1', org_id: ORG, name: 'Peyton Hale' }] } })
    await named.send('Panel is in')
    expect(rpcCalls(named.state, 'fh_owner_alert').map((c) => c.p_text)).toEqual(['Text from Peyton Hale: Panel is in'])
    const bare = office({ party: 'partner' })
    await bare.send('Panel is in')
    expect(rpcCalls(bare.state, 'fh_owner_alert').map((c) => c.p_text)).toEqual(['Text from (615) 555 0101: Panel is in'])
  })

  it('a returning client with no open lead is not a new lead; the owner gets the text with their name', async () => {
    // Spec section 5: a texter who matches an existing client skips the lead flow and the owner is alerted with their name.
    const long = 'We loved the deck you built last spring. '.repeat(6)
    const { state, send } = office({ party: 'client', tables: {
      fh_clients: [{ id: 'client-1', org_id: ORG, name: 'Dana Fields' }],
      fh_leads: [{ id: 'lead-old', org_id: ORG, client_id: 'client-1', status: 'quoted' }, { id: 'lead-x', org_id: ORG, client_id: 'client-2', status: 'open' }],
    } })
    await send(long)
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([{
      p_org_id: ORG, p_client_id: 'client-1', p_kind: 'text', p_text: `Text from Dana Fields: ${long.slice(0, 160)}`, p_link: '/inbox/conv-1',
    }])
    // The whole text is still in the inbox.
    expect(state.tables.fh_messages[0].body).toBe(long.trim())
  })

  // Task 10: lead_qualifier_ai answers only a client tagged agent_lead (speed_to_lead tags every lead it
  // takes on) and never one tagged owner_handling, active_client or needs_owner. Any other client with an
  // open lead (a Thumbtack or Jobber lead from before go live, an escalation waiting on the owner, a current
  // client) would hear from nobody, so the owner gets the text.
  it.each([
    ['an open lead the agents never took on (from before go live)', ['website_lead']],
    ['an escalation waiting on the owner', ['agent_lead', 'needs_owner']],
    ['the current client tag', ['agent_lead', 'active_client']],
  ])('a client with %s gets their texts to the owner', async (_why, tags) => {
    const { state, send } = office({ party: 'client', tables: {
      fh_clients: [{ id: 'client-1', org_id: ORG, name: 'Dana Fields' }],
      fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }],
      fh_client_tags: tags.map((tag) => ({ client_id: 'client-1', org_id: ORG, tag })),
    } })
    await send('Still interested in that fence')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => [c.p_client_id, c.p_kind, c.p_text]))
      .toEqual([['client-1', 'text', 'Text from Dana Fields: Still interested in that fence']])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
  })

  it.each([
    ['lead_qualifier_ai is paused', { ...agentsOn, fh_workflows: [{ id: 'wf-1', org_id: ORG, key: 'lead_qualifier_ai', status: 'paused' }] }],
    ['the lead_qualifier agent is paused', { ...agentsOn, fh_agents: [{ id: 'agent-1', org_id: ORG, key: 'lead_qualifier', status: 'paused' }] }],
    ['only another company has them on', {
      fh_workflows: [{ id: 'wf-2', org_id: 'org-other', key: 'lead_qualifier_ai', status: 'active' }],
      fh_agents: [{ id: 'agent-2', org_id: 'org-other', key: 'lead_qualifier', status: 'active' }],
    }],
  ])('an agent lead texting while %s reaches the owner', async (_why, tables) => {
    const { state, send } = office({ party: 'client', tables: {
      ...tables,
      fh_clients: [{ id: 'client-1', org_id: ORG, name: 'Dana Fields' }],
      fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }],
      fh_client_tags: [{ client_id: 'client-1', org_id: ORG, tag: 'agent_lead' }],
    } })
    await send('Is Thursday still good?')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => c.p_text)).toEqual(['Text from Dana Fields: Is Thursday still good?'])
  })

  it('an agent lead texting when the workflow cannot be read reaches the owner', async () => {
    const { state, send } = office({ party: 'client', tables: {
      ...agentsOn,
      fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }],
      fh_client_tags: [{ client_id: 'client-1', org_id: ORG, tag: 'agent_lead' }],
    } })
    state.failReads = { fh_workflows: 'permission denied' }
    await send('Did you get my photos?')
    expect(rpcCalls(state, 'fh_owner_alert')).toHaveLength(1)
  })

  it('a client whose open lead the owner took over gets their texts to the owner', async () => {
    const { state, send } = office({ party: 'client', tables: {
      fh_clients: [{ id: 'client-1', org_id: ORG, name: 'Dana Fields' }],
      fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }],
      fh_client_tags: [{ client_id: 'client-1', org_id: ORG, tag: 'owner_handling' }],
    } })
    await send('Can you come Thursday instead?')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => [c.p_client_id, c.p_kind, c.p_text, c.p_link]))
      .toEqual([['client-1', 'text', 'Text from Dana Fields: Can you come Thursday instead?', '/inbox/conv-1']])
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
  })

  it('a picture with no words still reaches the owner', async () => {
    const { state, send } = office({ party: 'sub' })
    await send('')
    expect(rpcCalls(state, 'fh_owner_alert').map((c) => c.p_text)).toEqual(['Text from (615) 555 0101: Sent a picture or an empty text.'])
  })

  it('alerts the owner when it cannot tell whether the open lead was taken over', async () => {
    const { state, send } = office({ party: 'client', tables: { fh_leads: [{ id: 'lead-1', org_id: ORG, client_id: 'client-1', status: 'open' }] } })
    state.failReads = { fh_client_tags: 'permission denied' }
    await send('Did you get my photos?')
    expect(rpcCalls(state, 'fh_owner_alert')).toHaveLength(1)
  })

  it.each(['STOP', 'HELP', 'START'])('a known party sending %s gets the keyword handling and no alert', async (body) => {
    const { state, send } = office({ party: 'sub' })
    await send(body)
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
  })

  it('an owner alert that fails never loses the text', async () => {
    const { state, send } = office({ party: 'sub', rpc: { fh_owner_alert: () => { throw new Error('boom') } } })
    const response = await send('On site')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(EMPTY)
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_automation_tick')).toHaveLength(1)
  })

  it('STOP still opts out, and a keyword never opens a lead', async () => {
    const { state, send } = office({ party: null })
    const response = await send('STOP')
    expect(response.status).toBe(200)
    expect(rpcCalls(state, 'fh_consent_set')).toEqual([{ p_org_id: ORG, p_client_id: 'client-1', p_channel: 'sms', p_status: 'opted_out', p_source: 'keyword:STOP' }])
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    for (const body of ['START', 'HELP']) {
      const other = office({ party: null })
      await other.send(body)
      expect(rpcCalls(other.state, 'fh_lead_capture')).toEqual([])
    }
  })

  it('HELP names the office line that was texted, written with no dash', async () => {
    const { state, send } = office({ party: null })
    const reply = spoken(await (await send('help')).text())
    // The number the person texted, not the company phone on file (+16155550100).
    expect(reply).toBe('Parker Construction Co.: reply STOP to opt out, START to opt back in. Call (615) 555 0199 for help.')
    expect(reply).not.toMatch(/[-\u2013\u2014]/)
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([])
  })

  it('keeps the text when the lead capture fails', async () => {
    const { state, send } = office({ party: null, rpc: { fh_lead_capture: () => { throw new Error('engine disabled for org') } } })
    const response = await send('Do you build decks?')
    expect(response.status).toBe(200)
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_lead_capture')).toHaveLength(1)
    expect(rpcCalls(state, 'fh_automation_tick')).toHaveLength(1)
  })

  it('stores the text and alerts the owner with it, with no lead or owner command, when the known party lookup fails', async () => {
    const { state, send } = office({ party: () => { throw new Error('function fh_known_party does not exist') }, tables: {
      fh_owner_alerts: [{ id: 'alert-2', org_id: ORG, client_id: 'client-new', kind: 'new_lead', outbox_id: 'box-2', created_at: ago(30) }],
      fh_outbox: [{ id: 'box-2', org_id: ORG, status: 'done' }],
      fh_leads: [{ id: 'lead-new', org_id: ORG, client_id: 'client-new', status: 'open' }],
    } })
    const response = await send('1')
    expect(response.status).toBe(200)
    expect(state.tables.fh_messages).toHaveLength(1)
    expect(rpcCalls(state, 'fh_lead_capture')).toEqual([])
    expect(rpcCalls(state, 'fh_owner_takeover_internal')).toEqual([])
    // Nothing slips: the owner sees it.
    expect(rpcCalls(state, 'fh_owner_alert')).toEqual([{
      p_org_id: ORG, p_client_id: 'client-1', p_kind: 'text', p_text: 'Text from (615) 555 0101: 1', p_link: '/inbox/conv-1',
    }])
  })
})
