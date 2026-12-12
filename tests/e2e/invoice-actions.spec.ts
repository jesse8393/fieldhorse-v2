import { readFileSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test'
import { installMock, restResponse, session } from '../../scripts/qa-mock.mjs'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'
import { signIn } from './helpers/signIn.ts'
import { FAIL, expectPlain, failRest } from './helpers/rawErrors.ts'
import { goInApp, holdPosts, postsTo, twoTaps } from './helpers/doubleTap.ts'
import { documentSendKey } from '../../netlify/functions/lib/email.js'
import { NOW as FORMATS_NOW, TABLES as FORMATS_TABLES, contact as formatsContact, invoice as formatsInvoice } from './helpers/formatsSeed.ts'

// The invoice screen's actions (Phase 9, Task 12, decisions D57 and D62):
// the gold Collect payment, then Resend, PDF and Share link as rows in a
// list (flows-ops-12, craft-phone-18), which fit a 320 px phone and keep
// their names at every width. /invoices/:id is an fh_invoices row; the
// default fixture inv1 is Harold Wickham's open progress draw.

async function installSession(context: BrowserContext) {
  await installMock(context)
  await context.addInitScript((savedSession) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(savedSession))
    localStorage.setItem('fh-onboarding-seen', '1')
  }, session)
}

test.beforeEach(async ({ context }) => {
  await installSession(context)
})

const ACTIONS = ['Collect payment', 'Resend', 'PDF', 'Share link']

async function openInvoice(page: Page, id = 'inv1') {
  await page.goto(`/invoices/${id}`, { waitUntil: 'domcontentloaded', timeout: 20_000 })
  await expect(page.locator('.fhinv-actions')).toBeVisible({ timeout: 30_000 })
}

// Collect payment is a link to its screen; the rest are rows that act as
// buttons, each named by its title alone.
// Every send to a customer asks for a second tap that names the address
// (flows-ops-x2): after the first tap, the tap that sends.
async function confirmSend(page: Page) {
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /^Tap again to email/ }).click()
}

function action(page: Page, name: string) {
  const bar = page.locator('.fhinv-actions')
  return name === 'Collect payment'
    ? bar.getByRole('link', { name, exact: true })
    : bar.getByRole('button', { name, exact: true })
}

// How many lines a control's name takes, from the line boxes of its text.
// A row's name is its title; the line under the title may wrap.
function labelLines(page: Page, name: string) {
  return action(page, name).evaluate((control) => {
    const tops = new Set<number>()
    const walker = document.createTreeWalker(control.querySelector('.fhc-row__title') ?? control, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top))
    }
    return tops.size
  })
}

for (const size of [{ width: 320, height: 640 }, { width: 375, height: 667 }, { width: 390, height: 844 }, { width: 412, height: 915 }, { width: 599, height: 900 }]) {
  test(`the invoice actions fit a ${size.width} px phone`, async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
    await page.setViewportSize(size)
    await openInvoice(page)

    for (const name of ACTIONS) {
      const control = action(page, name)
      await expect(control).toBeVisible()
      const box = await control.boundingBox()
      expect(box!.height, `${name} keeps a 44 px target`).toBeGreaterThanOrEqual(44)
      expect(box!.width, `${name} keeps a 44 px target`).toBeGreaterThanOrEqual(44)
      expect(await labelLines(page, name), `${name} on one line`).toBe(1)
    }
    await nothingRunsOffTheSide(page, `/invoices/inv1 at ${size.width} px`)
    // No word or icon of a control is drawn outside the control's box.
    const spills = await page.locator('.fhinv-actions').evaluate((row) => Array.from(row.querySelectorAll('button, a')).filter((b) => {
      const box = b.getBoundingClientRect()
      const inside = (r: DOMRect) => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
      const range = document.createRange()
      range.selectNodeContents(b)
      return !Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0).every(inside)
    }).map((b) => b.getAttribute('aria-label') || b.textContent?.trim()))
    expect(spills).toEqual([])
    // One gold button on the screen: Collect payment.
    await expect(page.locator('.fhc-btn--primary')).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

// Labels are drawn (not only present for a screen reader) and read on one
// line on a tablet in the phone layout and on a desktop at its narrowest.
for (const { width, project } of [{ width: 600, project: 'mobile' }, { width: 899, project: 'mobile' }, { width: 900, project: 'desktop' }]) {
  test(`the invoice actions keep their labels at ${width} px`, async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith(project), `${project} layout`)
    await page.setViewportSize({ width, height: 900 })
    await openInvoice(page)
    for (const label of ACTIONS) {
      await expect(action(page, label)).toContainText(label, { useInnerText: true })
      expect(await labelLines(page, label), `${label} on one line`).toBe(1)
    }
    await nothingRunsOffTheSide(page, `/invoices/inv1 at ${width} px`)
  })
}

test('Share link shows it is working and keeps its name', async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/rest/v1/fh_public_links*', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.fallback()
  })
  await openInvoice(page)
  const share = action(page, 'Share link')
  await share.click()
  await expect(share).toHaveAttribute('aria-busy', 'true')
  release()
  await expect(share).not.toHaveAttribute('aria-busy', 'true')
  await expect(share).toBeEnabled()
})

test('PDF and Share link keep their tooltips', async ({ page }) => {
  await openInvoice(page)
  for (const name of ['PDF', 'Share link']) {
    await expect(action(page, name)).toHaveAttribute('title', /.+/)
  }
})

test('a desktop keeps the invoice action labels', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop layout')
  await openInvoice(page)
  for (const label of ACTIONS) {
    await expect(action(page, label)).toContainText(label, { useInnerText: true })
  }
  await nothingRunsOffTheSide(page, '/invoices/inv1 on a desktop')
})

// The invoice has a description of its own (D62). The screen's Description
// field holds it, not the job title, and the PDF prints the same words.
const CLIENT = { id: 'cl-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@roy.com' }

function shedJob() {
  return {
    id: 'c-job1', stage: 'job', name: 'Plumbing Bellevue', job_title: 'Slab + trench', amount: 33100,
    user_id: 'qa-user-1', client_id: 'cl-1', phone: '555-0101', email: 'x@y.com', address: '412 Burkitt Station Rd',
    created_at: '2026-09-20T15:00:00.000Z', updated_at: '2026-10-09T15:00:00.000Z', completed_at: null,
    proposal_status: null, milestones: [], follow_up_on: null, notes: null, scope_text: null, fh_clients: CLIENT
  }
}

function shedDeposit(status = 'sent') {
  return {
    id: 'inv-1', contact_id: 'c-job1', client_id: 'cl-1', user_id: 'qa-user-1', sequence_number: 1, title: 'Deposit', amount: 3000,
    status, issued_at: '2026-10-10T15:00:00.000Z', due_at: '2026-10-24T15:00:00.000Z', notes: null,
    description: 'Deposit for the shed slab', created_at: '2026-10-10T15:00:00.000Z', updated_at: '2026-10-10T15:00:00.000Z',
    fh_clients: CLIENT
  }
}

async function installShedInvoice(context: BrowserContext, status = 'sent') {
  let invoice = { org_id: 'org-1', ...shedDeposit(status) }
  await signIn(context, { tables: { fh_contacts: [shedJob()], fh_invoices: [invoice], fh_payments: [] } })
  // The shared fixture only acknowledges writes. This fixture persists
  // the row before returning it, like PostgREST, so reload and revision
  // assertions test confirmed storage rather than an optimistic cache.
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const params = new URL(request.url()).searchParams
      const matched = params.get('id') === `eq.${invoice.id}` &&
        (!params.has('status') || params.get('status') === `eq.${invoice.status}`)
      const single = request.headers().accept?.includes('vnd.pgrst.object')
      if (!matched) {
        await route.fulfill({ status: single ? 406 : 200, json: single ? { code: 'PGRST116', message: 'No matching invoice' } : [] })
        return
      }
      const patch = request.postDataJSON()
      invoice = { ...invoice, ...patch, updated_at: patch.updated_at || '2026-11-10T20:45:00.000Z' }
      await route.fulfill({ status: 200, json: single ? invoice : [invoice] })
      return
    }
    const response = restResponse(request.url(), { method: request.method(), headers: request.headers(), tables: { fh_invoices: [invoice] } })
    await route.fulfill({ status: response.status, body: response.body, contentType: 'application/json', headers: response.headers })
  })
}

test("the Description field holds the invoice's own description, not the job title", async ({ page, context }) => {
  await installShedInvoice(context)
  await openInvoice(page, 'inv-1')
  const field = page.getByLabel('Description, shows on the invoice')
  await expect(field).toHaveValue('Deposit for the shed slab')
  await expect(page.locator('.fhinv-hero').getByText('Slab + trench', { exact: true })).toBeVisible()
})

test('the Description field edits in place and shows in the PDF text', async ({ page, context }) => {
  await installShedInvoice(context)
  const saves: string[] = []
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    if (route.request().method() === 'PATCH') saves.push(route.request().postData() || '')
    await route.fallback()
  })
  await openInvoice(page, 'inv-1')
  const field = page.getByLabel('Description, shows on the invoice')
  await field.fill('Gravel base for the shed pad')
  // Leaving the field saves it: no Save button, no sheet.
  await field.blur()
  await expect.poll(() => saves.length, { timeout: 15_000 }).toBe(1)
  expect(JSON.parse(saves[0]).description).toBe('Gravel base for the shed pad')
  await expect(field).toHaveValue('Gravel base for the shed pad')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const download = page.waitForEvent('download')
  await action(page, 'PDF').click()
  const file = await download
  const text = readFileSync((await file.path()) as string, 'latin1')
  expect(text).toContain('Gravel base for the shed pad')
  expect(text).not.toContain('Deposit for the shed slab')
})

test('PDF waits for a pending description save and downloads the saved words', async ({ page, context }) => {
  await installShedInvoice(context)
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let saves = 0
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    if (route.request().method() === 'PATCH' && 'description' in route.request().postDataJSON()) {
      saves++
      await held
    }
    await route.fallback()
  })
  const downloads: string[] = []
  page.on('download', (file) => downloads.push(file.suggestedFilename()))
  await openInvoice(page, 'inv-1')
  const field = page.getByLabel('Description, shows on the invoice')
  await field.fill('Gravel base for the shed pad')
  await action(page, 'PDF').click()
  const download = page.waitForEvent('download')
  try {
    await expect.poll(() => saves).toBe(1)
    await expect(page.getByText('Saving', { exact: true })).toBeVisible()
    await expect(action(page, 'PDF')).toHaveAttribute('aria-busy', 'true')
    expect(downloads).toEqual([])
  } finally {
    release()
  }
  const file = await download
  const text = readFileSync((await file.path()) as string, 'latin1')
  expect(text).toContain('Gravel base for the shed pad')
  expect(text).not.toContain('Deposit for the shed slab')
  expect(saves).toBe(1)
  await page.reload()
  await expect(field).toHaveValue('Gravel base for the shed pad')
})

test('new description edits survive an older save and persist in order', async ({ page, context }) => {
  await installShedInvoice(context)
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const saves: string[] = []
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    if (route.request().method() === 'PATCH' && 'description' in route.request().postDataJSON()) {
      saves.push(route.request().postDataJSON().description)
      if (saves.length === 1) await held
    }
    await route.fallback()
  })
  await openInvoice(page, 'inv-1')
  const field = page.getByLabel('Description, shows on the invoice')
  await field.fill('First revision')
  await field.blur()
  try {
    await expect.poll(() => saves).toEqual(['First revision'])
    await field.fill('Latest revision with drainage')
    await field.blur()
    // The second blur joins the pending save rather than racing it.
    expect(saves).toEqual(['First revision'])
    await expect(field).toHaveValue('Latest revision with drainage')
  } finally {
    release()
  }
  await expect.poll(() => saves).toEqual(['First revision', 'Latest revision with drainage'])
  await expect(page.getByText('Saving', { exact: true })).toHaveCount(0)
  await expect(field).toHaveValue('Latest revision with drainage')
  await page.reload()
  await expect(field).toHaveValue('Latest revision with drainage')
})

test('Resend waits for the saved description and uses its returned revision', async ({ page, context }) => {
  await installShedInvoice(context)
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let saves = 0
  const revision = '2026-11-10T20:30:00.000Z'
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    const body = route.request().postDataJSON()
    if (route.request().method() === 'PATCH' && body && 'description' in body) {
      saves++
      await held
      await route.fallback({ postData: JSON.stringify({ ...body, updated_at: revision }) })
      return
    }
    await route.fallback()
  })
  const uploads: string[] = []
  await context.route('**/storage/v1/object/**', async (route) => {
    uploads.push(route.request().postDataBuffer()?.toString('latin1') || '')
    await route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } })
  })
  const sends: Array<{ description: string; invoice_updated_at: string }> = []
  await context.route('**/api/send-invoice', async (route) => {
    sends.push(route.request().postDataJSON())
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  await openInvoice(page, 'inv-1')
  await page.getByLabel('Description, shows on the invoice').fill('Gravel base and drainage')
  await action(page, 'Resend').click()
  await confirmSend(page)
  try {
    await expect.poll(() => saves).toBe(1)
    await expect(action(page, 'Resend')).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByText('Saving', { exact: true })).toBeVisible()
    expect(uploads).toEqual([])
    expect(sends).toEqual([])
  } finally {
    release()
  }
  await expect.poll(() => sends.length).toBe(1)
  expect(sends[0]).toMatchObject({ description: 'Gravel base and drainage', invoice_updated_at: revision })
  expect(uploads).toHaveLength(1)
  expect(uploads[0]).toContain('Gravel base and drainage')
  expect(uploads[0]).not.toContain('Deposit for the shed slab')
  expect(saves).toBe(1)
})

for (const name of ['PDF', 'Resend', 'Share link']) {
  test(`${name} stops after a failed description save and keeps an explicit retry`, async ({ page, context }) => {
    await installShedInvoice(context)
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let fail = true
    let saves = 0
    await context.route('**/rest/v1/fh_invoices*', async (route) => {
      if (route.request().method() === 'PATCH' && 'description' in route.request().postDataJSON()) {
        saves++
        if (fail) {
          await held
          await route.fulfill({ status: 403, json: { message: 'Description write rejected' } })
          return
        }
      }
      await route.fallback()
    })
    let outputs = 0
    page.on('download', () => outputs++)
    await context.route('**/storage/v1/object/**', async (route) => {
      outputs++
      await route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } })
    })
    await context.route('**/api/send-invoice', async (route) => {
      outputs++
      await route.fulfill({ status: 200, json: { ok: true } })
    })
    await context.route('**/rest/v1/fh_public_links*', async (route) => {
      if (route.request().method() === 'POST') outputs++
      await route.fallback()
    })
    await openInvoice(page, 'inv-1')
    const field = page.getByLabel('Description, shows on the invoice')
    await field.fill('Keep these unsaved words')
    await action(page, name).click()
    if (name === 'Resend') await confirmSend(page)
    try {
      await expect.poll(() => saves).toBe(1)
      await expect(action(page, name)).toHaveAttribute('aria-busy', 'true')
      expect(outputs).toBe(0)
    } finally {
      release()
    }
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveValue('Keep these unsaved words')
    await expect(action(page, name)).not.toHaveAttribute('aria-busy', 'true')
    expect(outputs).toBe(0)
    fail = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByText('Saving', { exact: true })).toHaveCount(0)
    expect(saves).toBe(2)
    expect(outputs).toBe(0)
    await page.reload()
    await expect(field).toHaveValue('Keep these unsaved words')
  })
}

test('an update returning no row keeps the description unsaved', async ({ page, context }) => {
  await installShedInvoice(context)
  await context.route('**/rest/v1/fh_invoices*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 200, json: null })
      return
    }
    await route.fallback()
  })
  let downloads = 0
  page.on('download', () => downloads++)
  await openInvoice(page, 'inv-1')
  const field = page.getByLabel('Description, shows on the invoice')
  await field.fill('Do not report this saved')
  await field.blur()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await action(page, 'PDF').click()
  await expect(action(page, 'PDF')).not.toHaveAttribute('aria-busy', 'true')
  await expect(field).toHaveValue('Do not report this saved')
  expect(downloads).toBe(0)
})

// The job's money view (JobMoney, /jobs/:id?tab=financials) bills the whole
// balance when no draw is open, so a paid deposit's description must not
// stand in for it: the job title prints instead.
test('with no open draw the job money view shows the job title, not a paid draw\'s description', async ({ page, context }) => {
  await installShedInvoice(context, 'paid')
  await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const service = page.locator('.fh-invoice-detail__service')
  await expect(service).toBeVisible({ timeout: 30_000 })
  await expect(service.getByText('Slab + trench')).toBeVisible()
  await expect(service.getByText('Deposit for the shed slab')).toHaveCount(0)
})

// DATA-05: a job keeps a copy of the client's email from when it was made
// (x@y.com here). The office corrects the email on the client (jeff@roy.com),
// so every way a job's invoice is emailed goes to the client's email.
async function captureInvoiceSends(context: BrowserContext) {
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
  const sends: Array<{ recipient_email: string }> = []
  await context.route('**/api/send-invoice', async (route) => {
    sends.push(route.request().postDataJSON())
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  return sends
}

test("Resend on a job's invoice goes to the client's current email", async ({ page, context }) => {
  await installShedInvoice(context)
  const sends = await captureInvoiceSends(context)
  await openInvoice(page, 'inv-1')
  await action(page, 'Resend').click()
  await confirmSend(page)
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  expect(sends[0].recipient_email).toBe('jeff@roy.com')
})

test("Email on the job's money view goes to the client's current email", async ({ page, context }) => {
  await installShedInvoice(context)
  const sends = await captureInvoiceSends(context)
  await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const email = page.getByRole('button', { name: 'Email', exact: true })
  await expect(email).toBeVisible({ timeout: 30_000 })
  await email.click()
  await confirmSend(page)
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  expect(sends[0].recipient_email).toBe('jeff@roy.com')
})

// raw-errors-7: a refused send showed the provider's English, its HTTP code
// and web address; a send after the sign in ran out showed invalid_token.
test('a refused send says in plain words that the email did not go out', async ({ page, context }) => {
  await installShedInvoice(context)
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
  let answer: { status: number; json: object } = { status: 502, json: { error: 'send_failed', provider_status: 403, detail: 'The gmail.com domain is not verified. Please, add and verify your domain on https://resend.com/domains' } }
  await context.route('**/api/send-invoice', (route) => route.fulfill(answer))
  await openInvoice(page, 'inv-1')
  const toasts = page.locator('[data-sonner-toaster]')
  await action(page, 'Resend').click()
  await confirmSend(page)
  await expectPlain(toasts, 'The email did not go out. Try again, or download the PDF and send it yourself.')
  await expect(page.getByText(/resend\.com|gmail\.com/)).toHaveCount(0)
  answer = { status: 401, json: { error: 'invalid_token' } }
  await action(page, 'Resend').click()
  await confirmSend(page)
  await expectPlain(toasts, 'Your sign in ran out. Sign in again, then try again.')
})

// raw-errors-13: the job's money view told the owner to add Resend keys in
// Netlify.
test("Email on the job's money view with no email sender says what to do", async ({ page, context }) => {
  await installShedInvoice(context)
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
  await context.route('**/api/send-invoice', (route) => route.fulfill({ status: 503, json: { error: 'sender_not_configured', message: 'Email sender is not configured yet.' } }))
  await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const email = page.getByRole('button', { name: 'Email', exact: true })
  await expect(email).toBeVisible({ timeout: 30_000 })
  await email.click()
  await confirmSend(page)
  await expectPlain(page.locator('[data-sonner-toaster]'), 'Downloaded the PDF so you can email it manually.')
})

// raw-errors-6: Void refused by the database showed the policy's words.
test('a refused Void says so in plain words', async ({ page, context }) => {
  await installShedInvoice(context)
  await failRest(context, 'fh_invoices', 'PATCH', FAIL.rls('fh_invoices'))
  await openInvoice(page, 'inv-1')
  await page.getByRole('button', { name: /^void$/i }).click()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: /tap again/i }).click()
  await expectPlain(page.locator('[data-sonner-toaster]'), 'Your role does not allow this. Ask an owner or admin.')
})

// raw-errors-4: a payment on no signal said "TypeError: Failed to fetch",
// and after the sign in ran out it said "JWT expired".
test('a payment on the invoice with no signal or a lapsed sign in says so in plain words', async ({ page, context }) => {
  await installShedInvoice(context)
  let answer: 'drop' | 'jwt' = 'drop'
  await context.route((url) => url.pathname === '/rest/v1/fh_payments', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    return answer === 'drop' ? route.abort('failed') : route.fulfill(FAIL.jwt())
  })
  await page.goto('/invoices/inv-1/payment', { waitUntil: 'domcontentloaded' })
  const amount = page.getByLabel('Amount')
  await expect(amount).toBeVisible({ timeout: 30_000 })
  await amount.fill('500')
  // The one payment form says it once, on the line above Record, as the
  // job's form always did (forms-20).
  const line = page.locator('.fhnew-error')
  await page.getByRole('button', { name: /^record/i }).click()
  await expectPlain(line, 'The payment was not recorded. No signal right now. Your work is still here, so try again when the signal is back.')
  answer = 'jwt'
  await page.getByRole('button', { name: /^record/i }).click()
  await expectPlain(line, 'The payment was not recorded. Your sign in ran out. Sign in again, then try again.')
})

test("emailing a draw from the job's invoices goes to the client's current email", async ({ page, context }) => {
  await installShedInvoice(context)
  const sends = await captureInvoiceSends(context)
  await page.goto('/jobs/c-job1?tab=draws', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const row = page.locator('.fh-draws-row').first()
  const email = row.getByRole('button', { name: /^Email/ })
  await expect(email).toBeVisible({ timeout: 30_000 })
  await email.click()
  // Email asks for a second tap, with the address on the button (flows-ops-4).
  const again = row.getByRole('button', { name: 'Tap again to email jeff@roy.com' })
  await expect(again).toBeVisible()
  await page.waitForTimeout(600)
  expect(sends).toHaveLength(0)
  await again.click()
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  expect(sends[0].recipient_email).toBe('jeff@roy.com')
})

// M-08 and DATA-03: a payment on a job a teammate created carries the
// teammate's id. Delete goes by id, and a delete that removed nothing says
// so instead of "Payment deleted".
function teammatePaymentTables() {
  const job = { ...shedJob(), id: 'c-team', user_id: 'teammate-9', amount: 12800 }
  const payment = { id: 'pay-team', user_id: 'teammate-9', contact_id: 'c-team', amount: 6400, method: 'check', reference: '1042', kind: 'deposit', paid_on: '2026-11-10', created_at: '2026-11-10T15:00:00.000Z', invoice_id: null }
  return { fh_contacts: [job], fh_payments: [payment], fh_invoices: [], fh_change_orders: [], fh_closeouts: [] }
}

async function tapDeletePayment(page: Page) {
  await page.goto('/jobs/c-team?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const del = page.getByRole('button', { name: /delete the \$6,400(\.00)? payment/i }).first()
  await expect(del).toBeVisible({ timeout: 30_000 })
  await del.click()
  await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
  await page.getByRole('button', { name: /tap again to delete/i }).first().click()
}

// OPS-02: a fast double tap on a payment's delete must not delete it. A
// second tap within half a second of arming is ignored; a later one deletes.
test('a fast double tap on a payment delete does not delete the payment', async ({ page, context }) => {
  await signIn(context, { tables: teammatePaymentTables() })
  const deletes: string[] = []
  page.on('request', (r) => { if (r.method() === 'DELETE' && r.url().includes('/fh_payments')) deletes.push(r.url()) })
  await page.goto('/jobs/c-team?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const del = page.getByRole('button', { name: /delete the \$6,400(\.00)? payment/i }).first()
  await expect(del).toBeVisible({ timeout: 30_000 })
  await del.click()
  await page.getByRole('button', { name: /tap again to delete/i }).first().click({ delay: 0 })
  await page.waitForTimeout(700)
  expect(deletes).toEqual([])
  await page.getByRole('button', { name: /tap again to delete/i }).first().click()
  await expect.poll(() => deletes.length).toBe(1)
})

test("deleting a teammate's payment deletes it by id", async ({ page, context }) => {
  await signIn(context, { tables: teammatePaymentTables() })
  const deletes: string[] = []
  page.on('request', (r) => { if (r.method() === 'DELETE' && r.url().includes('/fh_payments')) deletes.push(new URL(r.url()).search) })
  await tapDeletePayment(page)
  await expect(page.getByText('Payment deleted').first()).toBeVisible()
  expect(deletes.length).toBe(1)
  expect(deletes[0]).toContain('id=eq.pay-team')
  expect(deletes[0]).not.toContain('user_id')
})

test('a payment delete that removes nothing says it failed', async ({ page, context }) => {
  await signIn(context, { tables: teammatePaymentTables() })
  await context.route('**/rest/v1/fh_payments*', async (route) => {
    if (route.request().method() === 'DELETE') { await route.fulfill({ status: 200, json: [] }); return }
    await route.fallback()
  })
  await tapDeletePayment(page)
  await expect(page.getByText("Couldn't delete payment").first()).toBeVisible()
  await expect(page.getByText('Payment deleted')).toHaveCount(0)
})

// DATA-03: an expense a teammate logged carries the teammate's id. The
// delete goes by id, and one that removed nothing says so.
function teammateExpenseTables() {
  const job = { ...shedJob(), id: 'c-team', user_id: 'teammate-9', amount: 12800 }
  const expense = { id: 'exp-team', user_id: 'teammate-9', contact_id: 'c-team', description: 'Rebar', category: 'Materials', amount: 420, date: '2026-11-10', created_at: '2026-11-10T15:00:00.000Z' }
  return { fh_contacts: [job], fh_expenses: [expense], fh_payments: [], fh_invoices: [], fh_subs: [] }
}

test("deleting a teammate's expense deletes it by id", async ({ page, context }) => {
  await signIn(context, { tables: teammateExpenseTables() })
  const deletes: string[] = []
  page.on('request', (r) => { if (r.method() === 'DELETE' && r.url().includes('/fh_expenses')) deletes.push(new URL(r.url()).search) })
  await page.goto('/jobs/c-team?tab=expenses', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const del = page.getByRole('button', { name: 'Delete expense' }).first()
  await expect(del).toBeVisible({ timeout: 30_000 })
  await del.click()
  await expect(page.getByText('Expense removed').first()).toBeVisible()
  expect(deletes.length).toBe(1)
  expect(deletes[0]).toContain('id=eq.exp-team')
  expect(deletes[0]).not.toContain('user_id')
})

test('an expense delete that removes nothing says it failed', async ({ page, context }) => {
  await signIn(context, { tables: teammateExpenseTables() })
  await context.route('**/rest/v1/fh_expenses*', async (route) => {
    if (route.request().method() === 'DELETE') { await route.fulfill({ status: 200, json: [] }); return }
    await route.fallback()
  })
  await page.goto('/jobs/c-team?tab=expenses', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const del = page.getByRole('button', { name: 'Delete expense' }).first()
  await expect(del).toBeVisible({ timeout: 30_000 })
  await del.click()
  await expect(page.getByText("Couldn't delete").first()).toBeVisible()
  await expect(page.getByText('Expense removed')).toHaveCount(0)
})

// M-12: a paid draw keeps its amount and status. Edit on a job's invoice
// opens the invoice's own edit screen (flows-ops-9), which edits no paid
// invoice, so a paid row offers no Edit, as the invoice's own screen does,
// and the edit screen itself saves nothing for one.
test('a paid draw cannot be edited to a new amount or set back to draft', async ({ page, context }) => {
  const draw = { ...shedDeposit('paid'), org_id: 'org-1', amount: 5000 }
  const payment = { id: 'pay-1', user_id: 'qa-user-1', contact_id: 'c-job1', invoice_id: 'inv-1', amount: 5000, method: 'check', kind: 'deposit', paid_on: '2026-10-12', created_at: '2026-10-12T15:00:00.000Z' }
  await signIn(context, { tables: { fh_contacts: [{ ...shedJob(), amount: 10000 }], fh_invoices: [draw], fh_payments: [payment], fh_change_orders: [] } })
  const patches: any[] = []
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/fh_invoices')) patches.push(r.postDataJSON()) })
  await page.goto('/jobs/c-job1?tab=draws', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const row = page.locator('.fh-draws-row').first()
  await expect(row.getByRole('link', { name: /open invoice/i })).toBeVisible({ timeout: 30_000 })
  await expect(row.getByRole('link', { name: /^Edit / })).toHaveCount(0)
  await expect(row.getByRole('button', { name: /^Edit / })).toHaveCount(0)
  await expect(page.locator('.fh-draws input, .fh-draws textarea')).toHaveCount(0)

  await page.goto('/invoices/inv-1/edit', { waitUntil: 'domcontentloaded' })
  const amount = page.getByLabel('Amount')
  // At rest the invoice's Amount reads as money (forms-6).
  await expect(amount).toHaveValue('5,000.00', { timeout: 30_000 })
  await amount.fill('8000')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Paid and void invoices cannot be edited.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Draft', exact: true })).toHaveCount(0)
  expect(patches).toHaveLength(0)
})

// M-20: the Expenses list keeps cents on each row and the total.
test('expenses show cents', async ({ page, context }) => {
  const tables = teammateExpenseTables()
  tables.fh_expenses = [{ ...tables.fh_expenses[0], amount: 420.5 }, { ...tables.fh_expenses[0], id: 'exp-2', description: 'Forms', amount: 79.25 }]
  await signIn(context, { tables })
  await page.goto('/jobs/c-team?tab=expenses', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  await expect(page.getByText('$420.50').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('$79.25').first()).toBeVisible()
  await expect(page.getByText('$499.75').first()).toBeVisible()
})

// DATA-07: after a payment the job's Money tab reads its money again, so
// it does not keep the old balance until the app refocuses.
test('after a payment the Money tab reads its money again', async ({ page, context }) => {
  await signIn(context, { tables: { fh_contacts: [shedJob()], fh_invoices: [], fh_payments: [], fh_change_orders: [] } })
  const reads: { at: number; url: string }[] = []
  page.on('request', (r) => {
    const url = r.url()
    if (r.method() === 'GET' && url.includes('/rest/v1/')) reads.push({ at: Date.now(), url: decodeURIComponent(url) })
  })
  await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  const collect = page.getByRole('button', { name: /collect payment/i }).first()
  await expect(collect).toBeVisible({ timeout: 30_000 })
  await collect.click()
  await page.waitForURL(/\/jobs\/c-job1\/payment/)
  await page.getByLabel('Amount').fill('500')
  const tapped = Date.now()
  await page.getByRole('button', { name: /^record/i }).click()
  await page.waitForURL((u) => !u.pathname.endsWith('/payment'), { timeout: 15_000 })
  // The Money tab's own bundle (the job read with its client embed), not
  // only the job header.
  const bundleReads = () => reads.filter((r) => r.at > tapped && r.url.includes('/fh_contacts') && r.url.includes('fh_clients!fh_contacts_client_id_fkey') && r.url.includes('id=eq.c-job1')).length
  await expect.poll(bundleReads, { timeout: 5_000 }).toBeGreaterThan(0)
})

// M-22: the invoice, payment, draw and change order editors keep amounts
// to two decimals, as the create screens do.
test.describe('money editors keep two decimals', () => {
  test('invoice edit', async ({ page, context }) => {
    await installShedInvoice(context)
    await page.goto('/invoices/inv-1/edit', { waitUntil: 'domcontentloaded' })
    const amount = page.getByLabel('Amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    await amount.fill('')
    await amount.pressSequentially('1.005')
    await expect(amount).toHaveValue('1.00')
  })

  test('invoice payment', async ({ page, context }) => {
    await installShedInvoice(context)
    await page.goto('/invoices/inv-1/payment', { waitUntil: 'domcontentloaded' })
    const amount = page.getByLabel('Amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    await amount.fill('')
    await amount.pressSequentially('1.005')
    await expect(amount).toHaveValue('1.00')
  })

  // Edit on a job's invoice opens the invoice's own edit screen (flows-ops-9).
  test('draw editor', async ({ page, context }) => {
    await installShedInvoice(context)
    await page.goto('/jobs/c-job1?tab=draws', { waitUntil: 'domcontentloaded' })
    const edit = page.locator('.fh-draws-row').getByRole('link', { name: /^Edit / }).first()
    await expect(edit).toBeVisible({ timeout: 30_000 })
    await edit.click()
    await expect(page).toHaveURL(/\/invoices\/inv-1\/edit$/)
    const amount = page.getByLabel('Amount')
    // At rest the invoice's Amount reads as money (forms-6).
    await expect(amount).toHaveValue('3,000.00', { timeout: 30_000 })
    await amount.fill('')
    await amount.pressSequentially('1.005')
    await expect(amount).toHaveValue('1.00')
  })

  test('change order editor keeps a credit and two decimals', async ({ page, context }) => {
    await signIn(context, { tables: { fh_contacts: [shedJob()], fh_invoices: [], fh_payments: [], fh_change_orders: [] } })
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded' })
    const add = page.getByRole('button', { name: 'Add', exact: true })
    await expect(add).toBeVisible({ timeout: 30_000 })
    await add.click()
    const amount = page.locator('input[inputmode="decimal"]').first()
    await amount.pressSequentially('-12.345')
    await expect(amount).toHaveValue('-12.34')
  })
})

// DATA-18: a change order write that changed no row never says it saved.
// The change order here was written by a teammate; anyone who may edit the
// job's money may send or delete it, and row security decides.
test.describe('a change order write that finds nothing to change', () => {
  const teammateCo = { id: 'co-team', org_id: 'org-1', user_id: 'teammate-9', contact_id: 'c-job1', sequence_number: 3, title: 'Extra footing', description: null, amount: 1800, status: 'draft', created_at: '2026-11-10T15:00:00.000Z' }
  const tables = { fh_contacts: [shedJob()], fh_invoices: [], fh_payments: [], fh_change_orders: [teammateCo] }

  test('a delete that removed nothing does not say deleted', async ({ page, context }) => {
    await signIn(context, { tables })
    await context.route(url => url.pathname.endsWith('/rest/v1/fh_change_orders'), route => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Delete change order', exact: true }).click()
    await page.waitForTimeout(600) // a second tap within 500 ms is ignored (OPS-02)
    await page.getByRole('button', { name: 'Tap again to delete', exact: true }).click()
    await expect(page.getByText("Couldn't delete change order", { exact: true })).toBeVisible()
    await expect(page.getByText('Change order deleted', { exact: true })).toHaveCount(0)
  })

  test("sending a teammate's change order marks it sent by id, and stops when it is gone", async ({ page, context }) => {
    await signIn(context, { tables })
    const patches: string[] = []
    await context.route(url => url.pathname.endsWith('/rest/v1/fh_change_orders'), route => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      patches.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    })
    await context.route(url => url.pathname.endsWith('/rest/v1/fh_public_links'), route => {
      if (route.request().method() !== 'POST') return route.fallback()
      return route.fulfill({ status: 201, json: { id: 'link-co', ...route.request().postDataJSON() } })
    })
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Send for signature', exact: true }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(new URL(patches[0]).searchParams.get('id')).toBe('eq.co-team')
    expect(new URL(patches[0]).searchParams.has('user_id')).toBe(false)
    await expect(page.getByText('This change order changed on another device. The list is read again.', { exact: true })).toBeVisible()
    await expect(page.getByText('Approval link copied', { exact: true })).toHaveCount(0)
  })
})

// OPS-11: one Back after saving an invoice edit or recording a payment
// leaves the invoice, instead of landing on the same invoice again.
for (const flow of ['edit', 'payment'] as const) {
  test(`one Back after the invoice ${flow} screen saves leaves the invoice`, async ({ page, context }) => {
    await installShedInvoice(context)
    await page.goto('/money', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    await page.goto('/invoices/inv-1', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    await expect(page.locator('.fhinv-actions')).toBeVisible({ timeout: 30_000 })
    if (flow === 'edit') await page.getByRole('link', { name: 'Edit', exact: true }).first().click()
    else await action(page, 'Collect payment').click()
    await expect(page).toHaveURL(new RegExp(`/invoices/inv-1/${flow}$`))
    const amount = page.getByLabel('Amount')
    await expect(amount).toBeVisible({ timeout: 30_000 })
    if (flow === 'edit') {
      await amount.fill('3000')
      await page.getByRole('button', { name: /^save/i }).click()
    } else {
      await amount.fill('100')
      await page.getByRole('button', { name: /^record/i }).click()
    }
    await expect(page).toHaveURL(/\/invoices\/inv-1$/)
    await expect(page.locator('.fhinv-actions')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Back' }).first().click()
    await expect(page).not.toHaveURL(/\/invoices\/inv-1/)
  })
}

// OPS-15: warn on overpayment, block future receipts and omit a check
// number hidden by choosing cash.
test('the invoice payment form blocks future receipts and drops a hidden check number', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-12-09T18:00:00Z'))
  await installShedInvoice(context)
  const posts: any[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/rest/v1/fh_payments')) posts.push(r.postDataJSON()) })
  await page.goto('/invoices/inv-1/payment', { waitUntil: 'domcontentloaded' })
  const amount = page.getByLabel('Amount')
  await expect(amount).toBeVisible({ timeout: 30_000 })
  await amount.fill('99999')
  await expect(page.getByText(/more than the \$3,000(\.00)? still owed/i)).toBeVisible()
  await amount.fill('100')
  const paidOn = page.getByLabel('Paid on')
  await paidOn.fill('2026-12-11')
  await expect(page.getByText('Choose today or an earlier date.')).toBeVisible()
  await page.getByRole('button', { name: /^record/i }).click()
  await expect(paidOn).toBeFocused()
  expect(posts).toHaveLength(0)
  await paidOn.fill('2026-12-09')
  await page.getByLabel('Check number').fill('1042')
  // Method is a row of chips (forms-20).
  await page.getByRole('group', { name: 'Method' }).getByRole('button', { name: 'Cash', exact: true }).click()
  await page.getByRole('button', { name: /^record/i }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0].paid_on).toBe('2026-12-09')
  expect(posts[0].reference ?? null).toBeNull()
  expect(posts[0].method).toBe('cash')
})

// OPS-02: a fast double tap on Void must not void. A second tap within
// half a second of arming is ignored; a later one voids.
test('a fast double tap on Void does not void the invoice', async ({ page, context }) => {
  await installShedInvoice(context)
  const voids: string[] = []
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/fh_invoices') && (r.postData() || '').includes('"void"')) voids.push(r.url()) })
  await openInvoice(page, 'inv-1')
  const voidButton = page.getByRole('button', { name: /^void$/i })
  await expect(voidButton).toBeVisible()
  await voidButton.click()
  await page.getByRole('button', { name: /tap again/i }).click({ delay: 0 })
  await page.waitForTimeout(700)
  expect(voids).toEqual([])
  await page.getByRole('button', { name: /tap again/i }).click()
  await expect.poll(() => voids.length).toBe(1)
})

// OPS-14: on a phone a draw row keeps its title, dates and buttons apart,
// and Open is a full size target.
for (const width of [320, 390, 412]) {
  test(`a draw row fits a ${width} px phone`, async ({ page, context }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'phone layout')
    await page.setViewportSize({ width, height: 900 })
    await installShedInvoice(context)
    await page.goto('/jobs/c-job1?tab=draws', { waitUntil: 'domcontentloaded' })
    const row = page.locator('.fh-draws-row').first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    const title = row.getByText('Deposit', { exact: true })
    const titleBox = (await title.boundingBox())!
    for (const name of [/^Email /, /^PDF /, /^Edit /]) {
      const b = (await row.getByRole('button', { name }).or(row.getByRole('link', { name })).boundingBox())!
      const overlaps = b.x < titleBox.x + titleBox.width && b.x + b.width > titleBox.x && b.y < titleBox.y + titleBox.height && b.y + b.height > titleBox.y
      expect(overlaps, `${name} covers the title`).toBe(false)
    }
    const due = row.getByText(/^Due /)
    const dueBox = (await due.boundingBox())!
    expect(dueBox.height, 'the due date stays on one line').toBeLessThan(24)
    const open = (await row.getByRole('link', { name: /open invoice/i }).boundingBox())!
    expect(open.height).toBeGreaterThanOrEqual(44)
    await nothingRunsOffTheSide(page, `/jobs/c-job1?tab=draws at ${width} px`)
  })
}

// D13: on a wide screen the intro and the To, Invoice and Amount facts
// sit in the same centred column as the actions, not at the left edge.
test('the remind screen keeps its intro and facts in the centred column', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Desktop width')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/invoices/inv1/remind', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  await expect(page.locator('.fhinv-facts')).toBeVisible({ timeout: 30_000 })
  const lefts = await page.evaluate(() => ['.fhinv-intro', '.fhinv-facts', '.fhinv-actions']
    .map((sel) => Math.round(document.querySelector(sel)!.getBoundingClientRect().left)))
  expect(lefts[0]).toBe(lefts[2])
  expect(lefts[1]).toBe(lefts[2])
})

// An invoice's email kept its busy state on the screen that started it.
// Leave the job's money view while Email is still going out on a weak
// signal, or open the same invoice from another screen, and Send was free
// again: one more tap emailed the customer the same invoice twice. Every
// screen that sends an invoice now reads one app wide list of sends.
test.describe('an invoice email going out is busy on every screen', () => {
  async function slowInvoiceSends(context: BrowserContext) {
    await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa-invoice.pdf' } }))
    const sends = postsTo(context, '/api/send-invoice')
    // A weak signal: the send takes 6 seconds to answer.
    await holdPosts(context, '**/api/send-invoice', 6000, () => ({ status: 200, json: { ok: true } }))
    return sends
  }

  async function emailFromJobMoney(page: Page, sends: Request[]) {
    await page.goto('/jobs/c-job2?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    const email = page.getByRole('button', { name: /^(Email|Sending…)$/ })
    await expect(email).toBeEnabled({ timeout: 30_000 })
    await email.click()
    await confirmSend(page)
    await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(1)
  }

  test('Resend on the invoice screen waits for the job money view', async ({ page, context }) => {
    await signIn(context)
    const sends = await slowInvoiceSends(context)
    await emailFromJobMoney(page, sends)
    await goInApp(page, '/invoices/inv1')
    const resend = page.locator('.fhinv-actions').getByRole('button', { name: /^(Resend|Send)$/ })
    await expect(resend).toBeVisible({ timeout: 30_000 })
    const busy = await resend.getAttribute('aria-busy')
    await resend.click({ force: true })
    await page.waitForTimeout(1500)
    expect(sends.map((r) => r.postDataJSON()?.invoice_id), 'one invoice, one email').toEqual(['inv1'])
    expect(busy, 'Resend shows the email going out').toBe('true')
  })

  test('the job money view still shows Email busy after leaving and coming back', async ({ page, context }) => {
    await signIn(context)
    const sends = await slowInvoiceSends(context)
    await emailFromJobMoney(page, sends)
    await goInApp(page, '/jobs/c-job2?tab=overview')
    await page.waitForTimeout(800)
    await goInApp(page, '/jobs/c-job2?tab=financials')
    const again = page.getByRole('button', { name: /^(Email|Sending…)$/ })
    await expect(again).toBeVisible({ timeout: 30_000 })
    const disabled = await again.isDisabled()
    await again.click({ force: true })
    await page.waitForTimeout(1500)
    expect(sends.length, 'one invoice, one email').toBe(1)
    expect(disabled, 'Email shows the email going out').toBe(true)
  })

  test("Email draw to client waits for the job money view's email of the same invoice", async ({ page, context }) => {
    await signIn(context)
    const sends = await slowInvoiceSends(context)
    await emailFromJobMoney(page, sends)
    await goInApp(page, '/jobs/c-job2?tab=draws')
    const row = page.locator('.fh-draws-row').filter({ hasText: 'Progress draw 1' })
    const draw = row.getByRole('button', { name: /^Email / })
    await expect(draw).toBeVisible({ timeout: 30_000 })
    const disabled = await draw.isDisabled()
    await draw.click({ force: true })
    await page.waitForTimeout(1500)
    expect(sends.map((r) => r.postDataJSON()?.invoice_id), 'one invoice, one email').toEqual(['inv1'])
    expect(disabled, 'the draw shows its email going out').toBe(true)
  })
})

// Email on a job with nothing billed makes a Balance due invoice for the
// whole balance and emails it. On a weak signal, leaving the tab and coming
// back freed Email while the new invoice was still saving, and a second tap
// made a second Balance due for the same $33,100. The send is now busy app
// wide, and the new invoice's id is made once per send, so a retry after a
// lost answer finds the first row instead of adding another.
test.describe('Email on a job with nothing billed makes one Balance due', () => {
  const unbilled = { fh_contacts: [{ ...shedJob(), client_id: 'cl-1' }], fh_invoices: [], fh_payments: [], fh_change_orders: [] }
  const created = (body: Record<string, unknown>, n: number) => ({ id: `inv-new-${n}`, org_id: 'org-1', sequence_number: n, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), issued_at: null, ...body })

  async function emailButton(page: Page) {
    const email = page.locator('.fh-job-money__actions button').first()
    await expect(email).toBeEnabled({ timeout: 30_000 })
    return email
  }

  test('leaving and coming back while it saves does not make a second invoice', async ({ page, context }) => {
    test.setTimeout(90_000)
    await signIn(context, { tables: unbilled })
    await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa.pdf' } }))
    const inserts = postsTo(context, '/rest/v1/fh_invoices')
    const sends = postsTo(context, '/api/send-invoice')
    // A weak signal: the new invoice takes 4 seconds to save.
    await holdPosts(context, '**/rest/v1/fh_invoices*', 4000, (n, request) => ({ status: 201, json: created(request.postDataJSON(), n) }))
    await context.route('**/api/send-invoice', (route) => route.fulfill({ status: 200, json: { ok: true } }))
    await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    await (await emailButton(page)).click()
    await confirmSend(page)
    await expect.poll(() => inserts.length, { timeout: 20_000 }).toBe(1)
    await goInApp(page, '/jobs/c-job1?tab=overview')
    await page.waitForTimeout(600)
    await goInApp(page, '/jobs/c-job1?tab=financials')
    const again = page.locator('.fh-job-money__actions button').first()
    await expect(again).toBeVisible({ timeout: 30_000 })
    const busy = await again.isDisabled()
    await again.click({ force: true })
    await expect.poll(() => sends.length, { timeout: 20_000 }).toBe(1)
    await page.waitForTimeout(1500)
    expect(inserts.map((r) => `${r.postDataJSON()?.title} $${r.postDataJSON()?.amount}`), 'one balance, one invoice').toEqual(['Balance due $33100'])
    expect(sends.length, 'one invoice, one email').toBe(1)
    expect(busy, 'Email shows the send going out').toBe(true)
  })

  test('a retry after the save lost its answer sends the same invoice id', async ({ page, context }) => {
    test.setTimeout(90_000)
    await signIn(context, { tables: unbilled })
    await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/qa.pdf' } }))
    const ids: string[] = []
    await context.route('**/rest/v1/fh_invoices*', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataJSON()
      ids.push(body.id)
      // The first save's answer never arrives.
      if (ids.length === 1) return route.abort('failed')
      return route.fulfill({ status: 201, json: created(body, ids.length) })
    })
    const sends = postsTo(context, '/api/send-invoice')
    await context.route('**/api/send-invoice', (route) => route.fulfill({ status: 200, json: { ok: true } }))
    await page.goto('/jobs/c-job1?tab=financials', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    await (await emailButton(page)).click()
    await confirmSend(page)
    await expect(page.getByText("Couldn't send invoice", { exact: true })).toBeVisible({ timeout: 20_000 })
    await (await emailButton(page)).click()
    await confirmSend(page)
    await expect.poll(() => sends.length, { timeout: 20_000 }).toBe(1)
    expect(ids).toHaveLength(2)
    expect(ids[0], 'the new invoice has a client made id').toMatch(/^[0-9a-f-]{36}$/)
    expect(ids[1], 'the retry is the same invoice').toBe(ids[0])
  })
})

// A double tap on a change order's Send for signature, while the link was
// still being made, minted two live approval links for one change order,
// and a double tap on Approve wrote it twice. Both take one tap now.
test.describe('a change order takes one tap', () => {
  const co = { id: 'co-1', org_id: 'org-1', contact_id: 'c-job1', user_id: 'qa-user-1', sequence_number: 1, title: 'Extra footing', description: null, amount: 1200, status: 'draft', approval_method: null, approved_by_name: null, approved_at: null, created_at: '2026-11-10T15:00:00.000Z' }
  const tables = { fh_contacts: [shedJob()], fh_invoices: [], fh_payments: [], fh_change_orders: [co], fh_public_links: [] }

  test.beforeEach(async ({ context }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'touch taps')
    await context.addInitScript(() => {
      // The clipboard path, quietly, as a phone without a share sheet.
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true })
    })
  })

  test('Send for signature makes one approval link', async ({ page, context }) => {
    await signIn(context, { tables })
    const links = postsTo(context, '/rest/v1/fh_public_links')
    await holdPosts(context, '**/rest/v1/fh_public_links*', 1500, (n) => ({ status: 201, json: { id: `pl-${n}`, token: `tok${n}`, kind: 'change_order' } }))
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    const sign = page.getByRole('button', { name: 'Send for signature', exact: true })
    await expect(sign).toBeVisible({ timeout: 30_000 })
    await twoTaps(page, sign)
    await expect(page.getByText('Approval link copied', { exact: true }).first()).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(1000)
    expect(links.length, 'one tap, one approval link').toBe(1)
  })

  test('Approve writes once', async ({ page, context }) => {
    await signIn(context, { tables })
    const writes: string[] = []
    await context.route((url) => url.pathname.endsWith('/rest/v1/fh_change_orders'), async (route) => {
      const method = route.request().method()
      if (method !== 'PATCH' && method !== 'POST') return route.fallback()
      writes.push(method)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return route.fulfill({ status: 200, json: { ...co, status: 'approved', approval_method: 'verbal', approved_at: new Date().toISOString() } })
    })
    await page.goto('/jobs/c-job1?tab=change_orders', { waitUntil: 'domcontentloaded', timeout: 20_000 })
    const approve = page.getByRole('button', { name: 'Approve change order', exact: true })
    await expect(approve).toBeVisible({ timeout: 30_000 })
    await twoTaps(page, approve)
    await expect(page.getByText('Change order updated', { exact: true }).first()).toBeVisible({ timeout: 10_000 })
    await page.waitForTimeout(1000)
    expect(writes.length, 'one tap, one write').toBe(1)
  })
})

// When the email went out but the invoice could not be marked sent, the
// server answers "Try again to record it. The customer will not get a
// second email." The retry built and uploaded a new PDF, so the provider
// key, which followed the PDF's path, was new and the customer got a second
// email. A retry now carries the same send id and the same PDF, so the
// provider sees the same email and sends nothing new.
test('Resend after "the customer will not get a second email" repeats the same send', async ({ page, context }) => {
  await signIn(context)
  await context.route('**/storage/v1/object/**', (route) => route.fulfill({ status: 200, json: { Key: 'job-files/i.pdf' } }))
  const sends = postsTo(context, '/api/send-invoice')
  const notSaved = 'The invoice was sent, but it could not be marked as sent. Try again to record it. The customer will not get a second email.'
  let n = 0
  await context.route('**/api/send-invoice', (route) => {
    n += 1
    return n === 1
      ? route.fulfill({ status: 500, json: { error: 'status_not_saved', email_sent: true, email_id: 're_1', message: notSaved, detail: notSaved } })
      : route.fulfill({ status: 200, json: { ok: true } })
  })
  await openInvoice(page)
  const resend = action(page, 'Resend')
  await resend.click()
  await confirmSend(page)
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'second email' })).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1500) // past the settle window
  await resend.click()
  await confirmSend(page)
  await expect.poll(() => sends.length, { timeout: 30_000 }).toBe(2)
  const [first, retry] = sends.map((r) => r.postDataJSON())
  const key = (b: Record<string, unknown>) => documentSendKey('send-invoice', `invoice:${b.invoice_id}`, b, String(b.recipient_email).toLowerCase().trim())
  expect(key(retry), 'the retry the message invites carries the same provider key').toBe(key(first))
  expect(retry.storage_path, 'and the same PDF').toBe(first.storage_path)
})

// formats-1: the app names an invoice by the number its PDF and customer
// link print, PCC-2D3E-01, on the invoice page, the job's Invoices tab,
// Activity and Search, and typing that number in Search finds it.
test('the app names an invoice by the number the customer sees', async ({ context, page, isMobile }) => {
  const OWING = '1c8d2e3f-4051-4b6c-9d7e-8f9a0b1c2d3e'
  const INV = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
  const job = formatsContact({ id: OWING, stage: 'job', name: 'Harold Wickham', job_title: 'Back patio', amount: 4200.75 })
  const bill = formatsInvoice({ id: INV, contact_id: OWING, title: 'Final', amount: 4200.75, status: 'sent', sequence_number: 1, issued_at: '2026-11-10T05:30:00Z', created_at: '2026-11-10T05:30:00Z', due_at: '2026-11-25T05:59:59.999Z' })
  await signIn(context, { tables: { ...FORMATS_TABLES, fh_contacts: [job], fh_invoices: [bill], fh_payments: [] } })
  await page.clock.setFixedTime(FORMATS_NOW)
  await page.goto(`/invoices/${INV}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByText('PCC-2D3E-01', { exact: true })).toBeVisible({ timeout: 30_000 })
  await page.goto(`/jobs/${OWING}?tab=draws`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByText('PCC-2D3E-01', { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/Draw #1/)).toHaveCount(0)
  if (!isMobile) {
    // The desktop job page's documents panel names it the same way.
    await page.goto(`/jobs/${OWING}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const panel = page.locator('.fhd-sec').filter({ has: page.getByRole('heading', { name: 'Documents' }) })
    await expect(panel.getByText('PCC-2D3E-01, Final', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(panel.getByText(/Invoice 1/)).toHaveCount(0)
  }
  await page.goto('/activity', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.getByText(/PCC-2D3E-01 sent: Final/).first()).toBeVisible({ timeout: 30_000 })
  await page.goto('/search', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.getByPlaceholder(/Jobs, customers/).fill('PCC-2D3E-01')
  await expect(page.getByText(/PCC-2D3E-01/).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Final', { exact: true }).first()).toBeVisible()
})

// formats-1: an untitled invoice on the customer page's Projects tab reads
// by its printed number, not "Invoice 1".
test('the customer page names an untitled invoice by its printed number', async ({ context, page }) => {
  const OWING = '1c8d2e3f-4051-4b6c-9d7e-8f9a0b1c2d3e'
  const job = formatsContact({ id: OWING, stage: 'job', name: 'Harold Wickham', job_title: 'Back patio', amount: 4200.75 })
  const bill = formatsInvoice({ id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', contact_id: OWING, title: null, amount: 4200.75, status: 'sent', sequence_number: 1 })
  await signIn(context, { tables: { ...FORMATS_TABLES, fh_contacts: [job], fh_invoices: [bill], fh_payments: [] } })
  await page.clock.setFixedTime(FORMATS_NOW)
  await page.goto('/clients/cl-h', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.getByRole('tab', { name: /^Projects/ }).or(page.getByRole('button', { name: /^Projects/ })).filter({ visible: true }).first().click({ timeout: 30_000 })
  await expect(page.getByText('PCC-2D3E-01', { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/^Invoice 1$/)).toHaveCount(0)
})

// Finding lost-work-5: Edit invoice keeps what was typed through a reload
// and Back, and restores it over the saved invoice.
test('Edit invoice keeps a typed description through a reload and notes through Back', async ({ page }) => {
  const words = 'Saw cut joints at 10 ft, broom finish, no curing compound'
  await page.goto('/invoices/inv1/edit', { waitUntil: 'domcontentloaded', timeout: 20_000 })
  await page.getByLabel('Description, shows on the invoice').fill(words)
  await page.reload()
  await expect(page.getByLabel('Description, shows on the invoice')).toHaveValue(words)
  await expect(page.getByText('Unsaved changes restored')).toBeVisible()

  await openInvoice(page)
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Notes').fill('Net 15, thank you')
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(page.getByLabel('Notes')).toHaveValue('Net 15, thank you')
  await expect(page.getByLabel('Description, shows on the invoice')).toHaveValue(words)
})
