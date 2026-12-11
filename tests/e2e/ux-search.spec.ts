// Search and the keyboard (the UI and UX audit of 2026-12-01, lane search).
//
// The desktop command palette and the phone search screen find records,
// the app's own screens and its commands; Back from a result returns to
// the results; the counts are read out; a desktop keyboard has the common
// shortcuts; and a touch screen gets a palette it can close by touch.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { restResponse } from '../../scripts/qa-mock.mjs'

const isPhone = (name: string) => name.startsWith('mobile')

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

async function openPalette(page: Page) {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette).toBeVisible()
  return palette
}

// nav-copy-7: the palette dropped its commands and places on the first
// keystroke, and the phone search could not find a screen at all.
test.describe('search finds the screens and commands of the app (nav-copy-7)', () => {
  test('the desktop palette finds Settings, Timesheets and New lead as you type', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    const input = palette.getByRole('combobox')

    await input.fill('timesheets')
    await expect(palette.getByRole('option', { name: /^Timesheets/ })).toBeVisible()

    await input.fill('new')
    for (const name of [/^New lead/, /^New quote/, /^New job/]) {
      await expect(palette.getByRole('option', { name })).toBeVisible()
    }

    await input.fill('settings')
    const settings = palette.getByRole('option', { name: /^Settings/ })
    await expect(settings).toBeVisible()
    await expect(settings).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/settings$/)
  })

  test('the palette names each screen as the menu does', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    // The sidebar and the workspace menu call these Import and Field
    // reports; the palette used to say Import data.
    await palette.getByRole('combobox').fill('import')
    await expect(palette.getByRole('option', { name: /^Import\b/ })).toBeVisible()
    await expect(palette.getByRole('option', { name: /^Import data/ })).toHaveCount(0)
  })

  test('crew never get a screen they cannot open', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context, { role: 'crew' })
    await open(page, '/schedule')
    const palette = await openPalette(page)
    const input = palette.getByRole('combobox')
    await input.fill('schedule')
    await expect(palette.getByRole('option', { name: /^Schedule\b/ }).first()).toBeVisible()
    await input.fill('money')
    await expect(palette.getByRole('group', { name: 'Go to' })).toHaveCount(0)
    await expect(palette.getByRole('option', { name: /^Money\b/ })).toHaveCount(0)
  })

  test('the phone search finds Timesheets and opens it', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context)
    await open(page, '/search')
    await page.getByLabel('Search', { exact: true }).fill('timesheets')
    const goTo = page.getByRole('region', { name: 'Go to' })
    const row = goTo.getByRole('button', { name: /^Timesheets/ })
    await expect(row).toBeVisible()
    await row.click()
    await expect(page).toHaveURL(/\/timesheets$/)
  })

  test('crew searching money on a phone get no Money screen', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context, { role: 'crew' })
    await open(page, '/search')
    await page.getByLabel('Search', { exact: true }).fill('money')
    await expect(page.getByRole('heading', { name: 'Jobs', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Money\b/ })).toHaveCount(0)
  })
})

// Whether a field's placeholder fits inside it, measured in the field's font.
async function placeholderFits(field: ReturnType<Page['locator']>) {
  return field.evaluate((el: HTMLInputElement) => {
    const cs = getComputedStyle(el)
    const ph = getComputedStyle(el, '::placeholder')
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = `${ph.fontWeight || cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    return { text: el.placeholder, fits: ctx.measureText(el.placeholder).width <= room }
  })
}

// The phone placeholder was cut at 320 px, said clients where the app
// says customers, and named record types a manager's search does not find.
test.describe('the phone search placeholder (nav-copy-7)', () => {
  for (const [role, expected] of [['owner', 'Jobs, customers, screens'], ['manager', 'Jobs, invoices, screens'], ['crew', 'Jobs, notes, screens']] as const) {
    test(`fits at 320 px and names what ${role} finds`, async ({ context, page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await signIn(context, { role })
      await open(page, '/search')
      const field = page.getByLabel('Search', { exact: true })
      await expect(field).toHaveAttribute('placeholder', expected)
      expect(await placeholderFits(field)).toEqual({ text: expected, fits: true })
    })
  }
})

// ---- The text filters the shared mock skips --------------------------------
// The mock ignores or= and ilike, so every search would return every row.
// This layer answers those reads the way PostgREST would, for the tables a
// test seeds, so a search that finds nothing really finds nothing.
function likeToRegex(pattern: string) {
  let out = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '\\' && i + 1 < pattern.length) { out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue }
    if (ch === '%' || ch === '*') out += '[\\s\\S]*'
    else if (ch === '_') out += '[\\s\\S]'
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`, 'i')
}
const cellOf = (row: Record<string, unknown>, column: string) => {
  let v: unknown = row
  for (const part of column.split('.')) v = v == null ? null : (v as Record<string, unknown>)[part.split('!')[0]]
  return v ?? null
}
function splitTop(text: string) {
  const parts: string[] = []
  let cur = ''
  let depth = 0
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) { if (ch === '\\' && i + 1 < text.length) { cur += ch + text[++i]; continue } if (ch === '"') quoted = false; cur += ch; continue }
    if (ch === '"') { quoted = true; cur += ch; continue }
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur) parts.push(cur)
  return parts
}
const unquote = (v: string) => (v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v)
type RowTest = (row: Record<string, unknown>) => boolean
function likeTest(column: string, pattern: string): RowTest {
  const re = likeToRegex(pattern)
  return (row) => { const c = cellOf(row, column); return c !== null && re.test(String(c)) }
}
function orTest(expr: string): RowTest | null {
  const tests = splitTop(expr.trim().replace(/^\(/, '').replace(/\)$/, '')).map((term) => {
    const m = /^([A-Za-z_][A-Za-z0-9_.]*)\.(ilike|like)\.([\s\S]*)$/.exec(term.trim())
    return m ? likeTest(m[1], unquote(m[3])) : null
  })
  if (tests.some((t) => !t)) return null
  return (row) => tests.some((t) => t!(row))
}

async function installTextFilters(context: BrowserContext, tables: Record<string, Record<string, unknown>[]>) {
  const withOrg: Record<string, Record<string, unknown>[]> = {}
  for (const [name, rows] of Object.entries(tables)) withOrg[name] = rows.map((row) => ({ org_id: 'org-1', ...row }))
  await context.route((u) => u.hostname === 'qa-mock.supabase.co' && u.pathname.startsWith('/rest/v1/') && !u.pathname.includes('/rpc/'), async (route) => {
    const req = route.request()
    if (req.method() !== 'GET') return route.fallback()
    const url = new URL(req.url())
    const table = url.pathname.split('/rest/v1/')[1]
    if (!withOrg[table]) return route.fallback()
    const tests: RowTest[] = []
    const stripped = new URL(url)
    for (const [k, v] of url.searchParams) {
      if (k === 'or') { const t = orTest(v); if (t) { tests.push(t); stripped.searchParams.delete(k) } } else if (/^(ilike|like)\./.test(v)) {
        tests.push(likeTest(k, v.slice(v.indexOf('.') + 1)))
        stripped.searchParams.delete(k)
      }
    }
    if (!tests.length) return route.fallback()
    const limit = stripped.searchParams.get('limit')
    stripped.searchParams.delete('limit')
    const headers = { ...req.headers() }
    delete headers.accept
    const r = restResponse(stripped.toString(), { method: 'GET', headers, tables: withOrg })
    let rows: Record<string, unknown>[]
    try { rows = JSON.parse(r.body) } catch { return route.fallback() }
    if (!Array.isArray(rows)) return route.fallback()
    const byId = new Map(withOrg[table].map((row) => [row.id, row]))
    rows = rows.filter((row) => { const full = byId.get(row.id) || row; return tests.every((t) => t(full)) })
    if (limit) rows = rows.slice(0, Number(limit))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) })
  })
}

// nav-copy-13: Search showed nothing before typing, missed tasks,
// teammates and part of an invoice number, and cut the status off its rows.
const KESSLER_CLIENT = { id: 'cl-k', user_id: 'qa-user-1', name: 'Brandon and Ashley Kessler', company_name: null, phone: '615 555 0144', email: 'ashley.kessler@example.com', address: '88 Quarry Ridge Rd', created_at: '2026-09-01T12:00:00Z' }
const KESSLER_JOB = {
  id: 'c-kessler', user_id: 'qa-user-1', client_id: 'cl-k', stage: 'job', name: 'Brandon and Ashley Kessler',
  job_title: 'Driveway tear out and replacement with a broom finish', job_type: 'Concrete', amount: 18450.75,
  phone: '615 555 0144', email: 'ashley.kessler@example.com', address: '88 Quarry Ridge Rd, Murfreesboro, TN',
  notes: null, scope_text: null, milestones: [], proposal_status: null, follow_up_on: null, completed_at: null, invoice_no: null,
  created_at: '2026-10-01T12:00:00Z', updated_at: '2026-11-20T12:00:00Z', fh_clients: KESSLER_CLIENT,
}
const TUTTLE_CLIENT = { id: 'cl-t', user_id: 'qa-user-1', name: 'Graham and Lena Tuttle', company_name: null, phone: '615 555 0177', email: 'lena@example.com', address: '9 Mill St', created_at: '2026-09-01T12:00:00Z' }
const TUTTLE_JOB = { ...KESSLER_JOB, id: 'c-tuttle', client_id: 'cl-t', name: 'Graham and Lena Tuttle', job_title: 'Patio', amount: 9030, fh_clients: TUTTLE_CLIENT }
const TUTTLE_INVOICE = {
  id: 'inv-tuttle-2', user_id: 'qa-user-1', client_id: 'cl-t', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, status: 'sent',
  sequence_number: 2, issued_at: '2026-11-10T12:00:00Z', due_at: '2026-11-24', created_at: '2026-11-10T12:00:00Z', updated_at: '2026-11-10T12:00:00Z',
  description: null, notes: null, fh_clients: TUTTLE_CLIENT,
}
const TASK = { id: 't-saw', user_id: 'qa-user-1', job_id: 'c-kessler', text: 'Saw cut joints within 12 hours', done: false, due_at: '2026-12-03T18:00:00Z', assigned_to: null, completed_at: null, created_at: '2026-12-01T12:00:00Z' }
const VISIT = { id: 's-saw', user_id: 'qa-user-1', contact_id: 'c-kessler', title: 'Saw cut joints', description: null, start_at: '2026-12-03T14:00:00Z', end_at: '2026-12-03T16:00:00Z', created_at: '2026-11-30T12:00:00Z' }
const SEARCH_TABLES = {
  fh_contacts: [KESSLER_JOB, TUTTLE_JOB],
  fh_clients: [KESSLER_CLIENT, TUTTLE_CLIENT],
  fh_invoices: [TUTTLE_INVOICE],
  fh_leads: [], fh_quotes: [], fh_notes: [], fh_job_files: [],
  fh_schedule: [VISIT],
  fh_job_todos: [TASK],
}
const ROSTER = {
  ok: true, caller_role: 'owner', org_id: 'org-1', invites: [],
  members: [
    { id: 'm1', user_id: 'qa-user-1', role: 'owner', joined_at: '2026-01-01T00:00:00Z', invited_by: null, is_self: true, default_hourly_rate: null, name: 'Jesse Parker', company_name: null, email: 'qa@fieldhorse.local' },
    { id: 'm2', user_id: 'u-luis', role: 'crew', joined_at: '2026-02-01T00:00:00Z', invited_by: 'qa-user-1', is_self: false, default_hourly_rate: null, name: 'Luis Moreno', company_name: null, email: 'luis@example.com' },
  ],
}

async function searchSetUp(context: BrowserContext, page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(context, { tables: SEARCH_TABLES })
  await installTextFilters(context, SEARCH_TABLES)
  await context.route('**/api/org-members-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ROSTER) }))
}

async function searchFor(page: Page, text: string) {
  const field = page.getByLabel('Search', { exact: true })
  await field.fill(text)
  return field
}

// What is cut off in the result rows: a name that runs past its two
// lines, or anything cut at its right edge. The line under a name may
// stop at two lines; the name, the amount and the status chip never do.
async function cutInRows(page: Page) {
  return page.locator('.fhsr-row').evaluateAll((rows) => rows.flatMap((r) => [r, ...Array.from(r.querySelectorAll('*'))])
    .filter((el): el is HTMLElement => el instanceof HTMLElement && el.clientWidth > 0 && (
      el.scrollWidth > el.clientWidth + 1 || (el.classList.contains('fhsr-row__title') && el.scrollHeight > el.clientHeight + 1)))
    .map((el) => `${el.className}: ${el.textContent}`))
}

test.describe('search before and while typing (nav-copy-13)', () => {
  test('a job opened earlier is under Recent before anything is typed', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/jobs/c-kessler')
    await expect(page.getByText('Brandon and Ashley Kessler').first()).toBeVisible({ timeout: 30_000 })
    await open(page, '/search')
    const recent = page.getByRole('region', { name: 'Recent' })
    await expect(recent.getByRole('button', { name: /Brandon and Ashley Kessler/ })).toBeVisible()
    // The screens of the app are there too, before typing.
    await expect(page.getByRole('region', { name: 'Go to' }).getByRole('button', { name: /^Today/ })).toBeVisible()
  })

  test('saw cut finds the open task as well as the visit', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/search')
    await searchFor(page, 'saw cut')
    await expect(page.getByRole('region', { name: 'Schedule' }).getByRole('button', { name: /Saw cut joints/ })).toBeVisible()
    const tasks = page.getByRole('region', { name: 'Tasks' })
    const task = tasks.getByRole('button', { name: /Saw cut joints within 12 hours/ })
    await expect(task).toBeVisible()
    await task.click()
    await expect(page).toHaveURL(/\/jobs\/c-kessler$/)
  })

  test('a teammate is found by name', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/search')
    await searchFor(page, 'Luis')
    const team = page.getByRole('region', { name: 'Team' })
    await expect(team.getByRole('button', { name: /Luis Moreno/ })).toBeVisible()
  })

  test('an invoice is found by part of its number, with or without dashes', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/search')
    for (const typed of ['PCC-TTLE-02', 'TTLE-02', 'pcc ttle 02', 'PCCTTLE02']) {
      await searchFor(page, typed)
      const invoices = page.getByRole('region', { name: 'Invoices' })
      await expect(invoices.getByRole('button', { name: /Final balance.*PCC-TTLE-02/ }), typed).toBeVisible()
    }
    await searchFor(page, 'TTLE-03')
    await expect(page.getByText('Nothing matched "TTLE-03".')).toBeVisible()
  })

  test('a result row shows its status whole on a phone', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/search')
    await searchFor(page, 'Kessler')
    const row = page.getByRole('region', { name: 'Jobs' }).getByRole('button', { name: /Brandon and Ashley Kessler/ })
    await expect(row).toBeVisible()
    await expect(row.getByText('Job', { exact: true })).toBeVisible()
    await expect(row.getByText('$18,450.75')).toBeVisible()
    // The status and the amount are whole, and so is every name; only the
    // line under a name may stop at two lines.
    expect(await cutInRows(page)).toEqual([])
    // A customer row leads with the phone, the thing a contractor reaches for.
    await expect(page.getByRole('region', { name: 'Customers' }).getByRole('button', { name: /615 555 0144/ })).toBeVisible()
  })

  // At 320 px the amount and the chip took about 90 px beside the text, so
  // a two line name was cut, and so was the invoice number just searched for.
  test('at 320 px a row keeps its whole name, and a searched number shows', async ({ context, page }) => {
    await searchSetUp(context, page)
    await page.setViewportSize({ width: 320, height: 640 })
    await open(page, '/jobs/c-kessler')
    await expect(page.getByText('Brandon and Ashley Kessler').first()).toBeVisible({ timeout: 30_000 })
    await open(page, '/search')
    const recent = page.getByRole('region', { name: 'Recent' }).getByRole('button', { name: /Brandon and Ashley Kessler/ })
    await expect(recent).toBeVisible()
    await expect(recent.getByText('$18,450.75')).toBeVisible()
    expect(await cutInRows(page)).toEqual([])

    await searchFor(page, 'TTLE-02')
    const invoice = page.getByRole('region', { name: 'Invoices' }).getByRole('button', { name: /Final balance/ })
    await expect(invoice).toBeVisible()
    expect(await cutInRows(page)).toEqual([])
    // The number leads the line under the name, so it is never the part cut.
    const sub = invoice.locator('.fhsr-row__sub')
    await expect(sub).toHaveText(/^PCC-TTLE-02\b/)
    expect(await sub.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
  })

  // The same search feeds the desktop palette, which joined the status and
  // the amount back onto the line under the name and cut it with an
  // ellipsis, so a long job title hid both.
  test('a palette row shows its status and amount whole', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await searchSetUp(context, page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/jobs/c-kessler')
    await expect(page.getByText('Brandon and Ashley Kessler').first()).toBeVisible({ timeout: 30_000 })
    const palette = await openPalette(page)
    const whole = async (row: ReturnType<Page['locator']>, text: string) => {
      const el = row.getByText(text, { exact: true })
      await expect(el, text).toBeVisible()
      const fits = await el.evaluate((node) => {
        const box = node.getBoundingClientRect()
        const rowBox = node.closest('[cmdk-item]')!.getBoundingClientRect()
        return node.scrollWidth <= node.clientWidth + 1 && box.left >= rowBox.left && box.right <= rowBox.right
      })
      expect(fits, `${text} is whole`).toBe(true)
    }
    const recent = palette.getByRole('group', { name: 'Recent' }).getByRole('option', { name: /Brandon and Ashley Kessler/ })
    await expect(recent).toBeVisible()
    await whole(recent, 'Job')
    await whole(recent, '$18,450.75')

    await palette.getByRole('combobox').fill('TTLE-02')
    const invoice = palette.getByRole('group', { name: 'Invoices' }).getByRole('option', { name: /Final balance/ })
    await expect(invoice).toBeVisible()
    await whole(invoice, 'Sent')
    await whole(invoice, '$9,030.00')
  })

  // The phone search offers a new customer when nothing matched; the
  // palette stopped at Nothing matched, a dead end.
  test('when nothing matches, the palette offers a new customer with that name', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await searchSetUp(context, page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/schedule')
    const palette = await openPalette(page)
    await palette.getByRole('combobox').fill('Zelda Quarry')
    await expect(palette.locator('.fhp-note')).toHaveText('Nothing matched "Zelda Quarry".')
    const next = palette.getByRole('option', { name: 'New customer named Zelda Quarry' })
    await expect(next).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/clients\/new\?text=Zelda(%20|\+)Quarry$/)
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Zelda Quarry')
  })
})

// states-m3: a result used to replace the search in history, so Back from
// it skipped the results and the typed text was gone.
test.describe('Back from a result (states-m3)', () => {
  test('returns to the results with the query still in the box', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/')
    await page.getByRole('button', { name: 'Search everything' }).click()
    await expect(page).toHaveURL(/\/search/)
    await searchFor(page, 'Kessler')
    const job = page.getByRole('region', { name: 'Jobs' }).getByRole('button', { name: /Brandon and Ashley Kessler/ })
    await job.click()
    await expect(page).toHaveURL(/\/jobs\/c-kessler$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/search\?q=Kessler$/)
    await expect(page.getByLabel('Search', { exact: true })).toHaveValue('Kessler')
    await expect(job).toBeVisible()

    // Back from Search itself still returns to where the search started.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)
  })

  test('typing keeps one history entry, so Back leaves Search in one step', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/')
    await page.getByRole('button', { name: 'Search everything' }).click()
    const field = await searchFor(page, 'Kes')
    await field.fill('Kessler')
    await expect(page).toHaveURL(/\/search\?q=Kessler$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
  })

  // The address follows the box in a transition, so it can land after
  // newer keystrokes. It once wrote the older text back into the box, and
  // fast typing on a slow phone lost letters. This test makes that late
  // address happen on purpose: the router hears an older ?q= while the
  // address already holds the newer one.
  test('an older address that lands late never takes letters out of the box', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/')
    await page.getByRole('button', { name: 'Search everything' }).click()
    const field = await searchFor(page, 'Kessler')
    await expect(page).toHaveURL(/\/search\?q=Kessler$/)
    await page.evaluate(() => {
      const state = window.history.state
      window.history.replaceState(state, '', '/search?q=Kess')
      window.dispatchEvent(new PopStateEvent('popstate', { state }))
      window.history.replaceState(state, '', '/search?q=Kessler')
    })
    await page.waitForTimeout(500)
    await expect(field).toHaveValue('Kessler')
    await expect(page).toHaveURL(/\/search\?q=Kessler$/)
  })

  test('the header Search pressed again starts a fresh search', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/')
    const header = page.getByRole('button', { name: 'Search everything' })
    await header.click()
    const field = await searchFor(page, 'Kessler')
    await expect(page).toHaveURL(/\/search\?q=Kessler$/)
    await header.click()
    await expect(page).toHaveURL(/\/search$/)
    await expect(field).toHaveValue('')
    await expect(field).toBeFocused()
  })

  test('fast typing on a slow phone keeps every letter', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'One project is enough: the race is the same')
    test.setTimeout(150_000)
    await searchSetUp(context, page)
    await open(page, '/')
    await page.getByRole('button', { name: 'Search everything' }).click()
    const field = page.getByLabel('Search', { exact: true })
    await expect(field).toBeFocused()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    const text = 'Driveway replacement 2026 Kessler'
    const typed: string[] = []
    try {
      for (let run = 0; run < 6; run += 1) {
        await field.fill('')
        await page.waitForTimeout(300)
        await field.focus()
        await page.keyboard.type(text, { delay: 10 })
        await page.waitForTimeout(1200)
        typed.push(`${await field.inputValue()} | ${decodeURIComponent(new URL(page.url()).search).replace(/\+/g, ' ')}`)
      }
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    }
    expect(typed).toEqual(Array(6).fill(`${text} | ?q=${text}`))
  })
})

// craft-wide-9: a desktop keyboard had Control K and Control J and nothing
// else: no slash, no question mark, and Escape did not leave the full
// screen flows that took the place of pop ups.
test.describe('the common desktop shortcuts (craft-wide-9)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop keyboard')
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test('slash opens search with the field ready to type', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    await page.locator('body').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('/')
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await expect(palette.getByRole('combobox')).toBeFocused()
    await expect(palette.getByRole('combobox')).toHaveValue('')
  })

  test('question mark opens the list of shortcuts as a screen, and Escape leaves it', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    await page.keyboard.press('Shift+Slash')
    await expect(page).toHaveURL(/\/shortcuts$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Keyboard shortcuts' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    for (const what of ['Search', 'This list of shortcuts', 'Capture', 'Leave this screen, like Back']) {
      await expect(page.getByText(what, { exact: true }).first()).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/jobs$/)
  })

  test('Escape leaves a create form like Back, first the field, and the draft is kept', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/leads/new' } })))
    await expect(page).toHaveURL(/\/leads\/new$/)
    const need = page.getByLabel('What they need')
    await need.fill('Shed slab')
    // The first Escape only leaves the field.
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/leads\/new$/)
    await expect(need).not.toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/jobs$/)
    await page.goForward()
    await expect(page.getByLabel('What they need')).toHaveValue('Shed slab')
  })

  test('a held Escape leaves one screen, not the whole chain', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    for (const to of ['/new', '/leads/new']) {
      await page.evaluate((path) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: path } })), to)
      await expect(page).toHaveURL(new RegExp(`${to.replace(/\//g, '\\/')}$`))
    }
    await page.locator('h1').first().click()
    const path = () => new URL(page.url()).pathname
    await page.keyboard.down('Escape')
    await expect.poll(path).toBe('/new')
    // The key repeats while it is held.
    for (let i = 0; i < 3; i += 1) {
      await page.waitForTimeout(250)
      await page.keyboard.down('Escape')
    }
    await page.keyboard.up('Escape')
    await page.waitForTimeout(300)
    expect(path()).toBe('/new')
  })

  test('Escape leaves Search, the workspace menu and a payment screen', async ({ context, page }) => {
    await signIn(context)
    for (const path of ['/search', '/workspace', '/notifications', '/invoices/inv1/payment']) {
      await open(page, '/jobs')
      await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
      await page.evaluate((to) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to } })), path)
      await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, '\\/')}$`))
      await page.locator('h1').first().click()
      await page.keyboard.press('Escape')
      await expect(page, path).toHaveURL(/\/jobs$/)
    }
  })

  test('the keys never fire while typing, and Escape on a list does nothing', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs/new')
    const title = page.getByLabel('Title')
    await title.fill('Slab ')
    await page.keyboard.type('1/2 ? done')
    await expect(title).toHaveValue('Slab 1/2 ? done')
    await expect(page).toHaveURL(/\/jobs\/new$/)
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)

    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(/\/jobs$/)
  })

  test('the single key shortcuts can be turned off', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/shortcuts')
    const toggle = page.getByRole('switch', { name: 'Single key shortcuts' })
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    await page.keyboard.press('/')
    await page.keyboard.press('Shift+Slash')
    await page.waitForTimeout(300)
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)
    await expect(page).toHaveURL(/\/jobs$/)
    // The shortcuts with a modifier still work.
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  })

  test('the palette lists the shortcuts screen', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    await palette.getByRole('combobox').fill('shortcuts')
    await palette.getByRole('option', { name: /^Keyboard shortcuts/ }).click()
    await expect(page).toHaveURL(/\/shortcuts$/)
  })
})

// craft-wide-15: on a touch iPad the palette printed keyboard hints (esc,
// arrows, return) and had no way to close it by touch but a tap outside.
test.describe('the palette on a touch screen (craft-wide-15)', () => {
  test.use({ hasTouch: true })
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The palette opens from 900 px')
    await page.setViewportSize({ width: 1180, height: 820 })
  })

  test('hides the key hints and closes with Cancel', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/schedule')
    await page.getByRole('button', { name: 'Search everything', exact: true }).tap()
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await expect(palette.locator('kbd').filter({ visible: true })).toHaveCount(0)
    await expect(palette.getByText('to move,')).toBeHidden()
    // The placeholder fits beside Cancel.
    expect((await placeholderFits(palette.getByRole('combobox'))).fits).toBe(true)
    const cancel = palette.getByRole('button', { name: 'Cancel' })
    await expect(cancel).toBeVisible()
    const box = await cancel.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await cancel.tap()
    await expect(palette).toBeHidden()
  })
})

test('a mouse and keyboard keep the key hints and need no Cancel', async ({ context, page }, testInfo) => {
  test.skip(isPhone(testInfo.project.name), 'Desktop palette')
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(context)
  await open(page, '/schedule')
  const palette = await openPalette(page)
  await expect(palette.getByText('to move,')).toBeVisible()
  await expect(palette.getByRole('button', { name: 'Cancel' })).toBeHidden()
})

// a11y-8: Search, the palette and the Jobs list never told a screen reader
// how many results came back, or that nothing matched. One polite status
// line, mounted before anything is typed, now says so.
async function statusLine(scope: Page | ReturnType<Page['getByRole']>, page: Page) {
  const status = scope.locator('[role="status"]:not([aria-busy="true"])').first()
  await expect(status).toBeAttached()
  const handle = await status.elementHandle()
  return {
    async text() { return (await page.evaluate((el) => (el?.isConnected ? el.textContent : 'detached'), handle)) ?? '' },
  }
}

test.describe('search counts are read out (a11y-8)', () => {
  test('the phone search says how many came back, and that nothing matched', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/search')
    const status = await statusLine(page.locator('.fhsr'), page)
    await searchFor(page, 'Kessler')
    await expect(page.getByRole('region', { name: 'Jobs' })).toBeVisible()
    await expect.poll(() => status.text()).toMatch(/^\d+ results?$/)
    await searchFor(page, 'zzzz')
    await expect.poll(() => status.text()).toBe('Nothing matched "zzzz".')
  })

  test('the palette says how many came back', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'Desktop palette')
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context, { tables: SEARCH_TABLES })
    await installTextFilters(context, SEARCH_TABLES)
    await open(page, '/schedule')
    const palette = await openPalette(page)
    const status = await statusLine(palette, page)
    await palette.getByRole('combobox').fill('Kessler')
    await expect(palette.getByRole('group', { name: 'Jobs' })).toBeVisible()
    await expect.poll(() => status.text()).toMatch(/^\d+ results?$/)
    await palette.getByRole('combobox').fill('zzzz')
    await expect.poll(() => status.text()).toBe('Nothing matched "zzzz".')
  })

  test('the Jobs list search says how many match', async ({ context, page }) => {
    await searchSetUp(context, page)
    await open(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible()
    // A phone opens the field with its button; wide, it stands in the band.
    const toggle = page.getByRole('button', { name: 'Search jobs' })
    if (await toggle.count() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    const status = await statusLine(page.locator('.fhjl'), page)
    await page.getByRole('searchbox', { name: 'Search jobs' }).fill('kessler')
    await expect.poll(() => status.text()).toMatch(/^\d+ (result|results) matching your search$/)
    await page.getByRole('searchbox', { name: 'Search jobs' }).fill('zzzz')
    await expect.poll(() => status.text()).toBe('Nothing matches that search.')
  })
})
