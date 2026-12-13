// The app with no signal or a dead connection, wave 2 (UI and UX rescore,
// lane "states"). What was saved stays on screen, what was taken with no
// signal shows at once, and an error that is on screen holds still.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { restResponse } from '../../scripts/qa-mock.mjs'

const isPhone = (project: string) => project.startsWith('mobile')

/**
 * No signal: the browser reports offline and every request dies. The mock
 * answers before the network, so its hosts and /api are cut by hand.
 */
async function cutSignal(context: BrowserContext) {
  const dead = { on: true }
  await context.route((url) => url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/api/'), (route) => {
    if (dead.on) return route.abort('internetdisconnected')
    return route.fallback()
  })
  await context.setOffline(true)
  return async () => {
    dead.on = false
    await context.setOffline(false)
  }
}

/** Client side navigation through the shell's own event (no reload). */
async function spaGo(page: Page, to: string) {
  await page.evaluate((t) => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: t } })), to)
}

/** Jobs' code is on the phone, as the dock's background load leaves it. */
async function warmJobsCode(page: Page) {
  await page.evaluate(() => import(/* @vite-ignore */ `${'/src/screens/Work.tsx'}`).then(() => true, () => false))
}

async function openToday(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
}

const NOW = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()

// ---- states-x1: a quote reopened with no signal keeps its saved lines ----

function quoteLine(id: string, description: string, over: Record<string, unknown> = {}) {
  return {
    id, user_id: 'qa-user-1', quote_id: 'q-quote', contact_id: null, section: null, description,
    qty: 1, unit: null, rate: 0, amount: 0, notes: null, is_optional: false, is_excluded: false,
    sort_order: 0, created_at: iso(NOW - 86400000), updated_at: iso(NOW - 86400000), ...over
  }
}
const QUOTE_LINES = [
  quoteLine('qi1', 'Excavate and grade', { qty: 1100, unit: 'sq ft', rate: 2, amount: 2200, sort_order: 0 }),
  quoteLine('qi2', 'Pump truck', { qty: 1, unit: 'day', rate: 950, amount: 950, sort_order: 1 }),
  quoteLine('qi3', 'Saw cut joints', { qty: 1, unit: 'job', rate: 400, amount: 400, sort_order: 2 })
]

test.describe('a quote reopened with no signal (states-x1)', () => {
  test('keeps the lines it saved, and never swaps them for an error', async ({ context, page }) => {
    test.slow()
    await signIn(context, { tables: { fh_quote_items: QUOTE_LINES } })
    await openToday(page)
    await spaGo(page, '/quotes/q-quote')
    const lines = page.getByRole('list', { name: 'Line items' })
    await expect(lines.getByText('Excavate and grade')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await spaGo(page, '/')
    await expect(page.locator('#fh-main h1').first()).toBeVisible()

    const restore = await cutSignal(context)
    await spaGo(page, '/quotes/q-quote')
    await expect(page.getByTestId('connection-line')).toContainText('Offline.')
    const main = page.locator('#fh-main')
    // At once, and long after every retry of the read has given up.
    for (const wait of [500, 11_000]) {
      await page.waitForTimeout(wait)
      for (const line of QUOTE_LINES) await expect(lines.getByText(line.description), `${line.description} after ${wait} ms`).toBeVisible()
      await expect(main.getByText(/Couldn.t load the lines/)).toHaveCount(0)
      await expect(main.getByText("We couldn't load the lines.")).toHaveCount(0)
    }
    // The total still counts the saved lines.
    await expect(page.locator('.fhqt-total')).toContainText('$3,550')

    // The signal comes back: the lines are read again by themselves, still there.
    const reads: string[] = []
    page.on('request', (request) => { if (request.url().includes('/rest/v1/fh_quote_items')) reads.push(request.url()) })
    await restore()
    await expect.poll(() => reads.length, { timeout: 10_000 }).toBeGreaterThan(0)
    await expect(lines.getByText('Pump truck')).toBeVisible()
    await expect(main.getByText(/Couldn.t load the lines/)).toHaveCount(0)
  })
})

// ---- states-r1: a photo taken with no signal shows in the job's Photos ----

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/**
 * The job's photo rows as the server keeps them, so a read after the
 * upload finds the new row, and storage that takes uploads and signs.
 */
async function photoServer(context: BrowserContext) {
  const rows: Record<string, unknown>[] = []
  const uploads: string[] = []
  await context.route((url) => url.pathname === '/rest/v1/fh_job_files', (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() || 'null')
      for (const row of Array.isArray(body) ? body : [body]) {
        if (row && !rows.some((r) => r.id === row.id)) rows.push({ caption: null, section_tag: null, uploaded_at: new Date().toISOString(), ...row })
      }
      return route.fulfill({ status: 201, contentType: 'application/json', body: '[]' })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) })
  })
  await context.route((url) => url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/storage/v1/object/'), (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/object/sign/job-photos') && request.method() === 'POST') {
      const { paths } = JSON.parse(request.postData() || '{}') as { paths: string[] }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(paths.map((p) => ({ path: p, signedURL: `/object/sign/job-photos/${p}?token=qa`, error: null }))) })
    }
    if (path.includes('/object/sign/')) return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO })
    if (request.method() === 'POST') {
      uploads.push(path)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: 'job-photos/kept.jpg', Id: 'obj-1' }) })
    }
    return route.fallback()
  })
  return { rows, uploads }
}

test.describe('a job photo taken with no signal (states-r1)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The camera button is on the phone job page')

  test('shows in Photos at once as saved on this phone, and turns into the uploaded photo when the signal is back', async ({ context, page }) => {
    test.slow()
    await signIn(context)
    const server = await photoServer(context)
    // The job's Photos were opened once with a signal, so their code is on the phone.
    await page.goto('/jobs/c-job1?tab=files', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Slab + trench', { timeout: 30_000 })
    const panel = page.locator('#fh-job-files-panel-photos')
    await expect(panel.getByText('0 photos')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    const restore = await cutSignal(context)
    await page.locator('input[type="file"][capture]').setInputFiles({ name: 'slab.png', mimeType: 'image/png', buffer: PHOTO })

    // At once: the photo on screen, from the phone, with what happens to it.
    const waiting = panel.getByRole('img', { name: /waiting to upload/i })
    await expect(waiting).toHaveCount(1, { timeout: 5_000 })
    expect(await waiting.locator('img').getAttribute('src')).toMatch(/^blob:/)
    await expect(panel.getByText('Saved on this phone. It will upload when the signal is back.')).toBeVisible()
    // Nothing promises an upload that is not happening.
    await expect(panel.getByText('Keep this screen open while uploading.')).toHaveCount(0, { timeout: 3_000 })
    await expect(panel.getByRole('button', { name: 'Add photos' })).toBeEnabled({ timeout: 3_000 })
    // Long after the read gave up: still the photo, and no error card over it.
    await page.waitForTimeout(9_000)
    await expect(waiting).toHaveCount(1)
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect(server.uploads).toHaveLength(0)

    // The signal comes back: it uploads once, and the section shows it with no word about the signal.
    await restore()
    await expect.poll(() => server.uploads.length, { timeout: 20_000 }).toBe(1)
    await expect(panel.getByText('1 photo', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByRole('button', { name: /^Open photo/ })).toHaveCount(1)
    await expect(waiting).toHaveCount(0)
    await expect(panel.getByText(/signal/i)).toHaveCount(0)
    await expect(panel.getByRole('alert')).toHaveCount(0)
  })
})

test.describe('a job photo added with no signal on a computer (states-r1)', () => {
  test.skip(({ isMobile }) => isMobile, 'The phone says phone, above')

  test('says it is saved on this computer', async ({ context, page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(context)
    await photoServer(context)
    await page.goto('/jobs/c-job1?tab=files', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const panel = page.locator('#fh-job-files-panel-photos')
    await expect(panel.getByText('0 photos')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await cutSignal(context)
    await panel.locator('input[type="file"]').first().setInputFiles({ name: 'slab.png', mimeType: 'image/png', buffer: PHOTO })
    await expect(panel.getByRole('img', { name: /waiting to upload/i })).toHaveCount(1, { timeout: 5_000 })
    await expect(panel.getByText('Saved on this computer. It will upload when the signal is back.')).toBeVisible()
  })
})

test.describe('a job\'s Photos opened with no signal (states-r1)', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone job page reads its photos for its header')

  test('show the photos the job saved, with no error card, and read again by themselves when the signal is back', async ({ context, page }) => {
    test.slow()
    await signIn(context)
    const server = await photoServer(context)
    server.rows.push({ id: 'ph-1', user_id: 'qa-user-1', job_id: 'c-job1', kind: 'photo', filename: 'forms.jpg', storage_path: 'qa-user-1/c-job1/ph-1.jpg', mime_type: 'image/jpeg', caption: null, section_tag: null, uploaded_at: iso(NOW - 3600e3) })
    // The Photos code is on the phone, but this visit the section was never opened.
    await page.goto('/jobs/c-job1?tab=files', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const panel = page.locator('#fh-job-files-panel-photos')
    await expect(panel.getByText('1 photo', { exact: true })).toBeVisible({ timeout: 30_000 })
    await spaGo(page, '/')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await spaGo(page, '/jobs/c-job1')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Slab + trench', { timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => {})

    const restore = await cutSignal(context)
    await page.getByRole('list', { name: 'Quick actions' }).getByRole('button', { name: 'Open 1 photo' }).click()
    // The saved photo, at once and long after the read has given up, and no red card.
    for (const wait of [1_000, 9_000]) {
      await page.waitForTimeout(wait)
      await expect(panel.getByText('1 photo', { exact: true }), `after ${wait} ms`).toBeVisible()
      await expect(panel.getByRole('button', { name: /^Open photo/ })).toHaveCount(1)
      await expect(panel.getByRole('alert')).toHaveCount(0)
    }

    // A photo added on the server meanwhile shows once the signal is back, with no tap.
    server.rows.push({ ...server.rows[0], id: 'ph-2', filename: 'pour.jpg', storage_path: 'qa-user-1/c-job1/ph-2.jpg', uploaded_at: iso(NOW) })
    await restore()
    await expect(panel.getByText('2 photos', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByRole('alert')).toHaveCount(0)
  })
})

// ---- states-3: Tasks, Team and Timesheets keep their last read; a list never opened says so ----

const teamMember = (id: string, userId: string, role: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, user_id: userId, role, name, email: `${name.split(' ')[0].toLowerCase()}@redclayexample.com`, is_self: false,
  joined_at: '2026-05-01T15:00:00Z', invited_by: null, default_hourly_rate: null, company_name: null, ...extra
})
const TEAM = {
  ok: true, caller_role: 'owner', org_id: 'org-1',
  members: [
    teamMember('m1', 'qa-user-1', 'owner', 'Dana Whitfield', { is_self: true }),
    teamMember('m2', 'crew-luis', 'foreman', 'Luis Ortega'),
    teamMember('m3', 'crew-jo', 'crew', 'Jo Pruitt')
  ],
  invites: []
}
const PUNCHES = {
  ok: true, caller_role: 'owner', org_id: 'org-1', rates_visible: true,
  punches: [{
    id: 'p-1', user_id: 'crew-jo', user_name: 'Jo Pruitt', user_email: null, contact_id: 'c-job1', contact_name: 'Slab + trench',
    punch_in_at: iso(NOW - 26 * 3600e3), punch_out_at: iso(NOW - 18 * 3600e3), minutes: 480, hourly_rate: 30, cost: 240,
    break_minutes: 0, notes: null, flagged: false, flag_reason: null
  }]
}
const TASKS = ['Order rebar for the footings', 'Call the pump truck'].map((text, i) => ({
  id: `td-${i}`, user_id: 'qa-user-1', job_id: 'c-job1', text, done: false, completed_at: null, assigned_to: null,
  due_at: null, created_at: iso(NOW - (i + 1) * 3600e3)
}))

test.describe('the team screens with no signal (states-3)', () => {
  for (const [path, heading, shows] of [
    ['/tasks', 'Tasks', 'Order rebar for the footings'],
    ['/team', 'Team', 'Luis Ortega'],
    ['/timesheets', 'Timesheets', 'Jo Pruitt']
  ] as const) {
    test(`${heading} opened once with a signal shows what it read, with no signal`, async ({ context, page }) => {
      test.slow()
      await signIn(context, { tables: { fh_job_todos: TASKS } })
      await context.route('**/api/org-members-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEAM) }))
      await context.route('**/api/org-timesheets-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PUNCHES) }))
      await openToday(page)
      const main = page.locator('#fh-main')
      await spaGo(page, path)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 })
      await expect(main.getByText(shows).first()).toBeVisible({ timeout: 30_000 })
      await spaGo(page, '/')
      await expect(page.locator('#fh-main h1').first()).toBeVisible()

      await cutSignal(context)
      await spaGo(page, path)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 10_000 })
      // At once, and long after any read would have given up.
      for (const wait of [1_500, 9_000]) {
        await page.waitForTimeout(wait)
        await expect(main.getByText(shows).first(), `${shows} after ${wait} ms`).toBeVisible()
        await expect(main.getByText(/Couldn.t load/)).toHaveCount(0)
        await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
      }
      // And when what it shows was read, as every other screen says.
      await expect(page.getByTestId('connection-line')).toContainText(/Offline\. Showing what was saved (at|yesterday at|on) /)
    })
  }
})

test.describe('the team screens keep what was done with a signal (states-3)', () => {
  test('a task completed and a punch approved stay done when the screens open with no signal', async ({ context, page }) => {
    test.slow()
    await signIn(context, { tables: { fh_job_todos: TASKS } })
    await context.route('**/api/org-members-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEAM) }))
    let approved = false
    await context.route('**/api/org-timesheets-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...PUNCHES, punches: approved ? [] : PUNCHES.punches }) }))
    await context.route('**/api/org-punch-approve', (route) => {
      approved = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, approved_count: 1, approved_ids: ['p-1'], skipped_ids: [], self_skipped: [] }) })
    })
    await openToday(page)
    const main = page.locator('#fh-main')

    // With a signal: a task done, and Jo's punch approved.
    await spaGo(page, '/tasks')
    await main.getByRole('checkbox', { name: 'Complete Order rebar for the footings' }).click({ timeout: 30_000 })
    await expect(main.getByText('Order rebar for the footings')).toHaveCount(0)
    await page.waitForLoadState('networkidle').catch(() => {})
    await spaGo(page, '/timesheets')
    await expect(main.getByText('Jo Pruitt').first()).toBeVisible({ timeout: 30_000 })
    // The shift's own Approve sends at once; Approve all asks for a second
    // tap first (flows-ops-r2).
    await main.getByRole('button', { name: 'Approve shift', exact: true }).first().click()
    await expect.poll(() => approved).toBe(true)
    // Jo's shift leaves the waiting list. Its name stays in the folded
    // Approved today list (flows-ops-r2), so the check is on what waits.
    await expect(main.getByText('No timesheets are waiting for approval.')).toBeVisible()
    await expect(main.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
    await page.waitForLoadState('networkidle').catch(() => {})
    await spaGo(page, '/')
    await expect(page.locator('#fh-main h1').first()).toBeVisible()

    // No signal: each screen shows what is true, not the work as it was before.
    await cutSignal(context)
    await spaGo(page, '/tasks')
    await expect(main.getByText('Call the pump truck')).toBeVisible({ timeout: 10_000 })
    await expect(main.getByText('Order rebar for the footings')).toHaveCount(0)
    await spaGo(page, '/timesheets')
    await expect(page.getByRole('heading', { level: 1, name: 'Timesheets' })).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(1_500)
    await expect(main.getByText('No timesheets are waiting for approval.')).toBeVisible()
    await expect(main.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
  })
})

test.describe('Jobs opened with no signal when only Today was opened (states-3)', () => {
  test('says the list is not saved on this phone yet, never gray rows for good or tabs that count 0', async ({ context, page }, testInfo) => {
    await signIn(context)
    await openToday(page)
    // Jobs' code is on the phone, its list was never read.
    await warmJobsCode(page)
    await cutSignal(context)
    await spaGo(page, '/jobs')
    await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 10_000 })
    const main = page.locator('#fh-main')
    await expect(main.locator('.fhc-skel-away')).toContainText(/No signal\. This is not saved on this (phone|computer) yet\./, { timeout: 3_000 })
    await page.waitForTimeout(3_000)
    await expect(main.locator('.fhc-skel-row')).toHaveCount(0)
    await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
    if (isPhone(testInfo.project.name)) {
      // An unknown count is not 0.
      const tabs = page.getByRole('tablist', { name: 'Job stages' })
      for (const name of ['Jobs', 'Done']) await expect(tabs.getByRole('tab', { name: new RegExp(`^${name}`) })).not.toHaveText(new RegExp(`^${name}\\s*0$`))
    }
  })
})

test.describe('Money opened with no signal when only Today was opened (states-3)', () => {
  test('says it is not saved here yet, with no gray placeholders left standing', async ({ context, page }) => {
    await signIn(context)
    await openToday(page)
    // Money's code is on the device, its figures were never read.
    await page.evaluate(() => Promise.all([`${'/src/screens/Invoices.tsx'}`, `${'/src/components/desktop/SnowInvoicesBuild.tsx'}`]
      .map((file) => import(/* @vite-ignore */ file).then(() => true, () => false))))
    await cutSignal(context)
    await spaGo(page, '/invoices')
    await expect(page.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible({ timeout: 10_000 })
    const main = page.locator('#fh-main')
    await expect(main.locator('.fhc-skel-away').first()).toContainText(/No signal\. This is not saved on this (phone|computer) yet\./, { timeout: 3_000 })
    await page.waitForTimeout(3_000)
    await expect(main.locator('.fhc-skel, .fhc-skel-row')).toHaveCount(0)
    await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
  })
})

// ---- states-r2: an error card stays while the app keeps trying ----

test.describe('a screen that cannot reach the server (states-r2)', () => {
  test('keeps its error card and Try again while the app retries, and the data replaces it once a read lands', async ({ context, page }) => {
    test.slow()
    await signIn(context)
    await openToday(page)
    await warmJobsCode(page)
    // The phone says online, but no read is answered.
    const dead = { on: true }
    let attempts = 0
    await context.route((url) => (url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/rest/v1/')) || url.pathname.startsWith('/api/'), (route) => {
      const method = route.request().method()
      if (!dead.on || (method !== 'GET' && method !== 'HEAD' && !route.request().url().includes('/api/'))) return route.fallback()
      attempts += 1
      return route.abort('internetdisconnected')
    })
    await spaGo(page, '/jobs')
    const main = page.locator('#fh-main')
    const card = main.getByRole('alert').filter({ hasText: /Couldn.t load/ })
    await expect(card).toBeVisible({ timeout: 20_000 })
    const triesBefore = attempts

    // For 25 seconds the card holds still: never gray rows, never without its Try again.
    const flips = await page.evaluate(() => new Promise<string[]>((resolve) => {
      const seen: string[] = []
      const started = performance.now()
      const timer = setInterval(() => {
        const root = document.getElementById('fh-main')!
        const cardOn = Array.from(root.querySelectorAll('[role="alert"]')).some((el) => /Couldn.t load/.test(el.textContent || ''))
        const busy = root.querySelectorAll('[aria-busy="true"]').length
        if (!cardOn || busy) seen.push(`${Math.round(performance.now() - started)} ms: card ${cardOn}, busy ${busy}`)
        if (performance.now() - started > 25_000) { clearInterval(timer); resolve(seen) }
      }, 200)
    }))
    expect(flips).toEqual([])
    await expect(card.getByRole('button', { name: /Try again/ })).toBeVisible()
    // One Try again on the screen: the line under the header keeps its words and leaves the button to the card.
    const line = page.getByTestId('connection-line')
    await expect(line).toContainText("Can't reach Fieldhorse. Still trying.")
    await expect(line.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    // One cause in the line and in the card: the phone says it has a signal.
    await expect(card).toContainText("Can't reach Fieldhorse right now.")
    await expect(card).not.toContainText('No signal')
    // It was still trying all along.
    expect(attempts).toBeGreaterThan(triesBefore)

    // The server answers again: the list takes the card's place with no tap.
    dead.on = false
    await expect(main.getByText('Plumbing Bellevue').first()).toBeVisible({ timeout: 20_000 })
    await expect(card).toHaveCount(0)
  })

  test('a list on screen whose refresh died takes the server\'s answer once it is back', async ({ context, page }) => {
    test.slow()
    await signIn(context)
    // The jobs list as the server has it, with a job added while it could not be reached.
    const server = { dead: false, added: false }
    await context.route((url) => (url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/rest/v1/')) || url.pathname.startsWith('/api/'), async (route) => {
      const request = route.request()
      const method = request.method()
      if (server.dead && (method === 'GET' || method === 'HEAD')) return route.abort('internetdisconnected')
      if (!server.added || method !== 'GET' || !/\/rest\/v1\/fh_contacts\?.*limit=2000/.test(request.url())) return route.fallback()
      const answer = restResponse(request.url(), { method, headers: request.headers() })
      const rows = JSON.parse(answer.body) as unknown[]
      rows.unshift({
        ...(rows[0] as Record<string, unknown>), id: 'c-copper', stage: 'job', name: 'Copper Ridge', job_title: 'Copper Ridge footings',
        amount: 8800, created_at: iso(Date.now()), updated_at: iso(Date.now())
      })
      return route.fulfill({ status: answer.status, contentType: 'application/json', headers: answer.headers, body: JSON.stringify(rows) })
    })
    await openToday(page)
    await spaGo(page, '/jobs')
    const main = page.locator('#fh-main')
    // The Jobs list itself, with every read answered: Today names the same
    // job, and is still drawn for a moment after the tap.
    await expect(page).toHaveURL(/\/jobs$/)
    await expect(main.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible({ timeout: 30_000 })
    await expect(main.locator('.fhjl-tab[aria-selected="true"] .fhjl-tab__count')).toBeVisible({ timeout: 30_000 })
    const listed = main.getByRole('tabpanel').getByText('Plumbing Bellevue').first()
    await expect(listed).toBeVisible()

    // The phone still says online, but no read is answered. The list goes
    // stale in the pocket, and its refresh on return dies.
    server.dead = true
    await page.waitForTimeout(31_000)
    const visibility = (state: 'hidden' | 'visible') => page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => s === 'hidden' })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }, state)
    await visibility('hidden')
    await page.waitForTimeout(300)
    await visibility('visible')
    const failed = main.getByRole('alert').filter({ hasText: /Couldn.t (refresh|load)/ })
    await expect(failed.first()).toBeVisible({ timeout: 20_000 })
    await expect(listed).toBeVisible()

    // The server answers again, with the job added meanwhile: no tap needed.
    server.added = true
    server.dead = false
    await expect(main.getByText(/Copper Ridge/).first()).toBeVisible({ timeout: 20_000 })
    await expect(failed).toHaveCount(0)
  })

  test('the card names the cause the line names when the signal goes and comes back', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'one check, on the phone')
    test.slow()
    await signIn(context)
    await openToday(page)
    // Leads gets no answer while the phone says it has a signal.
    await context.route((url) => url.pathname === '/rest/v1/fh_leads', (route) => route.abort('connectionrefused'))
    await spaGo(page, '/leads')
    const card = page.locator('#fh-main .fh-data-error')
    const line = page.getByTestId('connection-line')
    await expect(card).toBeVisible({ timeout: 45_000 })
    await expect(card).toContainText("Can't reach Fieldhorse right now.")

    // The signal goes: the line says Offline, and the card says no signal with it.
    await context.setOffline(true)
    await expect(line).toContainText('Offline.')
    await expect(card).toContainText('No signal right now.', { timeout: 3_000 })
    await expect(card).not.toContainText("Can't reach Fieldhorse")

    // The signal is back and Fieldhorse still does not answer: both say so.
    await context.setOffline(false)
    await expect(card).toContainText("Can't reach Fieldhorse right now.", { timeout: 3_000 })
    await expect(card).not.toContainText('No signal')
  })
})

// ---- states-6: off the dock, a screen whose code is on its way answers at once ----

/** Holds a screen's code until released, as a slow signal does on a first visit. */
async function holdCode(context: BrowserContext, file: RegExp) {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await context.route(file, async (route) => {
    await held
    await route.continue().catch(() => {})
  })
  return () => release()
}

/** Within `ms` of now: the loading shape with this title is on show, and Today is no longer lit. */
function answeredAtOnce(page: Page, title: string, ms = 150) {
  return page.evaluate(([name, wait]) => new Promise<{ shape: string | null; todayLit: boolean }>((resolve) => {
    const started = performance.now()
    const check = () => {
      const shape = Array.from(document.querySelectorAll<HTMLElement>('#fh-main .fh-route-fallback'))
        .find((el) => el.getClientRects().length > 0)?.querySelector('.fh-route-fallback__title')?.textContent ?? null
      const todayLit = document.querySelector('.fhs-dock a[href="/"]')?.getAttribute('aria-current') === 'page'
      if ((shape === name && !todayLit) || performance.now() - started > (wait as number)) resolve({ shape, todayLit })
      else requestAnimationFrame(check)
    }
    check()
  }), [title, ms] as const)
}

test.describe('a first visit off the dock (states-6)', () => {
  test.skip(({ isMobile }) => !isMobile, 'the dock is the phone\'s')

  test('the bell, Settings and Team swap at once to the loading shape with the screen\'s name', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context)
    const releases = {
      Notifications: await holdCode(context, /\/src\/screens\/Notifications\.tsx/),
      Settings: await holdCode(context, /\/src\/screens\/Settings\.tsx/),
      Team: await holdCode(context, /\/src\/screens\/Team\.tsx/)
    }
    await openToday(page)
    const steps: Array<[keyof typeof releases, () => Promise<void>, RegExp]> = [
      ['Notifications', () => page.getByRole('banner').getByRole('button', { name: /^Notifications/ }).click(), /\/notifications$/],
      ['Settings', () => spaGo(page, '/settings'), /\/settings$/],
      ['Team', () => spaGo(page, '/team'), /\/team$/]
    ]
    for (const [name, go, url] of steps) {
      await go()
      expect(await answeredAtOnce(page, name), `${name} at once`).toEqual({ shape: name, todayLit: false })
      await expect(page).toHaveURL(url)
      releases[name]()
      await expect(page.locator('.fh-route-fallback')).toHaveCount(0, { timeout: 30_000 })
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await spaGo(page, '/')
      await expect(page.locator('.fhs-dock a[href="/"]')).toHaveAttribute('aria-current', 'page')
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(500)
    }
  })
})

test.describe('a page outside the shell opened from Today (states-6)', () => {
  test('answers the tap at once with the page\'s name, not the app\'s splash over the dock', async ({ context, page }) => {
    await signIn(context)
    const release = await holdCode(context, /\/src\/screens\/Learn\.tsx/)
    await openToday(page)
    await page.locator('#fh-main').getByRole('link', { name: 'Quick guides' }).click()
    const seen = await page.evaluate(() => new Promise<{ title: string | null; splash: boolean; dock: boolean }>((resolve) => {
      const started = performance.now()
      const shown = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).some((el) => el.getClientRects().length > 0)
      const check = () => {
        const title = document.querySelector('.fh-page-loading__title')?.textContent ?? null
        const splash = shown('[data-fh-boot]')
        const dock = shown('.fhs-dock')
        if ((title && !splash && !dock) || performance.now() - started > 150) resolve({ title, splash, dock })
        else requestAnimationFrame(check)
      }
      check()
    }))
    expect(seen).toEqual({ title: 'Quick guides', splash: false, dock: false })
    await expect(page).toHaveURL(/\/learn$/)
    release()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Quick guides', { timeout: 30_000 })
    await expect(page.locator('.fh-page-loading')).toHaveCount(0)
  })
})

// ---- states-9: a messaging setting that cannot be read is not "off" ----

const ENGINE_ON = {
  fh_org_settings: [{ engine_enabled: true }],
  fh_v_inbox: [{
    org_id: 'org-1', company_name: null, last_channel: 'sms', unread_count: 1, pending_drafts: 0, held_messages: 0,
    starred: false, status: 'open', snoozed_until: null, email: null, phone: '555-0142',
    conversation_id: 'conv-ana', client_id: 'cl-ana', client_name: 'Ana Whitlock',
    last_preview: 'Can we push to 11:30?', last_message_at: iso(NOW - 3600e3), latest_stage: 'job'
  }]
}

test.describe('the messaging setting cannot be read (states-9)', () => {
  test('a phone that has seen the Inbox keeps it in the dock, and the screen says it could not check', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'the dock is the phone\'s')
    await signIn(context, { tables: ENGINE_ON })
    await page.goto('/inbox', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const dock = page.getByRole('navigation', { name: 'Primary' })
    await expect(page.getByText('Ana Whitlock')).toBeVisible({ timeout: 30_000 })
    await expect(dock.getByRole('link', { name: 'Inbox' })).toBeVisible()

    // A fresh start whose saved data is gone, with the setting read failing.
    await context.route((url) => url.pathname.endsWith('/rest/v1/fh_org_settings'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream timeout' }) }))
    await page.evaluate(async () => {
      const dbs = await indexedDB.databases()
      await Promise.all(dbs.map((db) => new Promise((resolve) => { const req = indexedDB.deleteDatabase(db.name!); req.onsuccess = req.onerror = req.onblocked = () => resolve(null) })))
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByText("Couldn't load the inbox")).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Inbox turns on with messaging')).toHaveCount(0)
    await expect(dock.getByRole('link', { name: 'Inbox' })).toBeVisible()
    await expect(dock.getByRole('link', { name: 'Schedule' })).toHaveCount(0)
  })

  test('with messaging off the Inbox offers no New message', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/inbox', { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await expect(page.getByText('Inbox turns on with messaging', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#fh-main').getByRole('link', { name: 'New message' })).toHaveCount(0)
  })
})
