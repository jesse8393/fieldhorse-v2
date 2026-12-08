import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSearchRosters, recentRecords, universalSearch } from './universalSearch.ts'
import type { OrgRole } from './permissions.ts'

const db = vi.hoisted(() => ({
  reads: [] as { table: string; columns: string; filters: [string, string][] }[],
  failedTable: '',
  amount: 12345 as number,
  startAt: null as string | null,
  sequence: null as number | null,
  members: [] as Record<string, unknown>[],
  rosterCalls: 0,
  rosterFails: false,
  rosterReadOnly: false,
}))

vi.mock('./orgApi.ts', () => ({
  orgMembersList: async () => {
    db.rosterCalls += 1
    if (db.rosterFails) throw new Error('refused')
    return { ok: true, caller_role: 'owner', org_id: 'org-1', members: db.members, invites: [], read_only: db.rosterReadOnly }
  },
}))

vi.mock('./orgScope.ts', () => ({ lastKnownOrg: () => 'org-1' }))
vi.mock('./supabase.ts', () => ({ supabase: { from: (table: string) => {
  const read = { table, columns: '', filters: [] as [string, string][] }
  db.reads.push(read)
  const builder = {
    select(columns: string) { read.columns = columns; return builder },
    eq(column: string, value: string) { read.filters.push([column, value]); return builder },
    in(column: string, values: unknown) { read.filters.push([column, values as string]); return builder },
    not() { return builder },
    or() { return builder },
    ilike() { return builder },
    order() { return builder },
    async limit() {
      // Deliberately include amount even when omitted from select, proving
      // display filtering as well as the actual requested columns.
      return {
        data: [{ id: 'record-1', name: 'Assigned job', title: 'Site work', stage: 'job', amount: db.amount, text: 'Site note', filename: 'Plan.pdf', start_at: db.startAt, status: 'sent', sequence_number: db.sequence, contact_id: 'c-tuttle', job_id: 'c-tuttle', done: false }],
        error: table === db.failedTable ? { message: 'Read refused' } : null,
      }
    },
  }
  return builder
} } }))

beforeEach(() => {
  db.reads = []; db.failedTable = ''; db.amount = 12345; db.startAt = null; db.sequence = null; db.members = []; db.rosterCalls = 0; db.rosterFails = false; db.rosterReadOnly = false
  clearSearchRosters()
})

describe('search role boundaries', () => {
  it.each<OrgRole>(['crew', 'foreman'])('keeps %s search useful without requesting restricted records or amounts', async role => {
    db.failedTable = 'fh_quotes'
    const result = await universalSearch('Site', 'user-1', 'org-1', role)
    expect(db.reads.map(r => r.table)).toEqual(['fh_contacts', 'fh_notes', 'fh_schedule', 'fh_job_files'])
    expect(db.reads.find(r => r.table === 'fh_contacts')!.columns).not.toContain('amount')
    expect(result.jobs).toHaveLength(1)
    expect(result.jobs[0].sub).not.toMatch(/\$|12,345/)
    expect(result.jobs[0].amount).toBeUndefined()
    for (const group of [result.leads, result.quotes, result.invoices, result.clients]) expect(group).toEqual([])
    expect(result.total).toBe(4)
    for (const read of db.reads) expect(read.filters).toContainEqual(read.table === 'fh_notes' ? ['user_id', 'user-1'] : ['org_id', 'org-1'])
  })

  it.each<OrgRole>(['owner', 'admin', 'manager'])('retains financial results for %s while respecting customer directory access', async role => {
    const result = await universalSearch('Site', 'user-1', 'org-1', role)
    expect(result.quotes).toHaveLength(1)
    expect(result.invoices).toHaveLength(1)
    expect(result.jobs[0].amount).toContain('$12,345')
    expect(db.reads.find(r => r.table === 'fh_contacts')!.columns).toContain('amount')
    expect(result.clients).toHaveLength(role === 'manager' ? 0 : 1)
  })

  it('keeps title and customer searches unambiguous when company foreign keys coexist', async () => {
    await universalSearch('Site', 'user-1', 'org-1', 'owner')
    for (const table of ['fh_leads', 'fh_quotes', 'fh_invoices']) {
      const queries = db.reads.filter(read => read.table === table)
      expect(queries).toHaveLength(2)
      expect(queries[0].columns).toContain(`fh_clients!${table}_client_id_fkey(name)`)
      expect(queries[1].columns).toContain(`fh_clients!${table}_client_id_fkey!inner(name)`)
    }
  })

  it('waits for a confirmed role instead of defaulting to owner access', async () => {
    expect((await universalSearch('Site', 'user-1', 'org-1')).total).toBe(0)
    expect(db.reads).toEqual([])
  })

  it('reports an allowed query failure instead of presenting an empty success', async () => {
    db.failedTable = 'fh_quotes'
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(universalSearch('Site', 'user-1', 'org-1', 'owner')).rejects.toThrow("Search isn't working right now")
    } finally { warning.mockRestore() }
  })
})

// formats-3: Search names a record's amount to the cent, the figure the
// record itself shows, never rounded to whole dollars.
describe('search money', () => {
  it('keeps the cents on jobs, quotes and invoices', async () => {
    db.amount = 12345.5
    const result = await universalSearch('Site', 'user-1', 'org-1', 'owner')
    expect(result.jobs[0].amount).toBe('$12,345.50')
    expect(result.quotes[0].amount).toBe('$12,345.50')
    expect(result.invoices[0].amount).toBe('$12,345.50')
  })

  it('prints a whole amount with .00', async () => {
    db.amount = 4200
    const result = await universalSearch('Site', 'user-1', 'org-1', 'owner')
    expect(result.invoices[0].amount).toBe('$4,200.00')
  })
})

// formats-1: Search shows an invoice by the number its PDF prints, and a
// typed number finds the invoice it names.
describe('search by invoice number', () => {
  it('shows the printed number and finds an invoice by it', async () => {
    const result = await universalSearch('PCC-RD-01', 'user-1', 'org-1', 'owner', 'Parker Construction Company')
    const numberRead = db.reads.filter((r) => r.table === 'fh_invoices').find((r) => r.filters.some(([column]) => column === 'sequence_number'))
    expect(numberRead?.filters).toContainEqual(['sequence_number', [1] as unknown as string])
    // The number leads the line under the title (nav-copy-13).
    expect(result.invoices[0].sub).toMatch(/^PCC-/)
  })

  // nav-copy-13: part of the number, or the number with spaces, finds it.
  it('finds an invoice by part of its number', async () => {
    db.sequence = 2
    for (const typed of ['TTLE-02', 'pcc ttle 02', 'PCCTTLE02']) {
      db.reads = []
      const result = await universalSearch(typed, 'user-1', 'org-1', 'owner', 'Parker Construction Company')
      const numberRead = db.reads.filter((r) => r.table === 'fh_invoices').find((r) => r.filters.some(([column]) => column === 'sequence_number'))
      expect(numberRead?.filters).toContainEqual(['sequence_number', [2] as unknown as string])
      expect(result.invoices.map((i) => i.sub).join()).toContain('PCC-TTLE-02')
    }
  })

  it('a text that is not a number reads no invoice by sequence', async () => {
    await universalSearch('Harold', 'user-1', 'org-1', 'owner', 'Parker Construction Company')
    expect(db.reads.some((r) => r.filters.some(([column]) => column === 'sequence_number'))).toBe(false)
  })
})

// formats-12: an event's time in Search reads the way every screen prints
// a time, "7:00 am", with am or pm in lower case.
describe('search event times', () => {
  it('writes the event time as 7:00 am', async () => {
    db.startAt = new Date(2026, 10, 18, 7, 0).toISOString()
    const result = await universalSearch('Site', 'user-1', 'org-1', 'owner')
    expect(result.events[0].sub).toContain('Nov 18 · 7:00 am')
    expect(result.events[0].sub).not.toMatch(/AM|PM/)
  })
})

// nav-copy-13: tasks and teammates are found too, and a status travels
// apart from the line under the name.
describe('search tasks, teammates and status', () => {
  it('finds an open task for an owner and opens its job', async () => {
    const result = await universalSearch('Site', 'user-1', 'org-1', 'owner')
    expect(db.reads.map((r) => r.table)).toContain('fh_job_todos')
    expect(result.tasks[0]).toMatchObject({ kind: 'task', title: 'Site note', to: '/jobs/c-tuttle', status: { label: 'Open' } })
  })

  it.each<OrgRole>(['manager', 'crew'])('reads no tasks for %s, who have no Tasks screen', async (role) => {
    await universalSearch('Site', 'user-1', 'org-1', role)
    expect(db.reads.map((r) => r.table)).not.toContain('fh_job_todos')
  })

  it('finds a teammate by name, not the person searching, and reads the roster once', async () => {
    db.members = [
      { user_id: 'u-self', role: 'owner', is_self: true, name: 'Luis Self', email: null },
      { user_id: 'u-luis', role: 'crew', is_self: false, name: 'Luis Moreno', email: 'luis@example.com' },
    ]
    const result = await universalSearch('luis', 'user-1', 'org-1', 'owner')
    expect(result.teammates).toEqual([expect.objectContaining({ title: 'Luis Moreno', sub: 'Crew · luis@example.com', to: '/team' })])
    await universalSearch('luis m', 'user-1', 'org-1', 'owner')
    expect(db.rosterCalls).toBe(1)
  })

  it('keeps a refused roster from failing the search or being asked on every keystroke', async () => {
    db.rosterFails = true
    const result = await universalSearch('luis', 'user-1', 'org-1', 'crew')
    expect(result.teammates).toEqual([])
    expect(result.jobs).toHaveLength(1)
    await universalSearch('luis m', 'user-1', 'org-1', 'crew')
    expect(db.rosterCalls).toBe(1)
  })

  it('does not search the nameless roster read when the endpoint is down', async () => {
    db.rosterReadOnly = true
    db.members = [{ user_id: 'u-2', role: 'crew', is_self: false, name: 'Team member u-2', email: null }]
    expect((await universalSearch('team', 'user-1', 'org-1', 'owner')).teammates).toEqual([])
  })

  it('gives each record its status as a chip', async () => {
    const result = await universalSearch('Site', 'user-1', 'org-1', 'owner')
    expect(result.jobs[0].status).toEqual({ label: 'Job', tone: 'neutral' })
    expect(result.quotes[0].status).toEqual({ label: 'Sent', tone: 'info' })
    expect(result.jobs[0].sub).not.toContain('Job')
  })
})

describe('recent records', () => {
  it('reads the records opened last in the order they were opened, and only those this role may open', async () => {
    const entries = [
      { kind: 'invoice' as const, id: 'record-1', at: 3 },
      { kind: 'job' as const, id: 'record-1', at: 2 },
    ]
    const owner = await recentRecords(entries, 'user-1', 'org-1', 'owner')
    expect(owner.map((r) => r.kind)).toEqual(['invoice', 'job'])
    for (const read of db.reads) expect(read.filters).toContainEqual(['org_id', 'org-1'])
    db.reads = []
    const crew = await recentRecords(entries, 'user-1', 'org-1', 'crew')
    expect(crew.map((r) => r.kind)).toEqual(['job'])
    expect(db.reads.map((r) => r.table)).toEqual(['fh_contacts'])
  })

  it('leaves out a kind whose read fails instead of failing', async () => {
    db.failedTable = 'fh_invoices'
    const rows = await recentRecords([{ kind: 'invoice', id: 'record-1', at: 1 }, { kind: 'job', id: 'record-1', at: 0 }], 'user-1', 'org-1', 'owner')
    expect(rows.map((r) => r.kind)).toEqual(['job'])
  })
})
