import { describe, expect, it, vi } from 'vitest'
import { edgeRuntime } from './edgeRuntimeTestUtils'

const row = { id: 'outbox', org_id: 'company', client_id: 'client', message_id: 'message', agent_run_id: 'run', payload: {}, attempts: 1 }
const inbound = (body: string, day: number) => ({ channel: 'sms', direction: 'inbound', body, created_at: `2026-10-${day}T12:00:00Z` })
function agentFixture(options: { history?: any[]; historyError?: boolean; countError?: boolean; escalation?: boolean; run?: Record<string, unknown>; content?: any[] } = {}) {
  const rpc = vi.fn(async (fn: string) => ({ data: fn === 'fh_client_ctx' ? { client: {}, job: {} } : 'fixture', error: null }))
  const writes: any[] = []
  const from = (table: string) => {
    let head = false
    let patch: any
    const query: any = {
      select: (_: string, opts: any) => { head = !!opts?.head; return query },
      update: (value: any) => { patch = value; writes.push(value); return query },
      eq: () => query, neq: () => query, order: () => query, gte: () => query, limit: () => query, single: () => query, maybeSingle: () => query,
      then: (resolve: any) => {
        if (patch) return Promise.resolve({ data: { id: "run" }, error: null }).then(resolve)
        if (table === 'fh_agent_runs') return Promise.resolve({ data: { id: 'run', org_id: 'company', client_id: 'client', agent_id: 'agent', status: 'pending', mode: 'auto', ...options.run } }).then(resolve)
        if (table === 'fh_agents') return Promise.resolve({ data: { id: 'agent', status: 'active', name: 'Fixture', autonomy: 'auto', guardrails: { escalate_keywords: ['lawyer'], max_messages_per_client_per_day: 3 } } }).then(resolve)
        return Promise.resolve(head ? { count: options.countError ? null : 0, error: options.countError ? { message: 'unavailable' } : null } : {
          data: options.history ?? [inbound('hello', 31)], error: options.historyError ? { message: 'unavailable' } : null
        }).then(resolve)
      }
    }
    return query
  }
  const content: any[] = options.content ?? [{ type: 'tool_use', name: 'propose_message', input: { channel: 'sms', body: 'A draft reply' } }]
  if (options.escalation) content.push({ type: 'tool_use', name: 'escalate', input: { summary: 'Owner review required' } } as any)
  const fetch = vi.fn(async () => new Response(JSON.stringify({ content }), { status: 200 }))
  const runtime = edgeRuntime({ ANTHROPIC_API_KEY: 'fixture' }, { fetch })
  const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
  return { worker, db: { from, rpc }, rpc, fetch, writes }
}

describe('automation worker guardrails', () => {
  it('checks the most recent client message without reversing the original history', async () => {
    const history = [inbound('Please speak to my lawyer', 31), inbound('Hello', 30)]
    const fixture = agentFixture({ history })
    const result = await fixture.worker.runAgent(fixture.db, row)
    expect(result.result).toEqual({ status: 'proposed', reason: 'escalation keyword in last client message' })
    expect(history[0].body).toContain('lawyer')
    expect(fixture.rpc.mock.calls.some(([name]) => name === 'fh_agent_run_approve')).toBe(false)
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

  // dead-ends-7: the owner's alerts open the client's conversation, not the
  // whole Inbox. A run with no conversation keeps the client link, which
  // the Inbox opens as that client's conversation.
  it('links each alert to the client\'s conversation', async () => {
    const links = (f: ReturnType<typeof agentFixture>) => f.rpc.mock.calls
      .filter((c: any[]) => c[0] === 'fh_notify_org').map((c: any[]) => c[1]?.p_link)
    const draft = agentFixture({ run: { conversation_id: 'conv-1', mode: 'draft' } })
    await draft.worker.runAgent(draft.db, row)
    expect(links(draft)).toEqual(['/inbox/conv-1'])

    const escalated = agentFixture({
      run: { conversation_id: 'conv-1' },
      content: [
        { type: 'tool_use', name: 'create_task', input: { text: 'Call back about the price' } },
        { type: 'tool_use', name: 'escalate', input: { summary: 'Price question' } }
      ]
    })
    expect((await escalated.worker.runAgent(escalated.db, row)).result.status).toBe('escalated')
    expect(links(escalated)).toEqual(['/inbox/conv-1', '/inbox/conv-1'])

    const loose = agentFixture({ run: { mode: 'draft' } })
    await loose.worker.runAgent(loose.db, row)
    expect(links(loose)).toEqual(['/inbox?client=client'])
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

describe('booked call to the owner', () => {
  const twilio = { TWILIO_ACCOUNT_SID: 'ACfixture', TWILIO_AUTH_TOKEN: 'fixture' }
  const message = { id: 'message', org_id: 'company', client_id: 'client', status: 'queued', from_address: '+16155550199', to_address: '+16155550100' }
  async function ringFor(number: { data: any; error: any }, payload: Record<string, unknown> = {}) {
    const fetch = vi.fn(async (_url: string, _init: any) => new Response(JSON.stringify({ sid: 'CAfixture', status: 'queued' }), { status: 201 }))
    const runtime = edgeRuntime(twilio, { fetch })
    const worker = runtime.load('automation-worker/index.ts', { './lib.ts': runtime.shared }).sandbox
    const lookups: any[] = []
    const from = (table: string) => {
      const q: any = { table, filters: {} }
      lookups.push(q)
      const query: any = {
        select: () => query, eq: (c: string, v: unknown) => { q.filters[c] = v; return query },
        single: async () => ({ data: message, error: null }),
        maybeSingle: async () => number
      }
      return query
    }
    await worker.placeCall({ from }, { ...row, kind: 'call', phone_number_id: 'number', payload: { owner_to: '+16294019356', ...payload } })
    return { timeout: new URLSearchParams(fetch.mock.calls[0][1].body).get('Timeout'), lookups }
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
