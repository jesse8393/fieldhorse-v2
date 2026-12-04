import { describe, expect, it, vi } from 'vitest'
import { edgeRuntime } from './edgeRuntimeTestUtils'

const row = { id: 'outbox', org_id: 'company', client_id: 'client', message_id: 'message', agent_run_id: 'run', payload: {}, attempts: 1 }
const inbound = (body: string, day: number) => ({ channel: 'sms', direction: 'inbound', body, created_at: `2026-10-${day}T12:00:00Z` })

// The worker reads the clock through its own Date, so agent runs see a fixed
// moment: Wednesday December 2 2026, noon Central (18:00 UTC).
const NOW = Date.parse('2026-12-02T18:00:00Z')
class FixedDate extends Date {
  constructor(...args: any[]) { super(...((args.length ? args : [NOW]) as [number])) }
  static now() { return NOW }
}
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const agentText = (minutes: number) => ({ channel: 'sms', direction: 'outbound', sent_by_kind: 'agent', created_at: minutesAgo(minutes) })
const clientText = (minutes: number) => ({ channel: 'sms', direction: 'inbound', sent_by_kind: null, created_at: minutesAgo(minutes) })
// fh_booking_slots returns timestamptz values the way jsonb prints them.
const slotAt = (iso: string) => ({ start: iso.replace('.000Z', '+00:00'), end: iso, label: 'from the database' })
const slotList = (...isos: string[]) => ({ timezone: 'America/Chicago', slots: isos.map(slotAt) })
const callSlots = slotList('2026-12-03T15:00:00.000Z', '2026-12-03T15:30:00.000Z', '2026-12-03T16:00:00.000Z', '2026-12-03T16:30:00.000Z', '2026-12-03T17:00:00.000Z', '2026-12-03T17:30:00.000Z', '2026-12-03T18:00:00.000Z', '2026-12-03T18:30:00.000Z')
const visitSlots = slotList('2026-12-04T14:00:00.000Z', '2026-12-10T14:00:00.000Z')
// fh_appointments rows as the worker selects them, with the booking type embedded.
const appointment = (key: string, start: string, more: Record<string, unknown> = {}) => ({
  start_at: start, status: 'booked', call_outcome: null, fh_booking_types: { key, name: key === 'phone_call' ? 'Phone call with a Parker representative' : 'Free Estimate Visit' }, ...more
})
// The phone call happened and the owner tapped "book a visit".
const callSaysVisit = appointment('phone_call', '2026-12-01T16:00:00+00:00', { call_outcome: 'book_visit' })
const PRICE_LINE = 'Every project is different, so pricing gets covered on your call with a Parker representative.'
const propose = (body: string) => ({ type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body } })

type AgentOptions = {
  history?: any[]; historyError?: boolean; countError?: boolean; escalation?: boolean; run?: Record<string, unknown>; content?: any[]
  agent?: Record<string, unknown>; guardrails?: Record<string, unknown>; ctx?: Record<string, any>
  // Every message of the client outside the conversation history query, any day.
  messages?: any[]; tags?: string[]; tagsError?: boolean
  owners?: { user_id: string; full_name: string | null }[]; ownersError?: boolean
  slots?: Record<string, unknown>; appointments?: any[]; appointmentsError?: boolean
  inWindow?: boolean | (() => boolean); nextWindow?: string | null
  // Other runs of the company's agents for this client, as fh_agent_runs rows.
  otherRuns?: any[]; knownParty?: string | null
  // Earlier runs looked up by id (the run behind one of our texts), and a failed lookup.
  priorRuns?: Record<string, any>; priorRunsError?: boolean
  // fh_org_settings.owner_alert_phone of the company (alerts link to Waits for you only where it is set).
  ownerAlertPhone?: string | null; settingsError?: boolean
  // fh_agent_run_approve: return an error message to refuse, after any change it makes to the run.
  approve?: (state: { status: string }) => string | void
  // Runs while the model works, as another worker or the owner would.
  duringModel?: (state: { status: string }) => void
}
// Columns every fixture row shares; the fixture holds one company's one client.
const SCOPE = new Set(['org_id', 'client_id', 'conversation_id'])
function matches(row: any, [op, column, value]: [string, string, any]) {
  if (SCOPE.has(column)) return true
  const have = row[column]
  const time = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : v) as any
  switch (op) {
    case 'eq': case 'is': return have === value
    case 'neq': return have !== value
    case 'in': return (value as unknown[]).includes(have)
    case 'gte': return time(have) >= time(value)
    case 'lte': return time(have) <= time(value)
    case 'gt': return time(have) > time(value)
    case 'lt': return time(have) < time(value)
    default: throw new Error(`fixture has no ${op} filter`)
  }
}
/** The rows a query selects: its filters, then its order and limit. */
function select(rows: any[], q: any) {
  let out = rows.filter((r) => q.conds.every((c: [string, string, any]) => matches(r, c)))
  if (q.order) {
    const [column, ascending] = q.order
    out = [...out].sort((a, b) => (Date.parse(a[column]) - Date.parse(b[column])) * (ascending ? 1 : -1))
  }
  return q.limit == null ? out : out.slice(0, q.limit)
}
function agentFixture(options: AgentOptions = {}) {
  const run = { id: 'run', org_id: 'company', client_id: 'client', agent_id: 'agent', status: 'pending', mode: 'auto', ...options.run }
  const state = { status: run.status as string }
  const ctx = options.ctx ?? {
    client: { id: 'client', name: 'Mary Smith', phone: '+16155550100', email: 'mary@example.test', address: '12 Main St, Murfreesboro', tags: [] },
    job: {},
    lead: { id: 'lead-1', title: 'Back deck repair', notes: 'Soft boards near the steps', source: 'website', status: 'open', created_at: '2026-12-02T15:00:00Z' },
    company: { name: 'Parker Construction Co.', public_key: 'pk_parker', timezone: 'America/Chicago' }
  }
  if (options.knownParty !== undefined) ctx.client = { ...ctx.client, known_party: options.knownParty }
  const owners = options.owners ?? [{ user_id: 'owner-user', full_name: 'Jesse Parker' }]
  const rpc = vi.fn(async (fn: string, args: any) => {
    if (fn === 'fh_client_ctx') return { data: ctx, error: null }
    if (fn === 'fh_booking_slots') return { data: options.slots?.[args.p_type_key] ?? { timezone: 'America/Chicago', slots: [] }, error: null }
    if (fn === 'fh_book_appointment') return { data: { ok: true, appointment_id: 'appointment' }, error: null }
    if (fn === 'fh_in_send_window') return { data: typeof options.inWindow === 'function' ? options.inWindow() : options.inWindow ?? true, error: null }
    if (fn === 'fh_next_send_window_start') return { data: options.nextWindow === undefined ? '2026-12-03T14:00:00+00:00' : options.nextWindow, error: null }
    if (fn === 'fh_agent_run_approve') {
      if (state.status !== 'proposed') return { data: null, error: { message: `agent run is ${state.status}` } }
      const refused = options.approve?.(state)
      if (refused) return { data: null, error: { message: refused } }
      state.status = 'executed'
      return { data: 'message', error: null }
    }
    return { data: 'fixture', error: null }
  })
  const writes: any[] = []
  const queries: any[] = []
  const fail = { data: null, error: { message: 'unavailable' } }
  const respond = (q: any) => {
    if (q.table === 'fh_agent_runs') {
      if (!q.patch && q.conds.some(([op, column]: [string, string]) => op === 'neq' && column === 'id')) return { data: select(options.otherRuns ?? [], q), error: null }
      if (!q.patch && 'id' in q.filters && q.filters.id !== run.id && q.filters.id !== row.agent_run_id) return options.priorRunsError ? fail : { data: options.priorRuns?.[q.filters.id as string] ?? null, error: null }
      if (!q.patch) return { data: { ...run, status: state.status }, error: null }
      // An update names the status it expects; a run that moved on matches no row.
      if ('status' in q.filters && q.filters.status !== state.status) return { data: null, error: null }
      writes.push(q.patch)
      if (q.patch.status) state.status = q.patch.status
      return { data: { id: 'run' }, error: null }
    }
    if (q.table === 'fh_agents') return { data: { id: 'agent', status: 'active', name: 'Fixture', autonomy: 'auto', tools: [], guardrails: { escalate_keywords: ['lawyer'], max_messages_per_client_per_day: 3, business_hours_only: true, ...options.guardrails }, ...options.agent }, error: null }
    if (q.table === 'fh_messages') {
      if (q.columns.includes('body')) return options.historyError ? fail : { data: options.history ?? [inbound('hello', 31)], error: null }
      if (options.countError) return q.head ? { count: null, ...fail } : fail
      const rows = select(options.messages ?? [], q)
      return q.head ? { count: rows.length, error: null } : { data: rows, error: null }
    }
    if (q.table === 'fh_appointments') return options.appointmentsError ? fail : { data: select(options.appointments ?? [], q), error: null }
    if (q.table === 'fh_client_tags') return options.tagsError ? fail : { data: (options.tags ?? []).filter((t) => !('tag' in q.filters) || t === q.filters.tag).map((tag) => ({ tag })), error: null }
    if (q.table === 'org_members') return options.ownersError ? fail : { data: owners.map(({ user_id }) => ({ user_id })), error: null }
    if (q.table === 'profiles') return { data: owners, error: null }
    if (q.table === 'fh_org_settings') return options.settingsError ? fail : { data: options.ownerAlertPhone === undefined ? null : { owner_alert_phone: options.ownerAlertPhone }, error: null }
    return { data: null, error: null }
  }
  const from = (table: string) => {
    const q: any = { table, columns: '', head: false, filters: {} as Record<string, unknown>, conds: [] as any[], order: null, limit: null, patch: undefined }
    queries.push(q)
    const cond = (op: string) => (column: string, value: unknown) => {
      q.conds.push([op, column, value])
      if (op === 'eq' || op === 'in' || op === 'is') q.filters[column] = value
      return query
    }
    const query: any = {
      select: (columns: string, opts: any) => { q.columns = columns; q.head = !!opts?.head; return query },
      update: (value: any) => { q.patch = value; return query },
      eq: cond('eq'), in: cond('in'), is: cond('is'), neq: cond('neq'), gte: cond('gte'), lte: cond('lte'), gt: cond('gt'), lt: cond('lt'),
      order: (column: string, opts: any) => { q.order = [column, opts?.ascending !== false]; return query },
      limit: (n: number) => { q.limit = n; return query },
      single: () => query, maybeSingle: () => query,
      then: (resolve: any, reject: any) => Promise.resolve().then(() => respond(q)).then(resolve, reject)
    }
    return query
  }
  const content: any[] = options.content ?? [{ type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body: 'A draft reply' } }]
  if (options.escalation) content.push({ type: 'tool_use', name: 'escalate', input: { summary: 'Owner review required' } } as any)
  const fetch = vi.fn(async (_url: string, _init: any) => {
    options.duringModel?.(state)
    return new Response(JSON.stringify({ content }), { status: 200 })
  })
  const runtime = edgeRuntime({ ANTHROPIC_API_KEY: 'fixture' }, { fetch, Date: FixedDate })
  const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
  const calls = (name: string) => rpc.mock.calls.filter(([fn]) => fn === name).map(([, args]) => args)
  const request = () => JSON.parse(fetch.mock.calls[0][1].body)
  const prompt = (): string => request().messages[0].content
  const proposed = () => writes.find((w) => w.status === 'proposed')
  return { worker, db: { from, rpc }, rpc, fetch, writes, queries, state, calls, request, prompt, proposed }
}

describe('automation worker guardrails', () => {
  it('checks the most recent client message without reversing the original history', async () => {
    const history = [inbound('Please speak to my lawyer', 31), inbound('Hello', 30)]
    const fixture = agentFixture({ history })
    const result = await fixture.worker.runAgent(fixture.db, row)
    expect(result.result).toEqual({ status: 'escalated', reason: 'escalation keyword in a client message' })
    expect(history[0].body).toContain('lawyer')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  describe('escalation keywords', () => {
    const keywords = { guardrails: { escalate_keywords: ['lawyer', 'attorney', 'refund', 'sue', 'complaint', 'bbb', 'insurance', 'claim', 'adjuster'] } }
    const ours = (day: number, status = 'sent') => ({ channel: 'sms', direction: 'outbound', sent_by_kind: 'agent', body: 'Thanks for the details.', status, created_at: `2026-10-${day}T12:00:00Z` })
    const escalated = { status: 'escalated', reason: 'escalation keyword in a client message' }

    // Fails closed: whatever the model returned, a keyword in what the client said goes to the owner as an
    // escalation (run proposed, the escalation notice, the needs_owner tag), never no_action or a held draft alone.
    it('a keyword escalates whatever the model returned: no_action, words with no tool, a draft, or a draft with escalate', async () => {
      const cases: [string, any[], string][] = [
        ['no_action', [{ type: 'tool_use', name: 'no_action', input: { reason: 'Nothing to add.' } }], ''],
        ['text only', [{ type: 'text', text: 'I can help with that.' }], ''],
        ['draft', [propose('Happy to help with that.')], 'Happy to help with that.'],
        ['draft and escalate', [propose('Sorry to hear that.'), { type: 'tool_use', name: 'escalate', input: { summary: 'They mention a lawyer.' } }], 'Sorry to hear that.'],
      ]
      for (const [why, content, draft] of cases) {
        const f = agentFixture({ ...keywords, history: [inbound('My lawyer will call you', 31)], content })
        expect((await f.worker.runAgent(f.db, row)).result, why).toEqual(escalated)
        expect(f.proposed(), why).toMatchObject({ status: 'proposed', error: 'escalation keyword in a client message' })
        expect(f.proposed().proposal.body ?? '', why).toBe(draft)
        expect(f.proposed().proposal.actions, why).toContainEqual({ type: 'add_tag', tag: 'needs_owner' })
        const notices = f.calls('fh_notify_org')
        expect(notices.map((n: any) => n.p_kind), why).toEqual(['escalation'])
        expect(notices[0].p_body, why).toBe(why === 'draft and escalate' ? 'They mention a lawyer.'
          : 'They mentioned something that needs you, like a lawyer, insurance, a refund or a complaint.')
        expect(f.calls('fh_tag_add'), why).toEqual([{ p_org_id: 'company', p_client_id: 'client', p_tag: 'needs_owner', p_source: 'agent', p_user: null }])
        expect(f.calls('fh_agent_run_approve'), why).toHaveLength(0)
      }
    })

    it('match whole words, so "roof issue" is not "sue"', async () => {
      for (const body of ['I have a roof issue by the chimney.', 'Pursue whatever fits the budget.', 'The claimant next door recommended you.', 'Is the tissue box fence a thing?']) {
        const f = agentFixture({ ...keywords, history: [inbound(body, 31)] })
        expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      }
    })

    it('match in any case, plural or past tense, and through invisible characters', async () => {
      for (const body of ['Talk to my LAWYER.', 'My lawyers will call.', 'We filed claims last year.', 'They sued the last guy.', 'Is this an insurance job?', 'I will call the BBB.', 'law\u200byer']) {
        const f = agentFixture({ ...keywords, history: [inbound(body, 31)] })
        expect((await f.worker.runAgent(f.db, row)).result).toEqual(escalated)
      }
    })

    it('"talk to my lawyer" followed by "hello?" still escalates', async () => {
      const f = agentFixture({ ...keywords, history: [inbound('hello?', 31), inbound('I need to talk to my lawyer', 30)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual(escalated)
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    })

    // History is the 20 newest messages; a full page with no text of ours may hide an older keyword.
    it('fail closed when 20 client messages pass without a text of ours', async () => {
      const page = (n: number, day = 31) => Array.from({ length: n }, (_, i) => inbound(`message ${i}`, day))
      const full = agentFixture({ ...keywords, history: page(20) })
      expect((await full.worker.runAgent(full.db, row)).result).toEqual({ status: 'proposed', reason: 'conversation too long to check' })
      expect(full.calls('fh_agent_run_approve')).toHaveLength(0)
      const short = agentFixture({ ...keywords, history: page(19) })
      expect((await short.worker.runAgent(short.db, row)).result.status).toBe('auto_executed')
      const answered = agentFixture({ ...keywords, history: [...page(5), ours(30), ...page(14, 29)] })
      expect((await answered.worker.runAgent(answered.db, row)).result.status).toBe('auto_executed')
      const flagged = agentFixture({ ...keywords, history: [inbound('I want a refund', 31), ...page(19)] })
      expect((await flagged.worker.runAgent(flagged.db, row)).result).toEqual(escalated)
      const unchecked = agentFixture({ guardrails: { escalate_keywords: [] }, history: page(20) })
      expect((await unchecked.worker.runAgent(unchecked.db, row)).result.status).toBe('auto_executed')
    })

    it('reads every client message back to our last text, and a held text of ours is not one', async () => {
      const held = agentFixture({ ...keywords, history: [inbound('hello?', 31), ours(30, 'held'), inbound('I want a refund', 29)] })
      expect((await held.worker.runAgent(held.db, row)).result).toEqual(escalated)
      const answered = agentFixture({ ...keywords, history: [inbound('hello?', 31), ours(30), inbound('I want a refund', 29)] })
      expect((await answered.worker.runAgent(answered.db, row)).result.status).toBe('auto_executed')
    })
  })

  it('keeps a reply as a draft when the daily limit cannot be verified', async () => {
    const fixture = agentFixture({ countError: true })
    expect((await fixture.worker.runAgent(fixture.db, row)).result.reason).toBe('could not verify daily agent message cap')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  it('does not call the model if conversation history fails to load', async () => {
    const fixture = agentFixture({ historyError: true })
    await expect(fixture.worker.runAgent(fixture.db, row)).rejects.toThrow('conversation lookup failed')
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('requires review when the model escalates alongside a proposed message', async () => {
    const fixture = agentFixture({ escalation: true })
    expect((await fixture.worker.runAgent(fixture.db, row)).result.reason).toBe('agent requested owner review')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
  })

  it('retains the configured automatic path when all guards pass', async () => {
    const fixture = agentFixture()
    expect((await fixture.worker.runAgent(fixture.db, row)).result.status).toBe('auto_executed')
    expect(fixture.rpc.mock.calls.filter(([name]) => name === 'fh_agent_run_approve')).toHaveLength(1)
  })

  // A draft or escalation notice (texted to the owner) opens that run on
  // Waits for you (/waiting/:runId, Task 9) where the company has an owner
  // alert phone, which is where that screen shows (agentsOn); client= rides
  // along so the owner alert trigger still knows the client. Everywhere
  // else, and for a task notice, the client's conversation (dead-ends-7), or
  // the client link when the run has none.
  it('links a draft or an escalation to its waiting item where the owner gets alert texts, and a task to the conversation', async () => {
    const links = (f: ReturnType<typeof agentFixture>) => f.rpc.mock.calls
      .filter((c: any[]) => c[0] === 'fh_notify_org').map((c: any[]) => [c[1]?.p_kind, c[1]?.p_link])
    const parker = { ownerAlertPhone: '+16294019356' }
    const draft = agentFixture({ ...parker, run: { conversation_id: 'conv-1', mode: 'draft' } })
    await draft.worker.runAgent(draft.db, row)
    expect(links(draft)).toEqual([['ai_draft', '/waiting/run?client=client']])
    expect(draft.queries.find((q) => q.table === 'fh_org_settings')?.filters).toMatchObject({ org_id: 'company' })

    const escalated = agentFixture({
      ...parker,
      run: { conversation_id: 'conv-1' },
      content: [
        { type: 'tool_use', name: 'create_task', input: { text: 'Call back about the price' } },
        { type: 'tool_use', name: 'escalate', input: { summary: 'Price question' } }
      ]
    })
    expect((await escalated.worker.runAgent(escalated.db, row)).result.status).toBe('escalated')
    expect(links(escalated)).toEqual([['task', '/inbox/conv-1'], ['escalation', '/waiting/run?client=client']])

    const loose = agentFixture({
      ...parker,
      run: { id: 'run 2/x', mode: 'draft' },
      content: [
        { type: 'tool_use', name: 'create_task', input: { text: 'Send photos' } },
        { type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body: 'We can help with that.' } }
      ]
    })
    await loose.worker.runAgent(loose.db, row)
    expect(links(loose)).toEqual([['task', '/inbox?client=client'], ['ai_draft', '/waiting/run%202%2Fx?client=client']])
  })

  it('a company with no owner alert phone keeps the conversation link, and so does an unreadable setting', async () => {
    const links = (f: ReturnType<typeof agentFixture>) => f.rpc.mock.calls
      .filter((c: any[]) => c[0] === 'fh_notify_org').map((c: any[]) => [c[1]?.p_kind, c[1]?.p_link])
    for (const options of [{}, { ownerAlertPhone: null }, { ownerAlertPhone: '  ' }, { ownerAlertPhone: '+16294019356', settingsError: true }]) {
      const draft = agentFixture({ ...options, run: { conversation_id: 'conv-1', mode: 'draft' } })
      await draft.worker.runAgent(draft.db, row)
      expect(links(draft)).toEqual([['ai_draft', '/inbox/conv-1']])
      const loose = agentFixture({ ...options, escalation: true, content: [{ type: 'tool_use', name: 'escalate', input: { summary: 'Needs you' } }] })
      await loose.worker.runAgent(loose.db, row)
      expect(links(loose)).toEqual([['escalation', '/inbox?client=client']])
    }
  })

  // The draft notice names the customer, and says "a customer" (the owner's
  // word, docs/design/naming.md) for one with no name on file.
  it('names the customer in a draft notice, or says a customer when there is no name', async () => {
    const titles = (f: ReturnType<typeof agentFixture>) => f.calls('fh_notify_org').filter((c: any) => c.p_kind === 'ai_draft').map((c: any) => c.p_title)
    const named = agentFixture({ run: { mode: 'draft' } })
    await named.worker.runAgent(named.db, row)
    expect(titles(named)).toEqual(['Fixture drafted a reply for Mary Smith'])
    const nameless = agentFixture({
      run: { mode: 'draft' },
      ctx: {
        client: { id: 'client', name: null, phone: '+16155550100', email: null, address: null, tags: [] },
        job: {},
        lead: { id: 'lead-1', title: 'Back deck repair', notes: '', source: 'website', status: 'open', created_at: '2026-12-02T15:00:00Z' },
        company: { name: 'Parker Construction Co.', public_key: 'pk_parker', timezone: 'America/Chicago' }
      }
    })
    await nameless.worker.runAgent(nameless.db, row)
    expect(titles(nameless)).toEqual(['Fixture drafted a reply for a customer'])
  })

  it('rejects a message from another company or customer before provider access', async () => {
    const runtime = edgeRuntime()
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    for (const message of [{ org_id: 'foreign', client_id: 'client' }, { org_id: 'company', client_id: 'other' }]) {
      const query: any = { select: () => query, eq: () => query, single: async () => ({ data: message, error: null }) }
      await expect(worker.loadMessage({ from: () => query }, row)).rejects.toThrow('outbox context')
    }
  })

  // Owner alerts (fh_owner_alert) live only in the outbox: no message row, the
  // text and both numbers in the payload.
  describe('owner alert texts', () => {
    const alert = { ...row, message_id: null, client_id: null, payload: { to: '+16294019356', from: '+16155550199', body: 'New lead: Mary Smith.\nhttps://fieldhorse.app/leads/1', owner_alert: true, alert_kind: 'new_lead' } }
    const twilio = { TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture' }
    function smsFixture(response: { status: number; body: Record<string, unknown> }, env: Record<string, string> = twilio) {
      const fetch = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify(response.body), { status: response.status }))
      const runtime = edgeRuntime(env, { fetch })
      const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
      const tables: string[] = []
      const updates: any[] = []
      const query: any = { update: (value: any) => { updates.push(value); return query }, eq: async () => ({ error: null }) }
      const db = { from: vi.fn((table: string) => { tables.push(table); return query }) }
      return { worker, fetch, db, tables, updates }
    }

    it('sends an owner alert straight from its payload without a message lookup', async () => {
      const f = smsFixture({ status: 201, body: { sid: 'SMfixture', status: 'queued' } })
      const result = await f.worker.sendSms(f.db, alert)
      expect(result.result).toEqual({ provider: 'twilio', provider_message_id: 'SMfixture', provider_status: 'queued', status: 'sent' })
      expect(f.db.from).not.toHaveBeenCalled()
      expect(f.fetch).toHaveBeenCalledTimes(1)
      const [url, init] = f.fetch.mock.calls[0]
      expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACfixture/Messages.json')
      const form = new URLSearchParams(init.body)
      expect(form.get('To')).toBe('+16294019356')
      expect(form.get('From')).toBe('+16155550199')
      expect(form.get('Body')).toBe('New lead: Mary Smith.\nhttps://fieldhorse.app/leads/1')
      expect(form.has('MediaUrl')).toBe(false)
    })

    it('treats Twilio errors on an owner alert as it does for any text', async () => {
      const stopped = smsFixture({ status: 400, body: { code: 21610, message: 'Attempt to send to unsubscribed recipient' } })
      await expect(stopped.worker.sendSms(stopped.db, alert)).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('21610') })
      const busy = smsFixture({ status: 500, body: { code: 20500, message: 'Internal error' } })
      const error = await busy.worker.sendSms(busy.db, alert).catch((e: any) => e)
      expect(error.message).toContain('twilio 500')
      expect(error.retryable).not.toBe(false)
      const noNumber = smsFixture({ status: 201, body: { sid: 'SMx' } })
      await expect(noNumber.worker.sendSms(noNumber.db, { ...alert, payload: { ...alert.payload, to: 'not a phone' } })).rejects.toMatchObject({ retryable: false })
      expect(noNumber.fetch).not.toHaveBeenCalled()
    })

    it('waits for Twilio to be configured without touching any message', async () => {
      const f = smsFixture({ status: 201, body: {} }, {})
      expect(await f.worker.sendSms(f.db, alert)).toEqual({ deferred: true })
      expect(f.tables).toEqual(['fh_outbox'])
      expect(f.fetch).not.toHaveBeenCalled()
    })

    it('fails a text job with no message that is not an owner alert, before any provider access', async () => {
      for (const payload of [{ to: '+16155550100', from: '+16155550199', body: 'Hi' }, { ...alert.payload, owner_alert: 'true' }]) {
        const f = smsFixture({ status: 201, body: { sid: 'SMx' } })
        await expect(f.worker.sendSms(f.db, { ...alert, payload })).rejects.toMatchObject({ retryable: false, message: 'text job has no message' })
        expect(f.fetch).not.toHaveBeenCalled()
        expect(f.db.from).not.toHaveBeenCalled()
      }
    })
  })

  it('rejects unsigned worker requests before creating a service client', async () => {
    const runtime = edgeRuntime()
    const response = await runtime.endpoint('automation-worker')(new Request('https://example.test/worker', { method: 'POST' }))
    expect(response.status).toBe(401)
    expect(runtime.createClient).not.toHaveBeenCalled()
  })
})

describe('agent booking tools', () => {
  const caller = { agent: { tools: ['propose_message', 'escalate', 'book_call'] }, slots: { phone_call: callSlots } }
  const offered = '2026-12-03T15:30:00+00:00'

  it('offers book_call and book_visit only to an agent that lists them', async () => {
    const plain = agentFixture()
    await plain.worker.runAgent(plain.db, row)
    expect(plain.request().tools.map((t: any) => t.name)).not.toContain('book_call')
    expect(plain.request().tools.map((t: any) => t.name)).not.toContain('book_visit')
    expect(plain.calls('fh_booking_slots')).toHaveLength(0)
    expect(plain.prompt()).not.toContain('AVAILABLE CALL TIMES')

    const caller = agentFixture({ agent: { tools: ['propose_message', 'book_call', 'book_visit'] }, slots: { phone_call: callSlots, free_estimate: visitSlots } })
    await caller.worker.runAgent(caller.db, row)
    expect(caller.request().tools.map((t: any) => t.name)).toContain('book_call')
    expect(caller.calls('fh_booking_slots').map((a: any) => [a.p_org_public_key, a.p_type_key])).toEqual([['pk_parker', 'phone_call']])

    const visitor = agentFixture({ agent: { tools: ['propose_message', 'book_call', 'book_visit'] }, slots: { phone_call: callSlots, free_estimate: visitSlots }, appointments: [callSaysVisit] })
    await visitor.worker.runAgent(visitor.db, row)
    expect(visitor.request().tools.map((t: any) => t.name)).toContain('book_visit')
    expect(visitor.calls('fh_booking_slots').map((a: any) => [a.p_org_public_key, a.p_type_key])).toEqual([['pk_parker', 'free_estimate']])
  })

  it('with one morning of times, lists the six earliest in Central time', async () => {
    const f = agentFixture(caller)
    await f.worker.runAgent(f.db, row)
    const prompt = f.prompt()
    const section = prompt.slice(prompt.indexOf('AVAILABLE CALL TIMES'))
    expect(section).toContain('Thu, Dec 3, 9:00 AM')
    expect(section).toContain('Thu, Dec 3, 11:30 AM')
    expect(section).not.toContain('Thu, Dec 3, 12:00 PM')
    expect(section).not.toContain('3:00 PM')
    expect(section).toContain('2026-12-03T15:00:00.000Z')
    expect(section).not.toContain('2026-12-03T18:00:00.000Z')
    expect(prompt).not.toContain('AVAILABLE VISIT TIMES')
    // The model copies these labels into texts, so they carry no dash of any kind.
    const labels = section.split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => line.split(', start ')[0])
    expect(labels).toHaveLength(6)
    for (const label of labels) expect(label).not.toMatch(/[\u002d\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/)
  })

  it('lists visit times for a book_visit agent, dropping any past seven days', async () => {
    const f = agentFixture({ agent: { tools: ['propose_message', 'book_visit'] }, slots: { free_estimate: visitSlots }, appointments: [callSaysVisit] })
    await f.worker.runAgent(f.db, row)
    const prompt = f.prompt()
    expect(prompt).toContain('AVAILABLE VISIT TIMES')
    expect(prompt).toContain('Fri, Dec 4, 8:00 AM')
    expect(prompt).not.toContain('Dec 10')
    expect(prompt).not.toContain('2026-12-10')
  })

  // Times spread over the week: each day gives its earliest morning time and its earliest time at
  // or after 1 pm, day by day, until six; short of six, the next earliest fill in. In Central time
  // (December is UTC minus 6): Thu 9:00, 9:30, 1:00 PM, 1:30 PM, 4:00 PM; Fri 8:30, 2:00 PM;
  // Mon 10:00, 3:00 PM; Tue 9:00.
  const weekSlots = slotList('2026-12-03T15:00:00.000Z', '2026-12-03T15:30:00.000Z', '2026-12-03T19:00:00.000Z', '2026-12-03T19:30:00.000Z',
    '2026-12-03T22:00:00.000Z', '2026-12-04T14:30:00.000Z', '2026-12-04T20:00:00.000Z', '2026-12-07T16:00:00.000Z', '2026-12-07T21:00:00.000Z',
    '2026-12-08T15:00:00.000Z')
  const listed = (f: ReturnType<typeof agentFixture>, heading: string) => {
    const prompt = f.prompt()
    const section = prompt.slice(prompt.indexOf(heading)).split('\n\n')[0]
    return section.split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => line.replace(/^\d+\. /, ''))
  }

  it('spreads the offered call times: a morning and an afternoon each day, until six', async () => {
    const f = agentFixture({ agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: weekSlots } })
    await f.worker.runAgent(f.db, row)
    expect(listed(f, 'AVAILABLE CALL TIMES')).toEqual([
      'Thu, Dec 3, 9:00 AM, start 2026-12-03T15:00:00.000Z',
      'Thu, Dec 3, 1:00 PM, start 2026-12-03T19:00:00.000Z',
      'Fri, Dec 4, 8:30 AM, start 2026-12-04T14:30:00.000Z',
      'Fri, Dec 4, 2:00 PM, start 2026-12-04T20:00:00.000Z',
      'Mon, Dec 7, 10:00 AM, start 2026-12-07T16:00:00.000Z',
      'Mon, Dec 7, 3:00 PM, start 2026-12-07T21:00:00.000Z',
    ])
  })

  it('short of six spread times, fills with the next earliest, in time order', async () => {
    const f = agentFixture({ agent: { tools: ['propose_message', 'book_call'] },
      slots: { phone_call: slotList('2026-12-03T15:00:00.000Z', '2026-12-03T15:30:00.000Z', '2026-12-03T16:00:00.000Z', '2026-12-03T19:00:00.000Z',
        '2026-12-03T19:30:00.000Z', '2026-12-04T15:00:00.000Z', '2026-12-04T18:30:00.000Z', '2026-12-08T18:00:00.000Z') } })
    await f.worker.runAgent(f.db, row)
    // Thu 9:00 and 1:00 PM; Fri 9:00 (12:30 PM is neither); Tue 12:00 PM alone is that day's time; then Thu 9:30 and 10:00 fill in.
    expect(listed(f, 'AVAILABLE CALL TIMES').map((l) => l.split(', start ')[0])).toEqual([
      'Thu, Dec 3, 9:00 AM', 'Thu, Dec 3, 9:30 AM', 'Thu, Dec 3, 10:00 AM', 'Thu, Dec 3, 1:00 PM', 'Fri, Dec 4, 9:00 AM', 'Tue, Dec 8, 12:00 PM',
    ])
  })

  it('books only one of exactly the offered times; a time the database listed but the worker did not offer is refused', async () => {
    const spread = { agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: weekSlots } }
    const afternoon = agentFixture({ ...spread, content: [bookCall('2026-12-04T20:00:00+00:00')] })
    expect((await afternoon.worker.runAgent(afternoon.db, row)).result.status).toBe('auto_executed')
    expect(afternoon.proposed().proposal.actions).toContainEqual({ type: 'book', booking_type_key: 'phone_call', start: '2026-12-04T20:00:00.000Z' })
    for (const start of ['2026-12-03T15:30:00+00:00', '2026-12-03T22:00:00+00:00', '2026-12-08T15:00:00+00:00']) {
      const f = agentFixture({ ...spread, content: [bookCall(start)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'time not offered' })
      expect(f.proposed().proposal.actions).toEqual([])
    }
  })

  it('spreads visit times the same way', async () => {
    const f = agentFixture({ agent: { tools: ['propose_message', 'book_visit'] }, appointments: [callSaysVisit],
      slots: { free_estimate: slotList('2026-12-03T14:00:00.000Z', '2026-12-03T15:00:00.000Z', '2026-12-03T20:00:00.000Z', '2026-12-03T21:00:00.000Z',
        '2026-12-04T14:00:00.000Z', '2026-12-04T15:00:00.000Z', '2026-12-04T20:00:00.000Z', '2026-12-07T14:00:00.000Z', '2026-12-07T20:00:00.000Z') } })
    await f.worker.runAgent(f.db, row)
    expect(listed(f, 'AVAILABLE VISIT TIMES').map((l) => l.split(', start ')[0])).toEqual([
      'Thu, Dec 3, 8:00 AM', 'Thu, Dec 3, 2:00 PM', 'Fri, Dec 4, 8:00 AM', 'Fri, Dec 4, 2:00 PM', 'Mon, Dec 7, 8:00 AM', 'Mon, Dec 7, 2:00 PM',
    ])
  })

  const bookCall = (start: string) => ({ type: 'tool_use', name: 'book_call', input: { start } })
  const bookAction = { type: 'book', booking_type_key: 'phone_call', start: '2026-12-03T15:30:00.000Z' }

  // fh_agent_run_approve books and queues the text in one transaction, so a
  // text about a time never goes out unless that time was booked.
  it('book_call in auto mode is booked by fh_agent_run_approve, never by the worker', async () => {
    const f = agentFixture({ ...caller, content: [propose('Thanks, Mary.'), bookCall(offered)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_agent_run_approve')).toEqual([{ p_agent_run_id: 'run', p_body: null, p_channel: null }])
    expect(f.proposed().proposal.actions).toContainEqual(bookAction)
    expect(f.state.status).toBe('auto_executed')
  })

  it('a booking with no message goes through approval alone', async () => {
    const f = agentFixture({ ...caller, content: [bookCall(offered)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_agent_run_approve')).toHaveLength(1)
    const { proposal } = f.proposed()
    expect(proposal.body).toBeUndefined()
    expect(proposal.actions).toEqual([bookAction])
  })

  it('an approval that fails keeps the run proposed with the error and tells the owner', async () => {
    const f = agentFixture({ ...caller, approve: () => 'slot no longer available', content: [propose('Thanks, Mary.'), bookCall(offered)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'not sent: slot no longer available' })
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.state.status).toBe('proposed')
    expect(f.writes.at(-1)).toMatchObject({ error: 'not sent: slot no longer available' })
    expect(f.writes.at(-1).status).toBeUndefined()
    expect(f.calls('fh_notify_org').map((n: any) => n.p_kind)).toEqual(['ai_draft'])
  })

  it('an approval refused because the owner is handling the client stays a draft for him', async () => {
    const f = agentFixture({ ...caller, approve: () => 'the owner is handling this client', content: [propose('Thanks, Mary.'), bookCall(offered)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'not sent: the owner is handling this client' })
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.state.status).toBe('proposed')
    expect(f.calls('fh_notify_org').map((n: any) => n.p_kind)).toEqual(['ai_draft'])
  })

  it('a takeover that rejects the run before approval leaves it rejected and quiet', async () => {
    const f = agentFixture({ ...caller, approve: (state) => { state.status = 'rejected'; return 'agent run is rejected' }, content: [propose('Thanks, Mary.'), bookCall(offered)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ skipped: 'run changed while the agent worked' })
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.state.status).toBe('rejected')
    expect(f.calls('fh_notify_org')).toHaveLength(0)
  })

  it('book_call with an unlisted time is refused and stays a draft', async () => {
    const f = agentFixture({ ...caller, content: [propose('See you Thursday at 7.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T13:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'time not offered' })
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.proposed().proposal.actions.some((a: any) => a.type === 'book')).toBe(false)
  })

  // Without an offset a time means whatever zone the server runs in.
  it('a start with no offset is refused, the same time with one is booked', async () => {
    // The offered time as this machine's wall clock, which Date.parse would read as that very slot.
    const at = new Date(Date.parse('2026-12-03T15:30:00Z'))
    const pad = (n: number) => String(n).padStart(2, '0')
    const wall = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
    expect(Date.parse(`${wall}:00`)).toBe(at.getTime())
    for (const start of [`${wall}:00`, `${wall}:00.000`, wall]) {
      const f = agentFixture({ ...caller, content: [bookCall(start)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'time not offered' })
      expect(f.proposed().proposal.actions).toEqual([])
      expect(f.proposed().proposal.refused_booking).toMatchObject({ start, reason: 'time not offered' })
    }
    for (const start of ['2026-12-03T09:30:00-06:00', '2026-12-03T09:30:00-0600', '2026-12-03T15:30:00Z']) {
      const f = agentFixture({ ...caller, content: [bookCall(start)] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      expect(f.proposed().proposal.actions).toEqual([bookAction])
    }
  })

  it('a time past the first six is not offered either', async () => {
    const f = agentFixture({ ...caller, content: [propose('Thursday at noon works.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T18:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('time not offered')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
  })

  it('a booking that does not auto send is stored as a proposal action', async () => {
    const f = agentFixture({
      run: { mode: 'draft' }, agent: { tools: ['propose_message', 'book_visit'] }, slots: { free_estimate: visitSlots }, appointments: [callSaysVisit],
      content: [propose('Friday morning it is.'), { type: 'tool_use', name: 'book_visit', input: { start: '2026-12-04T14:00:00.000Z' } }]
    })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('proposed')
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.proposed().proposal.actions).toContainEqual({ type: 'book', booking_type_key: 'free_estimate', start: '2026-12-04T14:00:00.000Z' })
  })

  it('booking tools tell the model to call them alone and leave the confirmation to the system', async () => {
    const alone = 'Call this alone when the client picks one of the listed times. The confirmation text goes out automatically, so do not confirm or restate the time in a message.'
    for (const [name, appointments] of [['book_call', []], ['book_visit', [callSaysVisit]]] as const) {
      const f = agentFixture({ agent: { tools: ['propose_message', 'book_call', 'book_visit'] }, slots: { phone_call: callSlots, free_estimate: visitSlots }, appointments: [...appointments] })
      await f.worker.runAgent(f.db, row)
      expect(f.request().tools.find((t: any) => t.name === name).description).toContain(alone)
      expect(f.prompt()).not.toMatch(/confirm the time in your message/i)
      expect(f.prompt()).toMatch(/do not confirm or restate the time/i)
    }
  })

  // A text telling the client a time is set must come with the booking.
  describe('a text that confirms a time with nothing booked', () => {
    const held = { status: 'proposed', reason: 'message confirms a time that was not booked' }
    const thursdayCall = appointment('phone_call', '2026-12-03T15:00:00+00:00')
    const fridayCall = appointment('phone_call', '2026-12-04T15:00:00+00:00')

    it('is held when nothing is booked', async () => {
      for (const body of ['You are all set for Thursday', 'You\u2019re all set for Thursday at 9:30.', 'Your call is booked!', 'You are scheduled for Thursday.', 'We are locked in for Thursday.', 'See you Thursday!', 'Great, see you then.', 'All\u200b set, Mary.', 'Thanks! Booked for 9:30.']) {
        const f = agentFixture({ ...caller, content: [propose(body)] })
        expect((await f.worker.runAgent(f.db, row)).result).toEqual(held)
        expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
      }
    })

    it('is held when it names a day no booking is on', async () => {
      for (const body of ['All set for Friday instead.', 'You\'re all set for Fri instead.', 'See you Saturday!']) {
        const f = agentFixture({ ...caller, appointments: [thursdayCall], content: [propose(body)] })
        expect((await f.worker.runAgent(f.db, row)).result).toEqual(held)
      }
    })

    it('goes out when it only talks about booking', async () => {
      for (const body of [
        'Would you like to get a quick call scheduled? I have Thursday at 9:00 or 9:30.',
        "Pick a time and we'll get you booked.",
        "Once your call is booked you'll get a confirmation text.",
        'Glad to see you reached out.',
        'I confirmed with our team that we build decks in Smyrna.'
      ]) {
        const f = agentFixture({ ...caller, content: [propose(body)] })
        expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      }
    })

    it('goes out when it matches a booking the client already has', async () => {
      for (const body of ["You're welcome! See you Friday.", 'You are all set, talk soon.']) {
        const f = agentFixture({ ...caller, appointments: [fridayCall], content: [propose(body)] })
        expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      }
    })

    it('goes out with the booking it confirms', async () => {
      const f = agentFixture({ ...caller, content: [propose('See you Thursday!'), bookCall(offered)] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    })

    it('goes out for an agent that cannot book, as before', async () => {
      const f = agentFixture({ content: [propose('You are all set. See you Thursday!')] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    })
  })

  describe('appointments already booked', () => {
    const upcomingCall = appointment('phone_call', '2026-12-03T15:00:00+00:00', { location: '12 Main St, Murfreesboro', notes: 'Gate code 1234' })
    const toolNames = (f: ReturnType<typeof agentFixture>) => f.request().tools.map((t: any) => t.name)
    const slotTypes = (f: ReturnType<typeof agentFixture>) => f.calls('fh_booking_slots').map((a: any) => a.p_type_key)

    it('lists the client\'s upcoming appointments by type and Central time, nothing else', async () => {
      const f = agentFixture({ ...caller, appointments: [
        upcomingCall,
        appointment('free_estimate', '2026-11-20T15:00:00+00:00'),
        appointment('free_estimate', '2026-12-05T15:00:00+00:00', { status: 'cancelled' }),
        appointment('phone_call', '2026-12-02T17:00:00+00:00')
      ] })
      await f.worker.runAgent(f.db, row)
      const prompt = f.prompt()
      const section = prompt.slice(prompt.indexOf('UPCOMING APPOINTMENTS'))
      expect(section.split('\n').slice(0, 3)).toEqual(['UPCOMING APPOINTMENTS (Central time):', '1. Phone call, Thu, Dec 3, 9:00 AM', expect.stringContaining('escalate')])
      for (const hidden of ['Nov 20', 'Dec 5', 'Dec 2', '12 Main', 'Gate code', 'Parker representative']) expect(section).not.toContain(hidden)
      expect(f.queries.find((q) => q.table === 'fh_appointments').filters).toMatchObject({ org_id: 'company', client_id: 'client' })
    })

    it('tells the agent to escalate a change or cancel instead of booking, with escalate offered', async () => {
      const f = agentFixture({ agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots }, appointments: [upcomingCall] })
      await f.worker.runAgent(f.db, row)
      expect(f.prompt()).toMatch(/change or cancel[^\n]*call escalate with a short reason/i)
      expect(toolNames(f)).toContain('escalate')
    })

    it('offers no book_call while a call is already booked', async () => {
      const f = agentFixture({ ...caller, appointments: [upcomingCall], content: [bookCall(offered)] })
      const result = (await f.worker.runAgent(f.db, row)).result
      expect(toolNames(f)).not.toContain('book_call')
      expect(f.prompt()).not.toContain('AVAILABLE CALL TIMES')
      expect(slotTypes(f)).toEqual([])
      expect(result.status).toBe('no_action')
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    })

    it('a confirmed call counts as booked too', async () => {
      const f = agentFixture({ ...caller, appointments: [{ ...upcomingCall, status: 'confirmed' }] })
      await f.worker.runAgent(f.db, row)
      expect(toolNames(f)).not.toContain('book_call')
    })

    it('an agent with no booking tool reads no appointments and gets no section', async () => {
      const f = agentFixture({ appointments: [upcomingCall] })
      await f.worker.runAgent(f.db, row)
      expect(f.queries.some((q) => q.table === 'fh_appointments')).toBe(false)
      expect(f.prompt()).not.toContain('UPCOMING APPOINTMENTS')
      expect(toolNames(f)).toEqual(['propose_message', 'no_action'])
    })

    it('does not call the model when appointments cannot be read', async () => {
      const f = agentFixture({ ...caller, appointmentsError: true })
      await expect(f.worker.runAgent(f.db, row)).rejects.toThrow('appointment lookup failed')
      expect(f.fetch).not.toHaveBeenCalled()
    })
  })

  // Call before visit: the visit is offered only after a call the owner marked "book a visit".
  describe('call before visit', () => {
    const visitor = { agent: { tools: ['propose_message', 'escalate', 'book_call', 'book_visit'] }, slots: { phone_call: callSlots, free_estimate: visitSlots } }
    const toolNames = (f: ReturnType<typeof agentFixture>) => f.request().tools.map((t: any) => t.name)

    it('a client with no such call never sees visit times, even when they ask to skip the call', async () => {
      const skip = [inbound('Can we skip the phone call and have someone come look Friday morning?', 31)]
      for (const appointments of [[], [appointment('phone_call', '2026-12-01T16:00:00+00:00')], [appointment('phone_call', '2026-12-01T16:00:00+00:00', { call_outcome: 'not_fit' })], [{ ...callSaysVisit, status: 'cancelled' }]]) {
        const f = agentFixture({ ...visitor, history: skip, appointments, content: [propose('Thanks!'), { type: 'tool_use', name: 'book_visit', input: { start: '2026-12-04T14:00:00.000Z' } }] })
        await f.worker.runAgent(f.db, row)
        expect(toolNames(f)).not.toContain('book_visit')
        expect(f.prompt()).not.toContain('AVAILABLE VISIT TIMES')
        expect(f.prompt()).not.toContain('Fri, Dec 4')
        expect(f.calls('fh_booking_slots').map((a: any) => a.p_type_key)).not.toContain('free_estimate')
        expect(f.proposed()?.proposal.actions ?? []).not.toContainEqual(expect.objectContaining({ type: 'book' }))
      }
    })

    it('offers visit times after the owner marks the call "book a visit"', async () => {
      const f = agentFixture({ ...visitor, appointments: [callSaysVisit] })
      await f.worker.runAgent(f.db, row)
      expect(toolNames(f)).toContain('book_visit')
      expect(f.prompt()).toContain('AVAILABLE VISIT TIMES')
    })

    it('offers no call times once a call has any outcome, but again after a missed call', async () => {
      for (const call_outcome of ['book_visit', 'quote_no_visit', 'not_fit']) {
        const f = agentFixture({ ...visitor, appointments: [appointment('phone_call', '2026-12-01T16:00:00+00:00', { call_outcome })] })
        await f.worker.runAgent(f.db, row)
        expect(toolNames(f)).not.toContain('book_call')
        expect(f.prompt()).not.toContain('AVAILABLE CALL TIMES')
        expect(f.calls('fh_booking_slots').map((a: any) => a.p_type_key)).not.toContain('phone_call')
      }
      // A bridge the owner missed records no outcome, so the reschedule flow offers call times again.
      const missed = agentFixture({ ...visitor, appointments: [appointment('phone_call', '2026-12-01T16:00:00+00:00')] })
      await missed.worker.runAgent(missed.db, row)
      expect(toolNames(missed)).toContain('book_call')
      expect(missed.prompt()).toContain('AVAILABLE CALL TIMES')
    })

    it('offers no visit times while a visit is already booked', async () => {
      const f = agentFixture({ ...visitor, appointments: [appointment('free_estimate', '2026-12-04T14:00:00+00:00'), callSaysVisit] })
      await f.worker.runAgent(f.db, row)
      expect(toolNames(f)).not.toContain('book_visit')
      expect(f.prompt()).not.toContain('AVAILABLE VISIT TIMES')
      expect(f.prompt()).toContain('1. Free estimate visit, Fri, Dec 4, 8:00 AM')
    })
  })

  it('passes the client\'s open lead into the prompt', async () => {
    const f = agentFixture()
    await f.worker.runAgent(f.db, row)
    expect(f.prompt()).toContain('"lead":{"id":"lead-1","title":"Back deck repair"')
  })
})

// Spec: the first text goes out any hour; everything after waits for the 8 am to 8 pm window.
describe('agent send window', () => {
  const night = { inWindow: false }
  const ourText = (minutes: number, sent_by_kind = 'workflow') => ({ channel: 'sms', direction: 'outbound', sent_by_kind, created_at: minutesAgo(minutes) })
  const outboxUpdate = (f: ReturnType<typeof agentFixture>) => f.queries.find((q) => q.table === 'fh_outbox' && q.patch)

  it('the first text to a client, answering their text from the last hour, goes out at any hour', async () => {
    const f = agentFixture({ ...night, messages: [clientText(5)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(1)
  })

  it('a client who already got anything from us waits for the window, and the model is not called', async () => {
    for (const messages of [[ourText(3 * 24 * 60), clientText(5)], [ourText(30, 'agent'), clientText(5)], [{ ...ourText(60 * 24 * 40), channel: 'email' }, clientText(5)]]) {
      const f = agentFixture({ ...night, messages })
      expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
      expect(f.fetch).not.toHaveBeenCalled()
      expect(f.calls('fh_next_send_window_start')).toEqual([{ p_org_id: 'company', p_at: new Date(NOW).toISOString() }])
      const update = outboxUpdate(f)
      expect(update.filters).toMatchObject({ id: 'outbox' })
      expect(update.patch).toMatchObject({ status: 'queued', locked_at: null, locked_by: null, attempts: 0, next_attempt_at: '2026-12-03T14:00:00.000Z' })
      // Back to pending, so a takeover before morning rejects it.
      expect(f.writes.map((w) => w.status)).toEqual(['running', 'pending'])
      expect(f.calls('fh_notify_org')).toHaveLength(0)
    }
  })

  it('a first text answering a client text older than an hour waits too', async () => {
    const f = agentFixture({ ...night, messages: [clientText(90)] })
    expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
  })

  it('an internal note is not a text from us', async () => {
    const f = agentFixture({ ...night, messages: [{ ...ourText(10, 'user'), channel: 'note' }, clientText(5)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('an email draft is never a first text: it waits for the window', async () => {
    const f = agentFixture({ ...night, messages: [clientText(5)], content: [{ type: 'tool_use', name: 'propose_message', input: { channel: 'email', subject: 'Your project', body: 'Thanks for reaching out.' } }] })
    expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })

  it('both first text queries are scoped to the company and the client', async () => {
    const f = agentFixture({ ...night, messages: [clientText(5)] })
    await f.worker.runAgent(f.db, row)
    const firstTextQueries = f.queries.filter((q) => q.table === 'fh_messages' && q.columns === 'id')
    expect(firstTextQueries.map((q) => q.filters.direction)).toEqual(['outbound', 'inbound', 'outbound', 'inbound'])
    for (const q of firstTextQueries) expect(q.filters).toMatchObject({ org_id: 'company', client_id: 'client' })
  })

  it('the first text check runs again after the model: a text of ours meanwhile makes it wait', async () => {
    const messages: any[] = [clientText(5)]
    const f = agentFixture({ ...night, messages, duringModel: () => { messages.push(ourText(0)) } })
    expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
    expect(f.fetch).toHaveBeenCalledTimes(1)
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.writes.map((w) => w.status)).toEqual(['running', 'pending'])
  })

  it('an owner, sub or partner never gets a first text at night', async () => {
    for (const knownParty of ['owner', 'sub', 'partner']) {
      const f = agentFixture({ ...night, knownParty, messages: [clientText(5)] })
      expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
      expect(f.fetch).not.toHaveBeenCalled()
    }
    for (const knownParty of ['client', null]) {
      const f = agentFixture({ ...night, knownParty, messages: [clientText(5)] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    }
  })

  it('a window that closes during the model call makes the run wait, not a draft', async () => {
    let open = true
    const f = agentFixture({ inWindow: () => open, duringModel: () => { open = false }, messages: [ourText(600), clientText(5)] })
    expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.calls('fh_notify_org')).toHaveLength(0)
    expect(f.writes.map((w) => w.status)).toEqual(['running', 'pending'])
    expect(outboxUpdate(f).patch).toMatchObject({ status: 'queued', next_attempt_at: '2026-12-03T14:00:00.000Z' })
  })

  it('a window that closes during the model call keeps a draft another check holds', async () => {
    let open = true
    const f = agentFixture({ inWindow: () => open, duringModel: () => { open = false }, guardrails: { max_messages_per_client_per_day: 1 }, messages: [ourText(600, 'agent'), clientText(5)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'daily agent message cap reached' })
    expect(outboxUpdate(f)).toBeUndefined()
  })

  // Several texts at night each queue a run; only one may answer at 8 am.
  describe('runs waiting for the same window', () => {
    const pendingRun = (id: string, more: Record<string, unknown> = {}) => ({ id, agent_id: 'agent', status: 'pending', ...more })
    const waiting = { ...night, messages: [ourText(600), clientText(5)] }

    it('a run with no instructions closes when another pending run of its agent will answer', async () => {
      const f = agentFixture({ ...waiting, otherRuns: [pendingRun('run-b')] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'no_action', reason: 'an earlier run answers at the window start' })
      expect(f.writes.at(-1)).toMatchObject({ status: 'no_action', error: 'an earlier run answers at the window start' })
      expect(outboxUpdate(f)).toBeUndefined()
      expect(f.fetch).not.toHaveBeenCalled()
      const siblings = f.queries.find((q) => q.table === 'fh_agent_runs' && q.conds.some(([op]: [string]) => op === 'neq'))
      expect(siblings.filters).toMatchObject({ org_id: 'company', client_id: 'client', agent_id: 'agent', status: 'pending' })
      expect(siblings.conds).toContainEqual(['neq', 'id', 'run'])
    })

    it('exactly one of two runs survives, whichever goes first', async () => {
      for (const order of [['a', 'b'], ['b', 'a']]) {
        const status: Record<string, string> = { a: 'pending', b: 'pending' }
        for (const id of order) {
          const other = id === 'a' ? 'b' : 'a'
          const f = agentFixture({ ...waiting, run: { id, status: status[id] }, otherRuns: [pendingRun(other, { status: status[other] })] })
          await f.worker.runAgent(f.db, { ...row, agent_run_id: id })
          status[id] = f.state.status
        }
        expect(Object.values(status).sort()).toEqual(['no_action', 'pending'])
      }
    })

    it('a run with instructions, another agent\'s run, or a run no longer pending does not close it', async () => {
      for (const [run, otherRuns] of [
        [{ input: { instructions: 'Offer visit times.' } }, [pendingRun('run-b')]],
        [{}, [pendingRun('run-b', { agent_id: 'other-agent' })]],
        [{}, [pendingRun('run-b', { status: 'no_action' }), pendingRun('run-c', { status: 'running' })]]
      ] as const) {
        const f = agentFixture({ ...waiting, run: { ...run }, otherRuns: [...otherRuns] })
        expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
      }
    })

    it('a window that closes during the model call closes a duplicate the same way', async () => {
      let open = true
      const f = agentFixture({ inWindow: () => open, duringModel: () => { open = false }, messages: [ourText(600), clientText(5)], otherRuns: [pendingRun('run-b')] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'no_action', reason: 'an earlier run answers at the window start' })
    })
  })

  it('a run that would be a draft anyway runs now for the owner', async () => {
    const draft = agentFixture({ ...night, run: { mode: 'draft' }, messages: [ourText(600), clientText(5)] })
    expect((await draft.worker.runAgent(draft.db, row)).result.status).toBe('proposed')
    const flagged = agentFixture({ ...night, history: [inbound('Talk to my lawyer', 31)], messages: [ourText(600), clientText(5)] })
    expect((await flagged.worker.runAgent(flagged.db, row)).result).toEqual({ status: 'escalated', reason: 'escalation keyword in a client message' })
    const manual = agentFixture({ ...night, agent: { autonomy: 'draft' }, messages: [ourText(600), clientText(5)] })
    expect((await manual.worker.runAgent(manual.db, row)).result.status).toBe('proposed')
    for (const f of [draft, flagged, manual]) expect(outboxUpdate(f)).toBeUndefined()
  })

  it('without business_hours_only the window is not checked, as before', async () => {
    const f = agentFixture({ ...night, guardrails: { business_hours_only: false }, messages: [ourText(600), clientText(5)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_in_send_window')).toHaveLength(0)
  })

  it('when the next window start is not usable, it looks again in 30 minutes', async () => {
    for (const nextWindow of [null, 'soon', '2026-12-02T17:00:00+00:00']) {
      const f = agentFixture({ ...night, nextWindow, messages: [ourText(600), clientText(5)] })
      expect(await f.worker.runAgent(f.db, row)).toEqual({ deferred: true })
      expect(outboxUpdate(f).patch.next_attempt_at).toBe(new Date(NOW + 30 * 60_000).toISOString())
    }
  })

  it('a run the owner took back while it waited is left alone', async () => {
    const f = agentFixture({ ...night, run: { status: 'rejected' }, messages: [ourText(600), clientText(5)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ skipped: 'rejected' })
    expect(f.fetch).not.toHaveBeenCalled()
  })
})

describe('agent daily text limits', () => {
  const limits = { guardrails: { max_messages_per_client_per_day: 3, max_agent_texts_per_client_per_day: 10 } }
  const approved = (f: ReturnType<typeof agentFixture>) => f.calls('fh_agent_run_approve').length

  it('three agent started texts today hold the next one the agent starts', async () => {
    const f = agentFixture({ ...limits, messages: [agentText(200), agentText(150), agentText(100)] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('daily agent message cap reached')
    expect(approved(f)).toBe(0)
  })

  it('a reply inside an hour does not count toward 3', async () => {
    const f = agentFixture({ ...limits, messages: [agentText(200), agentText(150), agentText(100), clientText(10)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(approved(f)).toBe(1)
  })

  it('replies sent earlier today do not count toward 3', async () => {
    const today = [clientText(300), agentText(298), clientText(250), agentText(249), clientText(200), agentText(199)]
    const f = agentFixture({ ...limits, messages: today })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('texts from before midnight Central do not count', async () => {
    // 13 hours ago is 11 pm Tuesday Central.
    const f = agentFixture({ ...limits, messages: [agentText(13 * 60), agentText(13 * 60 - 5), agentText(13 * 60 - 10)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('a booking with no text is not held by the text caps', async () => {
    const f = agentFixture({ ...limits, agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots },
      messages: Array.from({ length: 10 }, (_, i) => agentText(200 - i * 4)), content: [{ type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T15:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('a ceiling of 10 holds even a reply', async () => {
    const today = [...Array.from({ length: 10 }, (_, i) => agentText(50 - i * 4)), clientText(2)]
    const f = agentFixture({ ...limits, messages: today })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('daily agent text ceiling reached')
    expect(approved(f)).toBe(0)
  })
})

// Orgs that never set max_agent_texts_per_client_per_day keep the cap they had:
// every agent text today counts toward max_messages_per_client_per_day.
describe('agent daily text cap without the ceiling key', () => {
  const capOnly = { guardrails: { max_messages_per_client_per_day: 3 } }

  it('a reply inside an hour still counts toward the cap', async () => {
    const f = agentFixture({ ...capOnly, messages: [agentText(200), agentText(150), agentText(100), clientText(10)] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'daily agent message cap reached' })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })

  it('replies sent earlier today count too', async () => {
    const f = agentFixture({ ...capOnly, messages: [clientText(300), agentText(298), clientText(250), agentText(249), clientText(200), agentText(199)] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('daily agent message cap reached')
  })

  it('under the cap the text goes out', async () => {
    const f = agentFixture({ ...capOnly, messages: [agentText(200), agentText(150), clientText(10)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })
})

describe('agent owner name guard', () => {
  const guarded = { guardrails: { never_name_owner: true } }

  it('a draft that names the owner is held', async () => {
    for (const body of ['Jesse will call you tomorrow.', 'Thanks! jesse here.', 'Talk soon, JESSE', "Jesse's team will text you.", 'Jesse\u2019s crew starts Monday.', '(Jesse) will call.']) {
      const f = agentFixture({ ...guarded, content: [propose(body)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'draft names the owner' })
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    }
  })

  it('reads the owner from org_members and their profile', async () => {
    const f = agentFixture({ ...guarded, owners: [{ user_id: 'u1', full_name: 'Sam Rivers' }], content: [propose('Mr. Rivers will text you.')] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('draft names the owner')
    const members = f.queries.find((q) => q.table === 'org_members')
    expect(members.filters).toMatchObject({ org_id: 'company', role: 'owner', revoked_at: null })
    expect(f.queries.find((q) => q.table === 'profiles').filters).toMatchObject({ user_id: ['u1'] })
  })

  it('matches whole words only', async () => {
    const f = agentFixture({ ...guarded, content: [propose('Jessenia from our team will text you.')] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
  })

  it('the exact price line auto sends', async () => {
    const f = agentFixture({ ...guarded, content: [propose(PRICE_LINE)] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(1)
  })

  it('an empty or one letter owner name holds nothing', async () => {
    // An initial must not match the words "I" and "A" in the draft.
    for (const owners of [[{ user_id: 'u1', full_name: '' }], [{ user_id: 'u1', full_name: null }], [{ user_id: 'u1', full_name: 'I' }], [{ user_id: 'u1', full_name: 'A. Smith' }], [{ user_id: 'u1', full_name: ' . ' }]]) {
      const f = agentFixture({ ...guarded, owners, content: [propose('I can help. A team member will call you.')] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    }
  })

  it('holds the draft when the owner name cannot be read', async () => {
    const f = agentFixture({ ...guarded, ownersError: true })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('could not verify owner name')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })

  it('a name broken by an invisible character or written in other forms is still held', async () => {
    for (const body of ['Jes\u200bse will call you.', 'J\u00adesse will call you.', 'Jesse\u2060\u2019s team will text you.', '\uff2a\uff45\uff53\uff53\uff45 will call you.', 'Call PARKER\u200d.']) {
      const owners = body.includes('PARKER') ? [{ user_id: 'u1', full_name: 'Sam Parker' }] : undefined
      const f = agentFixture({ ...guarded, owners, ctx: body.includes('PARKER') ? { client: { name: 'Mary Smith' }, job: {}, company: { name: 'Acme Builders', timezone: 'America/Chicago' } } : undefined, content: [propose(body)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'draft names the owner' })
    }
  })

  it('reads a profile name through the same folding', async () => {
    const f = agentFixture({ ...guarded, owners: [{ user_id: 'u1', full_name: 'Sam Ri\u200bvers' }], content: [propose('Mr. Rivers will text you.')] })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('draft names the owner')
  })

  it('an org that does not set never_name_owner sends as before and reads no owner', async () => {
    for (const guardrails of [{}, { never_name_owner: false }, { never_name_owner: 'true' }]) {
      const f = agentFixture({ guardrails, content: [propose('Jesse will call you tomorrow.')] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      expect(f.queries.some((q) => q.table === 'org_members' || q.table === 'profiles')).toBe(false)
    }
  })
})

describe('agent runs with nothing new to answer', () => {
  const text = (direction: string, body: string, created_at: string, more: Record<string, unknown> = {}) =>
    ({ channel: 'sms', direction, body, status: direction === 'inbound' ? 'received' : 'sent', created_at, sent_by_kind: direction === 'inbound' ? 'contact' : 'agent', ...more })
  const ourAnswer = (created_at: string, more: Record<string, unknown> = {}) =>
    text('outbound', 'Happy to help. What town is the fence in?', created_at, { id: 'msg-ours', agent_run_id: 'run-1', ...more })
  // The run that wrote a text, with the newest message time it read before it wrote it.
  const readThrough = (iso: string) => ({ 'run-1': { id: 'run-1', output: { read_through: iso } } })
  // A stranger texted twice, 20 seconds apart. The first run read both and answered; the second run finds only that answer since.
  const quickTexts = [text('inbound', 'About 200 feet, wood', '2026-12-02T17:58:20Z'), text('inbound', 'Need a fence quote', '2026-12-02T17:58:00Z')]
  const answered = [ourAnswer('2026-12-02T17:59:00Z'), ...quickTexts]
  const answeredBoth = { history: answered, priorRuns: readThrough('2026-12-02T17:58:20Z') }

  it('a run with no instructions closes as no_action without asking the model when the run behind our last text read every client text', async () => {
    const f = agentFixture(answeredBoth)
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'no_action', reason: 'nothing new to answer' })
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.writes.at(-1)).toMatchObject({ status: 'no_action', error: 'nothing new to answer' })
    expect(f.calls('fh_notify_org')).toHaveLength(0)
    expect(f.queries.find((q) => q.table === 'fh_agent_runs' && q.filters.id === 'run-1')?.filters).toMatchObject({ org_id: 'company' })
  })

  it('two quick texts are answered once: the first run records how far it read, the second closes', async () => {
    const first = agentFixture({ history: quickTexts })
    expect((await first.worker.runAgent(first.db, row)).result.status).toBe('auto_executed')
    expect(first.fetch).toHaveBeenCalledTimes(1)
    expect(first.proposed().output.read_through).toBe('2026-12-02T17:58:20Z')
    const second = agentFixture({ history: answered, priorRuns: readThrough(first.proposed().output.read_through) })
    expect((await second.worker.runAgent(second.db, row)).result).toEqual({ status: 'no_action', reason: 'nothing new to answer' })
    expect(second.fetch).not.toHaveBeenCalled()
  })

  it('a client text that landed while the first run was asking the model is answered by the second run', async () => {
    const late = text('inbound', 'Also the side gate', '2026-12-02T17:58:40Z')
    const f = agentFixture({ history: [ourAnswer('2026-12-02T17:59:00Z'), late, ...quickTexts], priorRuns: readThrough('2026-12-02T17:58:20Z') })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.fetch).toHaveBeenCalledTimes(1)
    expect(f.prompt()).toContain('Also the side gate')
  })

  it('an escalation word in that late text still escalates', async () => {
    const late = text('inbound', 'My lawyer says the fence is over the line', '2026-12-02T17:58:40Z')
    const f = agentFixture({ history: [ourAnswer('2026-12-02T17:59:00Z'), late, ...quickTexts], priorRuns: readThrough('2026-12-02T17:58:20Z') })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'escalated', reason: 'escalation keyword in a client message' })
    expect(f.calls('fh_notify_org').map((n: any) => n.p_kind)).toEqual(['escalation'])
    expect(f.calls('fh_tag_add')).toHaveLength(1)
  })

  it('a reminder sent after the client texted is no answer: the run answers', async () => {
    const reminder = text('outbound', 'Reminder: your call with a Parker representative is Thu Dec 03 at 09:00 AM.', '2026-12-02T17:59:30Z', { sent_by_kind: 'system' })
    const f = agentFixture({ history: [reminder, text('inbound', 'Can we move it to Friday?', '2026-12-02T17:59:00Z')] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.fetch).toHaveBeenCalledTimes(1)
    // The same after an earlier answer that read only the first text.
    const later = agentFixture({
      history: [reminder, text('inbound', 'Can we move it to Friday?', '2026-12-02T17:59:00Z'), ourAnswer('2026-12-02T17:58:40Z'), ...quickTexts],
      priorRuns: readThrough('2026-12-02T17:58:20Z')
    })
    expect((await later.worker.runAgent(later.db, row)).result.status).toBe('auto_executed')
    expect(later.prompt()).toContain('Can we move it to Friday?')
    // A keyword before the reminder is not hidden by it.
    const hidden = agentFixture({ history: [reminder, text('inbound', 'My lawyer wants the deposit back', '2026-12-02T17:59:00Z')] })
    expect((await hidden.worker.runAgent(hidden.db, row)).result).toEqual({ status: 'escalated', reason: 'escalation keyword in a client message' })
  })

  it('a confirmation, a bridge call, an email, an owner text or a text after the run read never closes a run', async () => {
    const newest: [string, any][] = [
      ['confirmation', text('outbound', 'You are booked.', '2026-12-02T17:59:30Z', { sent_by_kind: 'workflow' })],
      ['bridge call', { channel: 'call', direction: 'outbound', body: null, status: 'completed', call_status: 'answered', created_at: '2026-12-02T17:59:30Z', sent_by_kind: 'system' }],
      ['agent email', ourAnswer('2026-12-02T17:59:30Z', { channel: 'email', id: 'msg-email' })],
      ['owner text', text('outbound', 'Jesse here, I will call you.', '2026-12-02T17:59:30Z', { sent_by_kind: 'user' })],
    ]
    for (const [why, message] of newest) {
      const f = agentFixture({ history: [message, ...answered], priorRuns: readThrough('2026-12-02T17:58:20Z') })
      expect((await f.worker.runAgent(f.db, row)).result.status, why).not.toBe('no_action')
      expect(f.fetch, why).toHaveBeenCalledTimes(1)
    }
    // A text from a run that recorded no read_through (sent before this rule) is not proof either.
    const legacy = agentFixture({ history: answered, priorRuns: { 'run-1': { id: 'run-1', output: {} } } })
    expect((await legacy.worker.runAgent(legacy.db, row)).result.status).toBe('auto_executed')
    const noRun = agentFixture({ history: [ourAnswer('2026-12-02T17:59:00Z', { agent_run_id: null }), ...quickTexts] })
    expect((await noRun.worker.runAgent(noRun.db, row)).result.status).toBe('auto_executed')
  })

  it('a failed lookup of the run behind our text retries instead of guessing', async () => {
    const f = agentFixture({ ...answeredBoth, priorRunsError: true })
    await expect(f.worker.runAgent(f.db, row)).rejects.toThrow('agent run lookup failed')
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('a held text of ours is not an answer', async () => {
    const held = agentFixture({ history: [ourAnswer('2026-12-02T17:59:00Z', { status: 'held' }), ...quickTexts], priorRuns: readThrough('2026-12-02T17:58:20Z') })
    expect((await held.worker.runAgent(held.db, row)).result.status).toBe('auto_executed')
  })

  it('a run a workflow or the owner gave instructions still runs', async () => {
    const f = agentFixture({ run: { input: { instructions: 'Offer two or three new call times.' } }, ...answeredBoth })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('a run held for a reason of its own goes to the owner when the model does nothing', () => {
  const page = (n: number) => Array.from({ length: n }, (_, i) => inbound(`message ${i}`, 31))
  it('conversation too long to check: no_action or an empty answer escalates once, with needs_owner', async () => {
    const cases: [string, any[]][] = [
      ['no_action', [{ type: 'tool_use', name: 'no_action', input: { reason: 'Nothing to add.' } }]],
      ['text only', [{ type: 'text', text: 'Let me think.' }]],
      ['nothing', []],
    ]
    for (const [why, content] of cases) {
      const f = agentFixture({ history: page(20), content })
      expect((await f.worker.runAgent(f.db, row)).result, why).toEqual({ status: 'escalated', reason: 'conversation too long to check' })
      expect(f.proposed(), why).toMatchObject({ status: 'proposed', error: 'conversation too long to check' })
      expect(f.proposed().proposal.actions, why).toContainEqual({ type: 'add_tag', tag: 'needs_owner' })
      const notices = f.calls('fh_notify_org')
      expect(notices.map((n: any) => n.p_kind), why).toEqual(['escalation'])
      expect(notices[0].p_body, why).toBe('They sent a long run of texts, more than the agent reads at once. Please read the conversation.')
      expect(notices[0].p_body, why).not.toMatch(/[-\u2010-\u2015]/)
      expect(f.calls('fh_tag_add'), why).toEqual([{ p_org_id: 'company', p_client_id: 'client', p_tag: 'needs_owner', p_source: 'agent', p_user: null }])
      expect(f.calls('fh_agent_run_approve'), why).toHaveLength(0)
    }
  })

  it('a draft for such a run still waits as a draft', async () => {
    const f = agentFixture({ history: page(20) })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'conversation too long to check' })
    expect(f.calls('fh_notify_org').map((n: any) => n.p_kind)).toEqual(['ai_draft'])
  })
})

describe('agent dash guard (no_dashes)', () => {
  const guarded = { guardrails: { no_dashes: true } }

  it('turns a hyphen between letters into a space and a dash between words into a comma, then sends', async () => {
    const f = agentFixture({ ...guarded, content: [propose('Happy to set up a follow-up call \u2014 what day works? A walk\u2010through is quick - no rush. Thanks\u2014talk soon.')] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
    expect(f.proposed().proposal.body).toBe('Happy to set up a follow up call, what day works? A walk through is quick, no rush. Thanks, talk soon.')
    expect(f.calls('fh_agent_run_approve')).toEqual([{ p_agent_run_id: 'run', p_body: null, p_channel: null }])
  })

  it('a dash that is not between words is held', async () => {
    for (const body of ['We can come 9-11 am Tuesday.', 'Call us at 615\u2010555\u20100100.', '- Deck repair', 'Ten \u2013 twelve weeks? Maybe 10 \u2013 12.', 'Pick one\u2212 Tuesday', 'A deck \uff0d 12 by 16']) {
      const f = agentFixture({ ...guarded, content: [propose(body)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'draft has a dash' })
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    }
  })

  it('a draft that says general contractor is held', async () => {
    for (const body of ['We are a general contractor in Murfreesboro.', 'Parker is your GENERAL\ncontractor.']) {
      const f = agentFixture({ ...guarded, content: [propose(body)] })
      expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'draft says general contractor' })
      expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    }
  })

  it('a draft held for the owner shows the cleaned text, subject too', async () => {
    const f = agentFixture({ ...guarded, run: { mode: 'draft' }, content: [{ type: 'tool_use', name: 'propose_message', input: { channel: 'email', subject: 'Your walk-through', body: 'A walk-through works.' } }] })
    expect((await f.worker.runAgent(f.db, row)).result.status).toBe('proposed')
    expect(f.proposed().proposal).toMatchObject({ subject: 'Your walk through', body: 'A walk through works.' })
  })

  it('an agent without no_dashes sends dashes as before', async () => {
    for (const guardrails of [{}, { no_dashes: false }, { no_dashes: 'true' }]) {
      const f = agentFixture({ guardrails, content: [propose('A follow-up call \u2014 Tuesday? We are a general contractor.')] })
      expect((await f.worker.runAgent(f.db, row)).result.status).toBe('auto_executed')
      expect(f.proposed().proposal.body).toBe('A follow-up call \u2014 Tuesday? We are a general contractor.')
    }
  })
})

describe('agent runs the owner took back', () => {
  // A worker whose outbox lock went stale is still in the model call when
  // another worker claims the job again, runs it and saves the run first.
  it('a run another worker saved during the model call sends and books nothing', async () => {
    const f = agentFixture({ duringModel: (state) => { state.status = 'proposed' }, agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots },
      content: [{ type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T15:00:00Z' } }] })
    const result = await f.worker.runAgent(f.db, row)
    expect(result.result).toEqual({ skipped: 'run changed while the agent worked' })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    expect(f.calls('fh_notify_org')).toHaveLength(0)
    expect(f.writes.map((w) => w.status)).toEqual(['running'])
    expect(f.state.status).toBe('proposed')
  })

  it('saves a run only while it has the status the worker expects', async () => {
    const f = agentFixture()
    await f.worker.runAgent(f.db, row)
    const updates = f.queries.filter((q) => q.table === 'fh_agent_runs' && q.patch)
    expect(updates.map((q) => [q.filters.status, q.patch.status])).toEqual([['pending', 'running'], ['running', 'proposed'], ['executed', 'auto_executed']])
  })

  it('a client tagged owner_handling gets no auto send and no booking', async () => {
    const f = agentFixture({ tags: ['owner_handling'], agent: { tools: ['propose_message', 'book_call'] }, slots: { phone_call: callSlots },
      content: [propose('You are set for Thursday.'), { type: 'tool_use', name: 'book_call', input: { start: '2026-12-03T15:00:00Z' } }] })
    expect((await f.worker.runAgent(f.db, row)).result).toEqual({ status: 'proposed', reason: 'owner is handling this client' })
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
    expect(f.calls('fh_book_appointment')).toHaveLength(0)
    const tagQuery = f.queries.find((q) => q.table === 'fh_client_tags')
    expect(tagQuery.filters).toMatchObject({ org_id: 'company', client_id: 'client', tag: 'owner_handling' })
  })

  it('holds the draft when the owner_handling tag cannot be read', async () => {
    const f = agentFixture({ tagsError: true })
    expect((await f.worker.runAgent(f.db, row)).result.reason).toBe('could not verify owner handling')
    expect(f.calls('fh_agent_run_approve')).toHaveLength(0)
  })
})

describe('booked call to the owner', () => {
  const twilio = { TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture' }
  const message = { id: 'message', org_id: 'company', client_id: 'client', status: 'queued', from_address: '+16155550199', to_address: '+16155550100' }
  type Lookup = { data: any; error: any }
  async function ringFor(number: Lookup, payload: Record<string, unknown> = {}, more: { message?: Record<string, unknown>; appointment?: Lookup } = {}) {
    const fetch = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify({ sid: 'CAfixture', status: 'queued' }), { status: 201 }))
    const runtime = edgeRuntime(twilio, { fetch })
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    const lookups: any[] = []
    const from = (table: string) => {
      const q: any = { table, filters: {}, columns: '' }
      lookups.push(q)
      const query: any = {
        select: (columns: string) => { q.columns = columns; return query },
        update: (patch: any) => { q.patch = patch; return query },
        eq: (c: string, v: unknown) => { q.filters[c] = v; return query },
        single: async () => ({ data: { ...message, ...more.message }, error: null }),
        maybeSingle: async () => (table === 'fh_appointments' ? more.appointment ?? { data: { status: 'booked', start_at: null }, error: null } : number),
        then: (resolve: any, reject: any) => Promise.resolve({ data: null, error: null }).then(resolve, reject)
      }
      return query
    }
    const rpc = vi.fn(async (_fn: string, _args: any) => ({ data: null, error: null }))
    const result = await worker.placeCall({ from, rpc }, { ...row, kind: 'call', phone_number_id: 'number', payload: { owner_to: '+16294019356', ...payload } })
    const escalations = rpc.mock.calls.filter(([fn]) => fn === 'fh_booked_call_escalate').map(([, args]) => args)
    return { result, fetch, escalations, timeout: fetch.mock.calls.length ? new URLSearchParams(fetch.mock.calls[0][1].body).get('Timeout') : null, lookups }
  }

  it('rings for payload.timeout_sec when the job sets it', async () => {
    expect((await ringFor({ data: { voice_timeout_sec: 15 }, error: null }, { timeout_sec: 12 })).timeout).toBe('12')
  })

  it('else rings for the sending number\'s voice_timeout_sec', async () => {
    const { timeout, lookups } = await ringFor({ data: { voice_timeout_sec: 15 }, error: null })
    expect(timeout).toBe('15')
    expect(lookups.find((q) => q.table === 'fh_phone_numbers').filters).toMatchObject({ id: 'number', org_id: 'company' })
  })

  it('else rings for 25 seconds', async () => {
    expect((await ringFor({ data: null, error: null })).timeout).toBe('25')
    expect((await ringFor({ data: null, error: { message: 'unavailable' } })).timeout).toBe('25')
    expect((await ringFor({ data: { voice_timeout_sec: null }, error: null }, { timeout_sec: 'soon' })).timeout).toBe('25')
  })

  // A booked call (payload.appointment_id) must ring the owner once, on time,
  // and only while the appointment still stands at the time it was queued for.
  describe('booked call guards', () => {
    const number = { data: { voice_timeout_sec: 15 }, error: null }
    const iso = (ms: number) => new Date(ms).toISOString()
    // Booked 5 minutes ago: the row expires 10 minutes after the booked time.
    const startedAgo = (minutes: number) => Date.now() - minutes * 60_000
    const call = (start: number, more: Record<string, unknown> = {}) => ({ appointment_id: 'appointment', expires_at: iso(start + 10 * 60_000), ...more })
    const standing = (start: number, status = 'booked') => ({ data: { status, start_at: iso(start).replace('.000Z', '+00:00') }, error: null })

    it('a call still booked at its time rings, reading status and start_at by id within the company', async () => {
      for (const status of ['booked', 'confirmed']) {
        const start = startedAgo(5)
        const f = await ringFor(number, call(start), { appointment: standing(start, status) })
        expect(f.fetch).toHaveBeenCalledTimes(1)
        expect(f.result.result).toMatchObject({ provider: 'twilio', status: 'sent' })
        const lookup = f.lookups.find((q) => q.table === 'fh_appointments')
        expect(lookup.filters).toEqual({ id: 'appointment', org_id: 'company' })
        expect(lookup.columns).toMatch(/\bstatus\b/)
        expect(lookup.columns).toMatch(/\bstart_at\b/)
        expect(f.escalations).toEqual([])
      }
    })

    it('a call already placed is never dialed again, even past its expiry, and never escalates', async () => {
      for (const message of [{ call_status: 'no-answer' }, { provider_status: 'queued' }, { status: 'undelivered' }]) {
        for (const start of [startedAgo(5), startedAgo(30)]) {
          const f = await ringFor(number, call(start), { message, appointment: standing(start) })
          expect(f.result.result).toEqual({ skipped: 'booked call already placed' })
          expect(f.fetch).not.toHaveBeenCalled()
          expect(f.escalations).toEqual([])
        }
      }
    })

    // fh_outbox_complete escalates once on exactly this result, so the worker never does.
    it('a call past its expires_at is not dialed and returns the exact skip fh_outbox_complete escalates on', async () => {
      const start = startedAgo(11)
      const f = await ringFor(number, call(start), { appointment: standing(start) })
      expect(f.result).toEqual({ result: { skipped: 'booked call expired', status: 'canceled' } })
      expect(f.result.result.skipped).toBe('booked call expired')
      expect(f.fetch).not.toHaveBeenCalled()
      expect(f.escalations).toEqual([])
    })

    it('an unreadable expires_at counts as expired, never as a time', async () => {
      for (const expires_at of ['not a time', '', 12]) {
        const start = startedAgo(5)
        const f = await ringFor(number, call(start, { expires_at }), { appointment: standing(start) })
        expect(f.result).toEqual({ result: { skipped: 'booked call expired', status: 'canceled' } })
        expect(f.escalations).toEqual([])
        expect(f.fetch).not.toHaveBeenCalled()
      }
    })

    it('without expires_at a call expires 10 minutes after its booked time', async () => {
      const late = startedAgo(11)
      const expired = await ringFor(number, { appointment_id: 'appointment' }, { appointment: standing(late) })
      expect(expired.result.result.skipped).toBe('booked call expired')
      const due = startedAgo(5)
      const rings = await ringFor(number, { appointment_id: 'appointment' }, { appointment: standing(due) })
      expect(rings.fetch).toHaveBeenCalledTimes(1)
    })

    it('a moved appointment is not dialed: the row waits 5 minutes for the sweep', async () => {
      for (const moved of [startedAgo(5) + 30 * 60_000, startedAgo(5) - 60 * 60_000]) {
        const before = Date.now()
        const f = await ringFor(number, call(startedAgo(5)), { appointment: standing(moved) })
        expect(f.result).toEqual({ deferred: true })
        expect(f.fetch).not.toHaveBeenCalled()
        expect(f.escalations).toEqual([])
        const update = f.lookups.find((q) => q.table === 'fh_outbox' && q.patch)
        expect(update.filters).toEqual({ id: 'outbox' })
        expect(update.patch).toMatchObject({ status: 'queued', locked_at: null, locked_by: null, last_error: 'appointment moved' })
        const wait = Date.parse(update.patch.next_attempt_at) - before
        expect(wait).toBeGreaterThanOrEqual(5 * 60_000 - 1000)
        expect(wait).toBeLessThanOrEqual(5 * 60_000 + 5000)
      }
    })

    it('a call whose appointment no longer stands is not dialed and not escalated', async () => {
      const start = startedAgo(5)
      for (const [appointment, skipped] of [[standing(start, 'cancelled'), 'appointment is cancelled'], [standing(start, 'rescheduled'), 'appointment is rescheduled'], [{ data: null, error: null }, 'appointment not found']] as const) {
        const f = await ringFor(number, call(start), { appointment })
        expect(f.result).toEqual({ result: { skipped, status: 'canceled' } })
        expect(f.fetch).not.toHaveBeenCalled()
        expect(f.escalations).toEqual([])
      }
    })

    it('an appointment that cannot be read is tried again, not dialed', async () => {
      await expect(ringFor(number, call(startedAgo(5)), { appointment: { data: null, error: { message: 'unavailable' } } })).rejects.toThrow('appointment lookup failed')
    })

    it('a call with no appointment_id rings as before', async () => {
      const f = await ringFor(number, { expires_at: iso(Date.now() - 1000) }, { message: { call_status: 'no-answer', provider_status: 'queued' } })
      expect(f.fetch).toHaveBeenCalledTimes(1)
      expect(f.lookups.some((q) => q.table === 'fh_appointments')).toBe(false)
      expect(f.escalations).toEqual([])
    })
  })
})

describe('outbound webhook boundary', () => {
  function fixture() {
    const fetch = vi.fn(async () => new Response('x'.repeat(20_000)))
    const runtime = edgeRuntime({ AUTOMATION_WEBHOOK_HOSTS: 'hooks.example.test' }, { fetch })
    return { fetch, worker: runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox }
  }
  it.each(['http://hooks.example.test/', 'https://127.0.0.1/', 'https://hooks.example.test.evil.test/', 'https://user:pass@hooks.example.test/', 'https://hooks.example.test:8080/'])('rejects an unapproved destination: %s', async (url) => {
    const { fetch, worker } = fixture()
    await expect(worker.callWebhook({}, { ...row, payload: { url } })).rejects.toThrow('not approved')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('prevents redirects, sets a timeout and bounds the returned response', async () => {
    const { fetch, worker } = fixture()
    const result = await worker.callWebhook({}, { ...row, payload: { url: 'https://hooks.example.test/endpoint' } })
    expect(result.result.response).toHaveLength(500)
    expect(fetch).toHaveBeenCalledWith('https://hooks.example.test/endpoint', expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }))
  })
})

// Task 8: calls and visits written to the owner's Google Calendar, and busy
// times read back. Muse from Meta reads that calendar, so an event carries a
// title, the client address for a visit and a link to the lead, nothing else.
describe('google calendar', () => {
  const google = { GOOGLE_CLIENT_ID: 'client.fixture', GOOGLE_CLIENT_SECRET: 'client secret fixture' }
  const REFRESH = 'stored refresh token fixture'
  const ACCESS = 'ya29.access.token.fixture'
  const TOKEN_URL = 'https://oauth2.googleapis.com/token'
  const CAL = 'https://www.googleapis.com/calendar/v3'
  const APPT = '0d6f3b4e-8a51-4c3e-9b0e-6a3c1d2e4f50'
  const EVENT = 'fh0d6f3b4e8a514c3e9b0e6a3c1d2e4f50'
  const integrationRow = { id: 'integration', org_id: 'company', provider: 'google_calendar', status: 'connected', metadata: { calendar_id: 'primary', email: 'owner@example.test' } }
  // Rows as the database holds them, private details included: none of it may reach Google.
  const appointmentRow = { id: APPT, org_id: 'company', client_id: 'client', booking_type_id: 'type', start_at: '2026-12-03T16:00:00+00:00', end_at: '2026-12-03T16:15:00+00:00',
    status: 'booked', source: 'agent', location: 'Phone call', notes: 'Call me at 615 555 0100 or mary@example.test about the deck quote' }
  const clientRow = { id: 'client', org_id: 'company', name: 'Mary Smith', phone: '+16155550100', email: 'mary@example.test', address: '12 Main St, Murfreesboro, TN 37130', notes: 'Gate code 4411' }
  const leadRow = { id: 'lead-1', org_id: 'company', client_id: 'client', status: 'open', title: 'Back deck repair', notes: 'Soft boards near the steps', created_at: '2026-12-02T15:00:00Z' }
  const callBody = {
    summary: 'Call: Mary Smith', description: 'https://fieldhorse.app/leads/lead-1',
    start: { dateTime: '2026-12-03T10:00:00-06:00', timeZone: 'America/Chicago' },
    end: { dateTime: '2026-12-03T10:15:00-06:00', timeZone: 'America/Chicago' },
    status: 'confirmed'
  }
  const job = (kind: string, payload: Record<string, unknown> = kind === 'gcal_busy' ? { integration_id: 'integration' } : { appointment_id: APPT, op: 'insert' }) =>
    ({ id: 'outbox', org_id: 'company', client_id: kind === 'gcal_busy' ? null : 'client', message_id: null, agent_run_id: null, run_id: null, campaign_id: null, phone_number_id: null, kind, payload, attempts: 1, max_attempts: 5 })
  type Reply = { status: number; body?: unknown }
  type CalendarOptions = {
    env?: Record<string, string>
    integration?: Record<string, unknown> | null; integrationError?: boolean
    secret?: Record<string, unknown> | null
    appointment?: Record<string, unknown> | null; appointmentError?: boolean
    // The appointment as each read finds it, in order (the last repeats): the worker reads it again just before writing.
    appointmentReads?: (Record<string, unknown> | null)[]
    type?: Record<string, unknown> | null; client?: Record<string, unknown> | null; leads?: any[]
    ref?: Record<string, unknown> | null; refs?: Record<string, unknown>[]; refSaveError?: boolean
    // A fetch that never answers in time, by host.
    hang?: 'token' | 'calendar'
    // fh_gcal_lease: granted unless refused, or it cannot be read.
    lease?: boolean | 'error'
    token?: Reply
    google?: (method: string, url: string, body: any) => Reply | undefined
  }
  function calendarFixture(o: CalendarOptions = {}) {
    const state = { integration: o.integration === undefined ? { ...integrationRow } : o.integration }
    const queries: any[] = []
    const upserts: any[] = []
    const updates: any[] = []
    let appointmentRead = 0
    // What happened, in order: lease, token and calendar calls.
    const sequence: string[] = []
    const leases: any[] = []
    const fail = { data: null, error: { message: 'unavailable' } }
    const answer = (q: any) => {
      switch (q.table) {
        case 'fh_integrations': return o.integrationError ? fail : { data: state.integration, error: null }
        case 'fh_integration_secrets': return { data: o.secret === undefined ? { refresh_token: REFRESH, org_id: 'company' } : o.secret, error: null }
        case 'fh_appointments': {
          if (o.appointmentError) return fail
          const reads = o.appointmentReads
          if (reads) return { data: reads[Math.min(appointmentRead++, reads.length - 1)], error: null }
          return { data: o.appointment === undefined ? appointmentRow : o.appointment, error: null }
        }
        case 'fh_booking_types': return { data: o.type === undefined ? { location_mode: 'phone', name: 'Phone call with a Parker representative' } : o.type, error: null }
        case 'fh_clients': return { data: o.client === undefined ? clientRow : o.client, error: null }
        case 'fh_leads': return { data: o.leads ?? [leadRow], error: null }
        case 'fh_org_settings': return { data: { timezone: 'America/Chicago', app_base_url: 'https://fieldhorse.app' }, error: null }
        case 'fh_external_refs':
          if (q.upsert) { upserts.push(q.upsert); return o.refSaveError ? fail : { data: null, error: null } }
          return { data: o.refs ?? (o.ref ? [o.ref] : []), error: null }
        case 'fh_outbox': updates.push(q.patch); return { data: null, error: null }
        default: return { data: null, error: null }
      }
    }
    const from = (table: string) => {
      const q: any = { table, columns: '', filters: {} as Record<string, unknown> }
      queries.push(q)
      const query: any = {
        select: (columns: string) => { q.columns = columns; return query },
        update: (patch: any) => { q.patch = patch; return query },
        upsert: (value: any, options: any) => { q.upsert = { value, options }; return query },
        eq: (c: string, v: unknown) => { q.filters[c] = v; return query },
        in: (c: string, v: unknown) => { q.filters[c] = v; return query },
        order: () => query, limit: () => query, single: () => query, maybeSingle: () => query,
        then: (resolve: any, reject: any) => Promise.resolve().then(() => answer(q)).then(resolve, reject)
      }
      return query
    }
    const rpc = vi.fn(async (fn: string, args: any) => {
      if (fn === 'fh_calendar_needs_reconnect') {
        const flipped = state.integration?.status === 'connected'
        if (state.integration) state.integration = { ...state.integration, status: 'expired' }
        return { data: flipped, error: null }
      }
      if (fn === 'fh_calendar_busy_replace') return { data: (args.p_busy as unknown[]).length, error: null }
      return { data: null, error: null }
    })
    // The lease is kept apart from rpc, so the reconnect and swap checks below see only those calls.
    const dbRpc = async (fn: string, args: any) => {
      if (fn !== 'fh_gcal_lease') return rpc(fn, args)
      sequence.push('lease')
      leases.push(args)
      if (o.lease === 'error') return { data: null, error: { message: 'unavailable' } }
      return { data: o.lease ?? true, error: null }
    }
    const calls: { method: string; url: string; body: any; headers: any; signal: any }[] = []
    const fetch = vi.fn(async (url: string, init: any) => {
      const method = init?.method ?? 'GET'
      const raw = typeof init?.body === 'string' ? init.body : null
      const body = raw == null ? undefined : url === TOKEN_URL ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw)
      calls.push({ method, url, body, headers: init?.headers, signal: init?.signal })
      sequence.push(url === TOKEN_URL ? 'token' : 'calendar')
      if ((o.hang === 'token' && url === TOKEN_URL) || (o.hang === 'calendar' && url.startsWith(CAL))) {
        throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
      }
      const reply: Reply = url === TOKEN_URL
        ? o.token ?? { status: 200, body: { access_token: ACCESS, expires_in: 3599, token_type: 'Bearer' } }
        : o.google?.(method, url, body) ?? (method === 'DELETE' ? { status: 204 } : { status: 200, body: { id: EVENT, status: 'confirmed' } })
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status })
    })
    const timeouts = vi.fn((ms: number) => AbortSignal.timeout(ms))
    const runtime = edgeRuntime(o.env ?? google, { fetch, AbortSignal: { timeout: timeouts } })
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    const api = () => calls.filter((c) => c.url.startsWith(CAL))
    const tokenCalls = () => calls.filter((c) => c.url === TOKEN_URL)
    const logs = () => JSON.stringify(worker.console.log.mock.calls)
    return { worker, db: { from, rpc: dbRpc }, rpc, fetch, calls, api, tokenCalls, queries, upserts, updates, state, logs, timeouts, sequence, leases }
  }
  const visit = { type: { location_mode: 'at_client_address', name: 'Free Estimate Visit' } }
  const failure = (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a failure') }, (e: any) => e)

  describe('gcal_event', () => {
    it('writes a booked call as "Call: {name}" with only a link to the lead, in the company time zone', async () => {
      const f = calendarFixture()
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ result: { provider: 'google', event_id: EVENT, action: 'insert' } })
      const [insert, ...more] = f.api()
      expect(more).toEqual([])
      expect([insert.method, insert.url]).toEqual(['POST', `${CAL}/calendars/primary/events?sendUpdates=none`])
      expect(insert.headers).toMatchObject({ Authorization: `Bearer ${ACCESS}` })
      expect(insert.body).toEqual({ id: EVENT, ...callBody })
      expect(f.upserts).toEqual([{
        value: { integration_id: 'integration', org_id: 'company', entity: 'gcal_event', external_id: EVENT, local_table: 'fh_appointments', local_id: APPT,
          raw: { calendar_id: 'primary', start: '2026-12-03T16:00:00.000Z', end: '2026-12-03T16:15:00.000Z', status: 'confirmed' }, synced_at: expect.any(String) },
        options: { onConflict: 'integration_id,entity,external_id' }
      }])
    })

    it('writes a visit as "Visit: {name}" at the client address', async () => {
      const f = calendarFixture(visit)
      await f.worker.gcalEvent(f.db, job('gcal_event'))
      expect(f.api()[0].body).toEqual({ id: EVENT, ...callBody, summary: 'Visit: Mary Smith', location: '12 Main St, Murfreesboro, TN 37130' })
      const noAddress = calendarFixture({ ...visit, client: { ...clientRow, address: '  ' } })
      await noAddress.worker.gcalEvent(noAddress.db, job('gcal_event'))
      expect(noAddress.api()[0].body).not.toHaveProperty('location')
    })

    it('never carries the client phone, email, notes or lead summary, even when the notes hold them', async () => {
      for (const options of [{}, visit]) {
        const f = calendarFixture(options)
        await f.worker.gcalEvent(f.db, job('gcal_event'))
        const sent = JSON.stringify(f.api().map((c) => c.body)) + JSON.stringify(f.upserts)
        for (const secret of ['615', '555', '0100', 'mary@', 'example.test', 'deck', 'quote', 'Soft boards', 'Gate code', 'Back deck']) expect(sent).not.toContain(secret)
        // Never even read.
        const read = f.queries.filter((q) => ['fh_clients', 'fh_appointments', 'fh_leads'].includes(q.table)).map((q) => q.columns).join(',')
        expect(read).not.toMatch(/\*|phone|email|notes|title|summary/)
      }
    })

    it('a client whose name or address is a phone number or an email does not write it', async () => {
      for (const name of ['+1 (615) 555-0100', '6155550100', 'mary@example.test', '   ', null]) {
        const f = calendarFixture({ client: { ...clientRow, name } })
        await f.worker.gcalEvent(f.db, job('gcal_event'))
        expect(f.api()[0].body.summary).toBe('Call: Customer')
      }
      for (const address of ['Text me at 615.555.0100', 'mary@example.test']) {
        const f = calendarFixture({ ...visit, client: { ...clientRow, address } })
        await f.worker.gcalEvent(f.db, job('gcal_event'))
        expect(f.api()[0].body).not.toHaveProperty('location')
      }
    })

    it('links to the newest open lead, else the newest lead, else the client\'s conversation', async () => {
      const lost = { ...leadRow, id: 'lead-0', status: 'lost' }
      const open = calendarFixture({ leads: [lost, { ...leadRow, id: 'lead-2' }] })
      await open.worker.gcalEvent(open.db, job('gcal_event'))
      expect(open.api()[0].body.description).toBe('https://fieldhorse.app/leads/lead-2')
      const closed = calendarFixture({ leads: [lost] })
      await closed.worker.gcalEvent(closed.db, job('gcal_event'))
      expect(closed.api()[0].body.description).toBe('https://fieldhorse.app/leads/lead-0')
      const none = calendarFixture({ leads: [] })
      await none.worker.gcalEvent(none.db, job('gcal_event'))
      expect(none.api()[0].body.description).toBe('https://fieldhorse.app/inbox?client=client')
      const leadQuery = open.queries.find((q) => q.table === 'fh_leads')
      expect(leadQuery.filters).toMatchObject({ org_id: 'company', client_id: 'client' })
    })

    it('writes to the calendar the connection names', async () => {
      const f = calendarFixture({ integration: { ...integrationRow, metadata: { calendar_id: 'owner@example.test' } } })
      await f.worker.gcalEvent(f.db, job('gcal_event'))
      expect(f.api()[0].url).toBe(`${CAL}/calendars/owner%40example.test/events?sendUpdates=none`)
    })

    it('an appointment already on the calendar is patched in place', async () => {
      const f = calendarFixture({ ref: { external_id: EVENT, raw: { status: 'confirmed' } } })
      expect((await f.worker.gcalEvent(f.db, job('gcal_event', { appointment_id: APPT, op: 'patch' }))).result).toEqual({ provider: 'google', event_id: EVENT, action: 'patch' })
      const [patch, ...more] = f.api()
      expect(more).toEqual([])
      expect([patch.method, patch.url]).toEqual(['PATCH', `${CAL}/calendars/primary/events/${EVENT}?sendUpdates=none`])
      expect(patch.body).toEqual({ ...callBody, location: '' })
      expect(f.upserts).toHaveLength(1)
    })

    it('a patch clears an old address: location is empty when there is none, the address when there is', async () => {
      const ref = { external_id: EVENT, raw: { status: 'confirmed' } }
      const none = calendarFixture({ ...visit, ref, client: { ...clientRow, address: null } })
      await none.worker.gcalEvent(none.db, job('gcal_event'))
      expect(none.api()[0]).toMatchObject({ method: 'PATCH', body: { summary: 'Visit: Mary Smith', location: '' } })
      const some = calendarFixture({ ...visit, ref })
      await some.worker.gcalEvent(some.db, job('gcal_event'))
      expect(some.api()[0].body.location).toBe('12 Main St, Murfreesboro, TN 37130')
      // A first write never sends an empty location.
      const first = calendarFixture({ ...visit, client: { ...clientRow, address: null } })
      await first.worker.gcalEvent(first.db, job('gcal_event'))
      expect(first.api()[0].body).not.toHaveProperty('location')
    })

    it('only a visit at the client address, or an appointment with no booking type, carries the address', async () => {
      for (const [type, summary, address] of [
        [{ location_mode: 'at_client_address' }, 'Visit: Mary Smith', true], [null, 'Visit: Mary Smith', true],
        [{ location_mode: 'video' }, 'Visit: Mary Smith', false], [{ location_mode: 'office' }, 'Visit: Mary Smith', false],
        [{ location_mode: 'something new' }, 'Visit: Mary Smith', false], [{ location_mode: 'phone' }, 'Call: Mary Smith', false]
      ] as const) {
        const f = calendarFixture({ type })
        await f.worker.gcalEvent(f.db, job('gcal_event'))
        const body = f.api()[0].body
        expect(body.summary).toBe(summary)
        if (address) expect(body.location).toBe('12 Main St, Murfreesboro, TN 37130')
        else expect(body).not.toHaveProperty('location')
      }
      const untyped = calendarFixture({ appointment: { ...appointmentRow, booking_type_id: null } })
      await untyped.worker.gcalEvent(untyped.db, job('gcal_event'))
      expect(untyped.api()[0].body).toMatchObject({ summary: 'Visit: Mary Smith', location: '12 Main St, Murfreesboro, TN 37130' })
      expect(untyped.queries.some((q) => q.table === 'fh_booking_types')).toBe(false)
    })

    it('a first write that finds the event already there patches it, so a retry never writes it twice', async () => {
      const f = calendarFixture({ google: (method) => (method === 'POST' ? { status: 409, body: { error: { code: 409, message: 'The requested identifier already exists.' } } } : undefined) })
      expect((await f.worker.gcalEvent(f.db, job('gcal_event'))).result.action).toBe('patch')
      expect(f.api().map((c) => c.method)).toEqual(['POST', 'PATCH'])
      expect(f.upserts).toHaveLength(1)
    })

    it('a patch that finds the event gone writes it again', async () => {
      for (const status of [404, 410]) {
        const f = calendarFixture({ ref: { external_id: EVENT, raw: { status: 'confirmed' } }, google: (method) => (method === 'PATCH' ? { status } : undefined) })
        expect((await f.worker.gcalEvent(f.db, job('gcal_event'))).result.action).toBe('insert')
        expect(f.api().map((c) => c.method)).toEqual(['PATCH', 'POST'])
      }
    })

    it('the appointment as it is now decides, whatever the job says', async () => {
      const f = calendarFixture({ appointment: { ...appointmentRow, status: 'cancelled' } })
      await f.worker.gcalEvent(f.db, job('gcal_event', { appointment_id: APPT, op: 'insert' }))
      expect(f.api().map((c) => c.method)).toEqual(['DELETE'])
    })

    it('a cancelled appointment removes the event; one already gone counts as done', async () => {
      for (const [status, appointment] of [[204, { ...appointmentRow, status: 'cancelled' }], [410, { ...appointmentRow, status: 'rescheduled' }], [404, null]] as const) {
        const f = calendarFixture({ appointment, ref: { external_id: EVENT, raw: { calendar_id: 'primary', start: 'x', end: 'y', status: 'confirmed' } }, google: (method) => (method === 'DELETE' ? { status } : undefined) })
        const result = await f.worker.gcalEvent(f.db, job('gcal_event', { appointment_id: APPT, op: 'cancel' }))
        expect(result).toEqual({ result: { provider: 'google', event_id: EVENT, action: 'cancel', ...(status === 204 ? {} : { already_gone: true }) } })
        const [del, ...more] = f.api()
        expect(more).toEqual([])
        expect([del.method, del.url, del.body]).toEqual(['DELETE', `${CAL}/calendars/primary/events/${EVENT}?sendUpdates=none`, undefined])
        expect(f.upserts.map((u) => u.value.raw.status)).toEqual(['cancelled'])
      }
    })

    it('a cancel for an event that was never written needs nothing more', async () => {
      const f = calendarFixture({ appointment: { ...appointmentRow, status: 'cancelled' }, google: () => ({ status: 404 }) })
      expect((await f.worker.gcalEvent(f.db, job('gcal_event'))).result).toMatchObject({ action: 'cancel', already_gone: true })
      expect(f.upserts).toEqual([])
    })

    it('a Jobber visit is never written, and no token is asked for', async () => {
      const f = calendarFixture({ appointment: { ...appointmentRow, source: 'jobber' } })
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ result: { skipped: 'jobber visit' } })
      expect(f.fetch).not.toHaveBeenCalled()
    })

    it('reads the appointment within the company only', async () => {
      const f = calendarFixture()
      await f.worker.gcalEvent(f.db, job('gcal_event'))
      for (const table of ['fh_appointments', 'fh_clients', 'fh_booking_types', 'fh_integrations', 'fh_org_settings']) {
        expect(f.queries.find((q) => q.table === table).filters, table).toMatchObject({ org_id: 'company' })
      }
      expect(f.queries.find((q) => q.table === 'fh_external_refs').filters).toEqual({ integration_id: 'integration', entity: 'gcal_event', local_table: 'fh_appointments', local_id: APPT })
    })

    it('a job with no appointment id fails for good before any Google call', async () => {
      for (const payload of [{}, { appointment_id: 'not an id' }]) {
        const f = calendarFixture()
        expect(await failure(f.worker.gcalEvent(f.db, job('gcal_event', payload)))).toMatchObject({ retryable: false })
        expect(f.fetch).not.toHaveBeenCalled()
      }
    })

    it('a reference that cannot be saved is tried again, and the retry patches instead of writing twice', async () => {
      const first = calendarFixture({ refSaveError: true })
      const error = await failure(first.worker.gcalEvent(first.db, job('gcal_event')))
      expect(error.message).toContain('calendar reference')
      expect(error.retryable).not.toBe(false)
      expect(first.api().map((c) => c.method)).toEqual(['POST'])
      // The retry: still no reference, and Google already has the event under the fixed id.
      const retry = calendarFixture({ google: (method) => (method === 'POST' ? { status: 409, body: { error: { code: 409, message: 'The requested identifier already exists.' } } } : undefined) })
      expect((await retry.worker.gcalEvent(retry.db, job('gcal_event'))).result).toEqual({ provider: 'google', event_id: EVENT, action: 'patch' })
      expect(retry.api().map((c) => [c.method, c.url])).toEqual([
        ['POST', `${CAL}/calendars/primary/events?sendUpdates=none`], ['PATCH', `${CAL}/calendars/primary/events/${EVENT}?sendUpdates=none`]])
      expect(retry.upserts).toHaveLength(1)
      expect(retry.upserts[0].value).toMatchObject({ external_id: EVENT, raw: { status: 'confirmed' } })
    })

    it('an appointment that changed while its event was built is not written: tried again', async () => {
      const moved = { ...appointmentRow, start_at: '2026-12-03T17:00:00+00:00', end_at: '2026-12-03T17:15:00+00:00' }
      for (const reads of [[appointmentRow, moved], [appointmentRow, { ...appointmentRow, status: 'cancelled' }], [appointmentRow, null],
        [{ ...appointmentRow, status: 'cancelled' }, appointmentRow]]) {
        const f = calendarFixture({ appointmentReads: reads })
        const error = await failure(f.worker.gcalEvent(f.db, job('gcal_event')))
        expect(error.message).toContain('appointment changed')
        expect(error.retryable).not.toBe(false)
        expect(f.api()).toEqual([])
        expect(f.upserts).toEqual([])
      }
      // The same time written in another form is the same time.
      const same = calendarFixture({ appointmentReads: [appointmentRow, { ...appointmentRow, start_at: '2026-12-03T16:00:00Z', end_at: '2026-12-03T10:15:00-06:00' }] })
      expect((await same.worker.gcalEvent(same.db, job('gcal_event'))).result.action).toBe('insert')
      const reread = same.queries.filter((q) => q.table === 'fh_appointments')
      expect(reread).toHaveLength(2)
      expect(reread[1].filters).toEqual({ id: APPT, org_id: 'company' })
    })

    describe('cancelled and booked again', () => {
      const conflict = { status: 409, body: { error: { code: 409, message: 'The requested identifier already exists.' } } }
      const cancelledRef = { external_id: EVENT, raw: { calendar_id: 'primary', start: 'x', end: 'y', status: 'cancelled' }, created_at: '2026-12-01T10:00:00Z' }
      const liveRef = { external_id: EVENT, raw: { calendar_id: 'primary', start: 'x', end: 'y', status: 'confirmed' }, created_at: '2026-12-01T10:00:00Z' }
      const NEW_ID = `${EVENT}r1`

      it('a patch finding the event gone, then an insert refused as taken, writes it under a new id and keeps that id', async () => {
        // PATCH 410, then POST with the fixed id 409, then POST with the new id answers.
        let posts = 0
        const g = calendarFixture({ ref: liveRef, google: (method) => (method === 'PATCH' ? { status: 410 } : method === 'POST' && ++posts === 1 ? conflict : undefined) })
        expect((await g.worker.gcalEvent(g.db, job('gcal_event'))).result).toEqual({ provider: 'google', event_id: NEW_ID, action: 'insert' })
        expect(g.api().map((c) => [c.method, c.body?.id])).toEqual([['PATCH', undefined], ['POST', EVENT], ['POST', NEW_ID]])
        // The old reference no longer stands for a live event, so busy times never take it out.
        expect(g.upserts.map((u) => [u.value.external_id, u.value.raw.status])).toEqual([[NEW_ID, 'confirmed'], [EVENT, 'cancelled']])
      })

      it('booked again after a cancel: the fixed id is taken by the removed event, so it goes up under a new id', async () => {
        let posts = 0
        const f = calendarFixture({ ref: cancelledRef, google: (method) => (method === 'POST' && ++posts === 1 ? conflict : method === 'PATCH' ? { status: 404 } : undefined) })
        expect((await f.worker.gcalEvent(f.db, job('gcal_event'))).result).toEqual({ provider: 'google', event_id: NEW_ID, action: 'insert' })
        expect(f.api().map((c) => [c.method, c.body?.id ?? c.url.split('/events/')[1]])).toEqual([['POST', EVENT], ['PATCH', `${EVENT}?sendUpdates=none`], ['POST', NEW_ID]])
        expect(f.upserts.map((u) => [u.value.external_id, u.value.raw.status])).toEqual([[NEW_ID, 'confirmed']])
      })

      it('uses the stored id from then on, for writes and for a cancel', async () => {
        const refs = [{ external_id: NEW_ID, raw: { status: 'confirmed' }, created_at: '2026-12-02T10:00:00Z' }, cancelledRef]
        const write = calendarFixture({ refs })
        expect((await write.worker.gcalEvent(write.db, job('gcal_event'))).result).toEqual({ provider: 'google', event_id: NEW_ID, action: 'patch' })
        expect(write.api().map((c) => [c.method, c.url])).toEqual([['PATCH', `${CAL}/calendars/primary/events/${NEW_ID}?sendUpdates=none`]])
        const cancel = calendarFixture({ refs, appointment: { ...appointmentRow, status: 'cancelled' } })
        await cancel.worker.gcalEvent(cancel.db, job('gcal_event'))
        expect(cancel.api().map((c) => [c.method, c.url])).toEqual([['DELETE', `${CAL}/calendars/primary/events/${NEW_ID}?sendUpdates=none`]])
        // A second rebook after that takes the next id.
        let posts = 0
        const again = calendarFixture({ refs: [{ ...refs[0], raw: { status: 'cancelled' } }, cancelledRef],
          google: (method) => (method === 'POST' && ++posts === 1 ? conflict : method === 'PATCH' ? { status: 410 } : undefined) })
        expect((await again.worker.gcalEvent(again.db, job('gcal_event'))).result.event_id).toBe(`${EVENT}r2`)
      })

      it('a new id Google already has (a lost answer) is patched, and nothing ever loops', async () => {
        let posts = 0
        const lost = calendarFixture({ ref: liveRef, google: (method) => (method === 'PATCH' && posts === 0 ? { status: 404 } : method === 'POST' ? (++posts, conflict) : undefined) })
        expect((await lost.worker.gcalEvent(lost.db, job('gcal_event'))).result).toEqual({ provider: 'google', event_id: NEW_ID, action: 'patch' })
        expect(lost.api().map((c) => c.method)).toEqual(['PATCH', 'POST', 'POST', 'PATCH'])
        // Google refusing every step: four calls at most, then a final 404 fails the job for good (the next change queues it again).
        const stuck = calendarFixture({ ref: liveRef, google: (method) => (method === 'PATCH' ? { status: 404 } : conflict) })
        const error = await failure(stuck.worker.gcalEvent(stuck.db, job('gcal_event')))
        expect(error.message).toContain('google 404')
        expect(error.retryable).toBe(false)
        expect(stuck.api()).toHaveLength(4)
        expect(stuck.upserts).toEqual([])
      })

      it('a stored id that is not a Google event id is never put in an address', async () => {
        const f = calendarFixture({ ref: { external_id: '../../calendars/other/events/x', raw: { status: 'confirmed' } } })
        await f.worker.gcalEvent(f.db, job('gcal_event'))
        expect(f.api()[0].url).toBe(`${CAL}/calendars/primary/events?sendUpdates=none`)
        expect(f.api()[0].body.id).toBe(EVENT)
      })
    })
  })

  describe('one write per appointment at a time', () => {
    it('asks for the appointment\'s lease with the job\'s id before the token and before any write', async () => {
      const f = calendarFixture()
      expect((await f.worker.gcalEvent(f.db, job('gcal_event'))).result.action).toBe('insert')
      expect(f.leases).toEqual([{ p_outbox_id: 'outbox' }])
      expect(f.sequence).toEqual(['lease', 'token', 'calendar'])
      const cancel = calendarFixture({ appointment: { ...appointmentRow, status: 'cancelled' } })
      await cancel.worker.gcalEvent(cancel.db, job('gcal_event'))
      expect(cancel.sequence).toEqual(['lease', 'token', 'calendar'])
    })

    it('another write for the appointment running: the job waits a minute, with no token and no write', async () => {
      const f = calendarFixture({ lease: false })
      const before = Date.now()
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ deferred: true })
      expect(f.fetch).not.toHaveBeenCalled()
      expect(f.upserts).toEqual([])
      expect(f.updates).toHaveLength(1)
      expect(f.updates[0]).toMatchObject({ status: 'queued', locked_at: null, locked_by: null, attempts: 0, last_error: 'another calendar write for this appointment is running' })
      const wait = Date.parse(f.updates[0].next_attempt_at) - before
      expect(wait).toBeGreaterThanOrEqual(60_000 - 1000)
      expect(wait).toBeLessThanOrEqual(60_000 + 5000)
    })

    it('a lease that cannot be read is tried again, never written past', async () => {
      const f = calendarFixture({ lease: 'error' })
      expect((await failure(f.worker.gcalEvent(f.db, job('gcal_event')))).retryable).not.toBe(false)
      expect(f.fetch).not.toHaveBeenCalled()
    })

    it('nothing to write needs no lease: a Jobber visit, a company not connected, a busy sync', async () => {
      const jobber = calendarFixture({ appointment: { ...appointmentRow, source: 'jobber' } })
      await jobber.worker.gcalEvent(jobber.db, job('gcal_event'))
      const off = calendarFixture({ integration: null })
      await off.worker.gcalEvent(off.db, job('gcal_event'))
      const busy = calendarFixture({ google: () => ({ status: 200, body: { calendars: { primary: { busy: [] } } } }) })
      await busy.worker.gcalBusy(busy.db, job('gcal_busy'))
      for (const f of [jobber, off, busy]) expect(f.leases).toEqual([])
    })
  })

  describe('gcal_busy', () => {
    const busy = [{ start: '2026-12-03T15:00:00Z', end: '2026-12-03T16:00:00Z' }, { start: '2026-12-04T18:00:00Z', end: '2026-12-04T19:30:00Z' }]
    const freeBusy = (calendars: Record<string, unknown>) => (_method: string, url: string) => (url === `${CAL}/freeBusy` ? { status: 200, body: { kind: 'calendar#freeBusy', calendars } } : undefined)

    it('reads 21 days of busy times and replaces the company\'s rows through one call', async () => {
      const f = calendarFixture({ google: freeBusy({ primary: { busy } }) })
      const before = Date.now()
      expect(await f.worker.gcalBusy(f.db, job('gcal_busy'))).toEqual({ result: { busy: 2 } })
      const [call, ...more] = f.api()
      expect(more).toEqual([])
      expect([call.method, call.url]).toEqual(['POST', `${CAL}/freeBusy`])
      expect(call.headers).toMatchObject({ Authorization: `Bearer ${ACCESS}` })
      expect(call.body.items).toEqual([{ id: 'primary' }])
      expect(Date.parse(call.body.timeMax) - Date.parse(call.body.timeMin)).toBe(21 * 86_400_000)
      expect(Math.abs(Date.parse(call.body.timeMin) - before)).toBeLessThan(5000)
      expect(f.rpc.mock.calls).toEqual([['fh_calendar_busy_replace', { p_org_id: 'company', p_busy: busy, p_synced_at: call.body.timeMin }]])
    })

    it('only start and end reach the database', async () => {
      const f = calendarFixture({ google: freeBusy({ primary: { busy: busy.map((b) => ({ ...b, summary: 'Doctor' })) } }) })
      await f.worker.gcalBusy(f.db, job('gcal_busy'))
      expect(f.rpc.mock.calls[0][1].p_busy).toEqual(busy)
    })

    it('takes the one calendar in the answer when Google names it by address', async () => {
      const f = calendarFixture({ google: freeBusy({ 'owner@example.test': { busy } }) })
      expect((await f.worker.gcalBusy(f.db, job('gcal_busy'))).result).toEqual({ busy: 2 })
    })

    it('a calendar error, or no calendar in the answer, is tried again and never swaps in an empty set', async () => {
      for (const calendars of [{ primary: { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] } }, {}, { a: { busy }, b: { busy } }]) {
        const f = calendarFixture({ google: freeBusy(calendars) })
        const error = await failure(f.worker.gcalBusy(f.db, job('gcal_busy')))
        expect(error.retryable).not.toBe(false)
        expect(f.rpc).not.toHaveBeenCalled()
      }
    })
  })

  describe('timeouts and order', () => {
    it('every Google call gives up after 10 seconds', async () => {
      const f = calendarFixture({ google: (method, url) => (url.endsWith('/freeBusy') ? { status: 200, body: { calendars: { primary: { busy: [] } } } } : undefined) })
      const tokens = new Map()
      await f.worker.gcalEvent(f.db, job('gcal_event'), tokens)
      await f.worker.gcalBusy(f.db, job('gcal_busy'), tokens)
      expect(f.calls.map((c) => c.url.startsWith(CAL) ? 'calendar' : 'token')).toEqual(['token', 'calendar', 'calendar'])
      expect(f.timeouts.mock.calls).toEqual([[10_000], [10_000], [10_000]])
      f.timeouts.mock.results.forEach((r, i) => expect(f.calls[i].signal).toBe(r.value))
    })

    it('a Google call that hangs is tried again, never failed for good', async () => {
      for (const hang of ['token', 'calendar'] as const) {
        for (const kind of ['gcal_event', 'gcal_busy']) {
          const f = calendarFixture({ hang })
          const run = kind === 'gcal_event' ? f.worker.gcalEvent : f.worker.gcalBusy
          const error = await failure(run(f.db, job(kind)))
          expect(error.retryable).not.toBe(false)
          expect(f.rpc).not.toHaveBeenCalled()
          expect(f.upserts).toEqual([])
        }
      }
    })

    it('a claimed batch runs calendar jobs after every other job', async () => {
      const ids = { cal1: 'a0000000-0000-4000-8000-000000000001', cal2: 'a0000000-0000-4000-8000-000000000002' }
      const claimed = [
        { ...job('gcal_event', { appointment_id: ids.cal1 }), id: 'cal-1' }, { ...row, id: 'push-1', kind: 'push', payload: {} },
        { ...job('gcal_busy'), id: 'cal-2' }, { ...row, id: 'push-2', kind: 'push', payload: {} }
      ]
      let claims = 0
      const completed: string[] = []
      const query: any = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) }
      const db = {
        from: () => query,
        rpc: vi.fn(async (fn: string, args: any) => {
          if (fn === 'fh_outbox_claim') return { data: claims++ === 0 ? claimed : [], error: null }
          if (fn === 'fh_outbox_complete') completed.push(args.p_id)
          return { data: null, error: null }
        })
      }
      const runtime = edgeRuntime({ WORKER_SECRET: 'secret', ...google })
      runtime.createClient.mockReturnValue(db as any)
      const response = await runtime.endpoint('automation-worker')(new Request('https://example.test/worker', { method: 'POST', headers: { authorization: 'Bearer secret' } }))
      expect(response.status).toBe(200)
      expect(completed).toEqual(['push-1', 'push-2', 'cal-1', 'cal-2'])
    })
  })

  describe('tokens and reconnects', () => {
    it('exchanges the stored refresh token, once per invocation', async () => {
      const f = calendarFixture({ google: (method, url) => (url.endsWith('/freeBusy') ? { status: 200, body: { calendars: { primary: { busy: [] } } } } : undefined) })
      const tokens = new Map()
      await f.worker.gcalEvent(f.db, job('gcal_event'), tokens)
      await f.worker.gcalBusy(f.db, job('gcal_busy'), tokens)
      expect(f.tokenCalls()).toHaveLength(1)
      expect(f.tokenCalls()[0]).toMatchObject({ method: 'POST', body: { client_id: 'client.fixture', client_secret: 'client secret fixture', refresh_token: REFRESH, grant_type: 'refresh_token' } })
      expect(f.queries.find((q) => q.table === 'fh_integration_secrets').filters).toEqual({ integration_id: 'integration' })
      // A new invocation asks again: nothing is kept between runs.
      await f.worker.gcalEvent(f.db, job('gcal_event'))
      expect(f.tokenCalls()).toHaveLength(2)
    })

    it('the worker runs both calendar kinds', async () => {
      const f = calendarFixture({ google: (method, url) => (url.endsWith('/freeBusy') ? { status: 200, body: { calendars: { primary: { busy: [] } } } } : undefined) })
      expect((await f.worker.process(f.db, job('gcal_event'))).result.action).toBe('insert')
      expect((await f.worker.process(f.db, job('gcal_busy'))).result).toEqual({ busy: 0 })
    })

    it('a company not connected, or needing a reconnect, is skipped with no token and no call', async () => {
      for (const integration of [null, { ...integrationRow, status: 'expired' }, { ...integrationRow, status: 'disconnected' }, { ...integrationRow, status: 'error' }]) {
        for (const kind of ['gcal_event', 'gcal_busy']) {
          const f = calendarFixture({ integration })
          const run = kind === 'gcal_event' ? f.worker.gcalEvent : f.worker.gcalBusy
          expect(await run(f.db, job(kind))).toEqual({ result: { skipped: 'calendar not connected' } })
          expect(f.fetch).not.toHaveBeenCalled()
          expect(f.rpc).not.toHaveBeenCalled()
          expect(f.queries.find((q) => q.table === 'fh_integrations').filters).toEqual({ org_id: 'company', provider: 'google_calendar' })
        }
      }
    })

    it('invalid_grant marks the connection for a reconnect once, and later jobs are skipped', async () => {
      const f = calendarFixture({ token: { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } })
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ result: { skipped: 'calendar needs reconnect' } })
      expect(f.rpc.mock.calls).toEqual([['fh_calendar_needs_reconnect', { p_org_id: 'company', p_integration_id: 'integration', p_reason: 'invalid_grant' }]])
      expect(f.api()).toEqual([])
      f.fetch.mockClear()
      expect(await f.worker.gcalBusy(f.db, job('gcal_busy'))).toEqual({ result: { skipped: 'calendar not connected' } })
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ result: { skipped: 'calendar not connected' } })
      expect(f.fetch).not.toHaveBeenCalled()
      expect(f.rpc).toHaveBeenCalledTimes(1)
    })

    it('a 401 from Google marks the connection for a reconnect too', async () => {
      for (const kind of ['gcal_event', 'gcal_busy']) {
        const f = calendarFixture({ google: () => ({ status: 401, body: { error: { code: 401, message: 'Invalid Credentials' } } }) })
        const run = kind === 'gcal_event' ? f.worker.gcalEvent : f.worker.gcalBusy
        expect(await run(f.db, job(kind))).toEqual({ result: { skipped: 'calendar needs reconnect' } })
        expect(f.rpc.mock.calls).toEqual([['fh_calendar_needs_reconnect', { p_org_id: 'company', p_integration_id: 'integration', p_reason: 'google 401' }]])
        expect(f.upserts).toEqual([])
      }
    })

    it('uses a stored token only when it belongs to the job\'s company and its connection; otherwise skips and logs', async () => {
      for (const [integration, secret] of [
        [integrationRow, { refresh_token: REFRESH, org_id: 'another company' }],
        [integrationRow, { refresh_token: REFRESH, org_id: null }],
        [integrationRow, { refresh_token: REFRESH }],
        [{ ...integrationRow, org_id: 'another company' }, { refresh_token: REFRESH, org_id: 'company' }]
      ] as const) {
        for (const kind of ['gcal_event', 'gcal_busy']) {
          const f = calendarFixture({ integration, secret })
          const run = kind === 'gcal_event' ? f.worker.gcalEvent : f.worker.gcalBusy
          expect(await run(f.db, job(kind))).toEqual({ result: { skipped: 'calendar token belongs to another company' } })
          expect(f.fetch).not.toHaveBeenCalled()
          expect(f.rpc).not.toHaveBeenCalled()
          expect(f.logs()).toContain('calendar token belongs to another company')
          expect(f.logs()).not.toContain(REFRESH)
        }
      }
    })

    it('a connection with no refresh token needs a reconnect', async () => {
      for (const secret of [null, { refresh_token: null, org_id: 'company' }, { refresh_token: '', org_id: 'company' }]) {
        const f = calendarFixture({ secret })
        expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ result: { skipped: 'calendar needs reconnect' } })
        expect(f.rpc.mock.calls[0][1].p_reason).toBe('no refresh token')
        expect(f.fetch).not.toHaveBeenCalled()
      }
    })

    it('Google refusing the app itself, or failing, is tried again and never asks the owner to reconnect', async () => {
      for (const token of [{ status: 401, body: { error: 'invalid_client' } }, { status: 500, body: {} }]) {
        const f = calendarFixture({ token })
        const error = await failure(f.worker.gcalEvent(f.db, job('gcal_event')))
        expect(error.message).toContain(`google token ${token.status}`)
        expect(error.retryable).not.toBe(false)
        expect(f.rpc).not.toHaveBeenCalled()
      }
    })

    it('rate limits and server errors retry; other refusals fail for good', async () => {
      const reason = (r: string) => ({ error: { code: 403, message: r, errors: [{ domain: 'usageLimits', reason: r }] } })
      for (const [status, body, retryable] of [[429, {}, true], [500, {}, true], [503, {}, true], [403, reason('rateLimitExceeded'), true],
        [403, reason('userRateLimitExceeded'), true], [403, reason('quotaExceeded'), true], [403, reason('forbiddenForNonOrganizer'), false], [400, { error: { message: 'Bad Request' } }, false]] as const) {
        const f = calendarFixture({ google: () => ({ status, body }) })
        const error = await failure(f.worker.gcalEvent(f.db, job('gcal_event')))
        expect(error.message).toContain(`google ${status}`)
        expect(error.retryable !== false).toBe(retryable)
        expect(f.upserts).toEqual([])
        expect(f.rpc).not.toHaveBeenCalled()
      }
    })

    it('waits 30 minutes for the Google client to be configured, touching nothing else', async () => {
      const f = calendarFixture({ env: {} })
      const before = Date.now()
      expect(await f.worker.gcalEvent(f.db, job('gcal_event'))).toEqual({ deferred: true })
      expect(f.fetch).not.toHaveBeenCalled()
      expect(f.updates).toHaveLength(1)
      expect(f.updates[0]).toMatchObject({ status: 'queued', last_error: expect.stringContaining('GOOGLE_CLIENT_ID') })
      expect(Date.parse(f.updates[0].next_attempt_at) - before).toBeGreaterThanOrEqual(30 * 60_000 - 1000)
    })

    it('an unreadable connection is tried again', async () => {
      const f = calendarFixture({ integrationError: true })
      expect((await failure(f.worker.gcalEvent(f.db, job('gcal_event')))).retryable).not.toBe(false)
      expect(f.fetch).not.toHaveBeenCalled()
    })

    it('never logs or returns a token or the client secret', async () => {
      const runs = [
        calendarFixture(), calendarFixture({ token: { status: 400, body: { error: 'invalid_grant' } } }),
        calendarFixture({ google: () => ({ status: 500, body: { error: { message: 'Backend Error' } } }) }),
        calendarFixture({ token: { status: 401, body: { error: 'invalid_client', error_description: 'The OAuth client was not found.' } } })
      ]
      for (const f of runs) {
        const outcome = await f.worker.gcalEvent(f.db, job('gcal_event')).catch((e: any) => ({ error: e.message }))
        const seen = JSON.stringify(outcome) + f.logs() + JSON.stringify(f.rpc.mock.calls) + JSON.stringify(f.upserts)
        for (const secret of [REFRESH, ACCESS, 'client secret fixture']) expect(seen).not.toContain(secret)
      }
    })
  })
})
