// The quick tools lane of the 2026-12 UI and UX audit: Capture, Notes,
// Tasks, Log miles and the Inbox. Each block names the finding it pins.
// Every test runs against the mock (scripts/qa-mock.mjs), so nothing is
// ever really sent or saved.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { USER } from '../../scripts/qa-mock.mjs'

const PHONE = { width: 390, height: 844 }
const HOUR = 3_600_000
const iso = (ms: number) => new Date(ms).toISOString()

// A real 2 by 2 PNG, so the photo can be decoded and compressed.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==',
  'base64'
)

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

function startRows(page: Page) {
  return page.getByRole('list', { name: 'Or start with' })
}

// flows-ops-17: logging a drive took the avatar, Reports, about 1,750 px of
// scrolling and a button at the foot of the page. Capture lists it now,
// beside Expense, and carries the job Capture was opened on.
test.describe('Log miles from Capture (flows-ops-17)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone capture screen')
    await page.setViewportSize(PHONE)
  })

  test('Capture has a Miles row that opens Log miles', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/capture')
    const miles = startRows(page).getByRole('link', { name: /^Miles/ })
    await expect(miles).toHaveAttribute('href', '/miles/new')
    // It sits right after Expense, where a contractor looks for costs.
    const titles = await startRows(page).locator('.fh-capture__start-label').allInnerTexts()
    expect(titles.indexOf('Miles')).toBe(titles.indexOf('Expense') + 1)
    await miles.click()
    await expect(page).toHaveURL(/\/miles\/new$/)
    await expect(page.getByRole('heading', { name: 'Log miles' })).toBeVisible()
  })

  test('opened on a job, the Miles row fills the job in', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/capture?job=c-job1')
    const miles = startRows(page).getByRole('link', { name: /^Miles/ })
    await expect(miles).toHaveAttribute('href', '/miles/new?job=c-job1')
    await miles.click()
    await expect(page).toHaveURL(/\/miles\/new\?job=c-job1$/)
    await expect(page.getByRole('combobox', { name: 'Job' })).toHaveValue('c-job1')
  })

  // Review of flows-ops-17: Log miles listed only the jobs the signed in
  // person created, so a manager opening Miles from the owner's job saw
  // No job while the drive was saved on that job.
  test('a manager opening Miles from a job someone else created sees that job', async ({ context, page }) => {
    const now = iso(Date.now())
    const job = (id: string, userId: string, name: string, title: string) => ({ id, user_id: userId, org_id: 'org-1', stage: 'job', name, job_title: title, client_id: 'cl-1', amount: 9000, created_at: now, updated_at: now })
    await signIn(context, { role: 'manager', tables: { fh_contacts: [job('c-other', 'u-owner', 'Marisol Avery', 'Driveway tear out'), job('c-mine', USER.id, 'Jeff Roy', 'Patio')] } })
    await open(page, '/capture?job=c-other')
    await startRows(page).getByRole('link', { name: /^Miles/ }).click()
    await expect(page).toHaveURL(/\/miles\/new\?job=c-other$/)
    const select = page.getByRole('combobox', { name: 'Job' })
    await expect(select).toHaveValue('c-other')
    await expect(select.locator('option:checked')).toHaveText('Marisol Avery, Driveway tear out')
    await expect(select.locator('option')).toHaveText(['No job', 'Jeff Roy, Patio', 'Marisol Avery, Driveway tear out'])
  })
})

// The capture model's reply, as the /api/claude proxy returns it.
async function mockModel(page: Page, reply: object) {
  await page.route('**/api/claude', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }] })
  }))
}

// The mock has no storage: an upload to job-photos lands, and each photo
// row posted to fh_job_files is kept here.
async function keepPhotos(page: Page) {
  const rows: Record<string, unknown>[] = []
  const uploads: string[] = []
  await page.route('**/storage/v1/object/job-photos/**', (route) => {
    uploads.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: 'job-photos/x' }) })
  })
  await page.route((url) => url.pathname.endsWith('/rest/v1/fh_job_files'), (route) => {
    const req = route.request()
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      rows.push(...(Array.isArray(body) ? body : [body]))
      return route.fulfill({ status: 201, contentType: 'application/json', body: '' })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  return { rows, uploads }
}

async function takePhoto(page: Page) {
  const row = startRows(page).getByRole('button', { name: /^Photo/ })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), row.click()])
  // The camera, not the photo library: capture is set on the input.
  expect(await chooser.element().getAttribute('capture')).toBe('environment')
  await chooser.setFiles({ name: 'slab.png', mimeType: 'image/png', buffer: PNG })
}

function visitNow(contactId = 'c-job1') {
  const now = Date.now()
  return { id: 's-now', user_id: USER.id, contact_id: contactId, title: 'Pour slab', start_at: iso(now - HOUR), end_at: iso(now + HOUR), created_at: iso(now - 24 * HOUR) }
}

// flows-ops-18: the dock button promises a photo, but Capture with no job
// had no Photo row, with a job the row was a link to the Files tab, the
// Note row dropped the job, the saved toast read "Save a note" and Change
// was 18 px tall.
test.describe('Capture keeps its promises (flows-ops-18)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone capture screen')
    await page.setViewportSize(PHONE)
  })

  test('with no job, Photo opens the camera and files the photo on the visit under way', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: [visitNow()] } })
    const kept = await keepPhotos(page)
    await open(page, '/capture')
    await takePhoto(page)
    await expect(page.getByText('Photo taken', { exact: true })).toBeVisible()
    await expect(page.getByText('Files on Slab + trench, from today’s schedule.')).toBeVisible()
    // Nothing is written until Save: the filing was a guess.
    expect(kept.rows).toHaveLength(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => kept.rows.length).toBe(1)
    expect(kept.rows[0]).toMatchObject({ job_id: 'c-job1', kind: 'photo' })
    expect(kept.uploads).toHaveLength(1)
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Photo saved' })
    await expect(toast).toContainText('On Slab + trench')
    await expect(page).not.toHaveURL(/\/capture/)
  })

  // Review of flows-ops-18: a visit with a start and no end time was never
  // the guess, so the photo asked for a job. One left open since yesterday
  // is not today's.
  test('a visit today with no end time is still the guess', async ({ context, page }) => {
    const now = Date.now()
    const openEnded = (id: string, contactId: string, start: number) => ({ id, user_id: USER.id, contact_id: contactId, title: 'Visit', start_at: iso(start), end_at: null, created_at: iso(now - 48 * HOUR) })
    await signIn(context, { tables: { fh_schedule: [openEnded('s-old', 'c-job2', now - 30 * HOUR), openEnded('s-today', 'c-job1', now - 60_000)] } })
    await keepPhotos(page)
    const asked: string[] = []
    page.on('request', (request) => { if (request.url().includes('/rest/v1/fh_schedule')) asked.push(new URL(request.url()).searchParams.get('or') ?? '') })
    await open(page, '/capture')
    await takePhoto(page)
    await expect(page.getByText('Files on Slab + trench, from today’s schedule.')).toBeVisible()
    // The mock skips or= filters, so pin the one the database is sent.
    expect(asked).toContainEqual(expect.stringMatching(/^\(end_at\.gte\."[^"]+",and\(end_at\.is\.null,start_at\.gte\."[^"]+"\)\)$/))
  })

  test('with no job and no visit, the photo is kept until a job is chosen', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: [] } })
    const kept = await keepPhotos(page)
    await open(page, '/capture')
    await takePhoto(page)
    await expect(page.getByText('Choose the job this photo is for.')).toBeVisible()
    const save = page.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeDisabled()
    // Back asks first, and says what would be lost.
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByText('The photo is not saved yet.')).toBeVisible()
    await page.getByRole('combobox', { name: 'Job' }).selectOption('c-job1')
    await expect(page.getByText('Files on Slab + trench.')).toBeVisible()
    await save.click()
    await expect.poll(() => kept.rows.length).toBe(1)
    expect(kept.rows[0]).toMatchObject({ job_id: 'c-job1', kind: 'photo' })
  })

  // Review of flows-ops-18: with a photo waiting, the Or start with rows
  // stayed live. Expense parsed a receipt whose card never showed, and the
  // next Save filed only the photo; a link row left and dropped the photo.
  test('while a photo waits, the Or start with rows step aside', async ({ context, page }) => {
    await signIn(context, { tables: { fh_schedule: [visitNow()] } })
    const kept = await keepPhotos(page)
    await open(page, '/capture')
    await expect(startRows(page).getByRole('button', { name: /^Expense/ })).toBeVisible()
    await takePhoto(page)
    await expect(page.getByText('Photo taken', { exact: true })).toBeVisible()
    await expect(startRows(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Expense/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /^Note/ })).toHaveCount(0)
    // Start over lets the photo go and brings the rows back.
    await page.getByRole('button', { name: 'Start over' }).click()
    await expect(startRows(page).getByRole('button', { name: /^Expense/ })).toBeVisible()
    await takePhoto(page)
    await expect(startRows(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => kept.rows.length).toBe(1)
    expect(kept.rows[0]).toMatchObject({ job_id: 'c-job1', kind: 'photo' })
  })

  // Review of flows-ops-18: at 320 px "Expense" broke mid word, right above
  // the new Miles row. Each title stays whole and its hint stays beside it.
  test('at 320 px every Or start with title stays one whole word', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 844 })
    await signIn(context)
    await open(page, '/capture?job=c-job1')
    await expect(startRows(page).getByRole('link', { name: /^Miles/ })).toBeVisible()
    const rows = await startRows(page).locator('.fh-capture__start-label').evaluateAll((labels) => labels.map((label) => {
      const title = label.lastElementChild as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(title)
      const hint = label.closest('.fhc-row__main')!.querySelector('.fh-capture__hint')!.getBoundingClientRect()
      return { title: title.textContent, lines: range.getClientRects().length, beside: hint.left >= title.getBoundingClientRect().right }
    }))
    expect(rows.map((r) => r.title)).toContain('Expense')
    for (const row of rows) expect(row, row.title ?? '').toMatchObject({ lines: 1, beside: true })
  })

  test('opened on a job, Photo opens the camera and files there at once', async ({ context, page }) => {
    await signIn(context)
    const kept = await keepPhotos(page)
    await open(page, '/capture?job=c-job1')
    await expect(page.getByText('Attached to Slab + trench.')).toBeVisible()
    await expect(startRows(page).getByRole('link', { name: /^Photo/ })).toHaveCount(0)
    await takePhoto(page)
    await expect.poll(() => kept.rows.length).toBe(1)
    expect(kept.rows[0]).toMatchObject({ job_id: 'c-job1', kind: 'photo' })
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Photo saved' })).toContainText('On Slab + trench')
    await expect(page).not.toHaveURL(/\/capture/)
  })

  test('words typed before a photo stay after it is saved', async ({ context, page }) => {
    await signIn(context)
    const kept = await keepPhotos(page)
    await open(page, '/capture?job=c-job1')
    await page.getByRole('textbox', { name: 'Or type it' }).fill('Forms are set on the east side')
    await takePhoto(page)
    await expect.poll(() => kept.rows.length).toBe(1)
    await expect(page).toHaveURL(/\/capture\?job=c-job1$/)
    await expect(page.getByRole('textbox', { name: 'Or type it' })).toHaveValue('Forms are set on the east side')
  })

  test('the Note row keeps the job Capture was opened on', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/capture?job=c-job1')
    const note = startRows(page).getByRole('link', { name: /^Note/ })
    await expect(note).toHaveAttribute('href', '/notes?link=c-job1')
    await note.click()
    await expect(page).toHaveURL(/\/notes/)
    const link = page.getByRole('combobox', { name: 'Link this note to a job' })
    await expect(link).toHaveValue(/Slab \+ trench/)
  })

  test('a saved note says where it went, and Change is a 44 px control', async ({ context, page }) => {
    await signIn(context)
    await mockModel(page, { kind: 'note', summary: 'Save a note', job_id: null, confidence: 0.8, text: 'Laser level is in the truck' })
    await open(page, '/capture?job=c-job1')
    await expect(page.getByText('Attached to Slab + trench.')).toBeVisible()
    await page.getByRole('textbox', { name: 'Or type it' }).fill('Laser level is in the truck')
    await page.getByRole('button', { name: 'File it' }).click()
    const change = page.getByRole('button', { name: 'Change job' })
    await expect(change).toBeVisible()
    const box = await change.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Note saved' })
    await expect(toast).toContainText('On Slab + trench')
    await expect(toast).not.toContainText('Save a note')
  })
})

// craft-phone-19: before anything is typed, File it had the tray's own
// fill and no edge, so it read as a caption, and nothing said why it
// could not be tapped.
test.describe('File it while it waits (craft-phone-19)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone capture screen')
    await page.setViewportSize(PHONE)
  })

  for (const mode of ['day', 'night'] as const) {
    test(`keeps the shape of a button and says what it waits for, in ${mode}`, async ({ context, page }) => {
      await signIn(context, { mode })
      await open(page, '/capture')
      const fileIt = page.getByRole('button', { name: 'File it', exact: true })
      await expect(fileIt).toBeDisabled()
      const look = await fileIt.evaluate((el) => {
        const b = getComputedStyle(el)
        const panel = getComputedStyle(el.closest('.fh-capture__panel') as Element)
        // The 1 px inset edge, from "rgb(…) 0px 0px 0px 1px inset".
        const edge = /^(rgba?\([^)]*\)) 0px 0px 0px 1px inset$/.exec(b.boxShadow.trim())?.[1] ?? null
        return { fill: b.backgroundColor, panel: panel.backgroundColor, edge }
      })
      expect(look.fill).not.toBe(look.panel)
      expect(look.edge).not.toBeNull()
      expect(look.edge).not.toBe(look.panel)
      // What it is waiting for, tied to the button.
      await expect(fileIt).toHaveAccessibleDescription('Say or type something to file it.')
      await expect(page.getByText('Say or type something to file it.')).toBeVisible()

      await page.getByRole('textbox', { name: 'Or type it' }).fill('Pour moved to Friday')
      await expect(fileIt).toBeEnabled()
      await expect(page.getByText('Say or type something to file it.')).toHaveCount(0)
    })
  }
})

// A web view with no speech recognition, as Android's WebView is.
async function noSpeech(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true })
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true })
  })
}

const ONE_CONVERSATION = {
  fh_org_settings: [{ engine_enabled: true }],
  fh_v_inbox: [{
    org_id: 'org-1', conversation_id: 'conv-ana', client_id: 'cl-ana', client_name: 'Ana Whitlock', company_name: null,
    last_preview: 'Can the crew start at 8?', last_message_at: iso(Date.now() - HOUR), last_channel: 'sms',
    unread_count: 1, pending_drafts: 0, held_messages: 0, latest_stage: 'job', starred: false, status: 'open',
    snoozed_until: null, email: null, phone: '555-0142'
  }]
}

// native-feel-m3: Capture led with a 56 px Tap to talk that, where the web
// view has no speech recognition, only answered "Voice not supported
// here". The choice is made when the screen draws, not at the tap.
test.describe('No speech recognition (native-feel-m3)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone web view')
    await page.setViewportSize({ width: 412, height: 915 })
  })

  test('Capture leads with typing, focused, and points to the keyboard microphone', async ({ context, page }) => {
    await noSpeech(page)
    await signIn(context)
    await open(page, '/capture')
    const field = page.getByRole('textbox', { name: 'Type a payment, task, lead or note' })
    await expect(field).toBeFocused()
    await expect(page.getByRole('button', { name: 'Start talking' })).toHaveCount(0)
    await expect(page.getByText('Tap to talk')).toHaveCount(0)
    await expect(page.getByText('To talk, tap the microphone on your keyboard.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'File it' })).toHaveAccessibleDescription('Type something to file it.')
  })

  // Review of native-feel-m3: the job's action bar still offered a
  // microphone named for a voice note the device cannot take.
  test('the job page offers typing, not a microphone, and opens Capture ready to type', async ({ context, page }) => {
    await noSpeech(page)
    await signIn(context)
    await open(page, '/jobs/c-job1')
    const bar = page.getByRole('group', { name: 'Job actions' })
    await expect(bar.getByRole('button', { name: 'Type a note for this job' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Capture a voice note for this job' })).toHaveCount(0)
    await expect(bar.locator('svg.lucide-mic')).toHaveCount(0)
    await bar.getByRole('button', { name: 'Type a note for this job' }).click()
    await expect(page).toHaveURL(/\/capture\?job=c-job1$/)
    await expect(page.getByRole('textbox', { name: 'Type a payment, task, lead or note' })).toBeFocused()
    await expect(page.getByText('To talk, tap the microphone on your keyboard.')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Voice not supported' })).toHaveCount(0)
  })

  test('Notes and an Inbox reply offer no microphone that cannot work', async ({ context, page }) => {
    await noSpeech(page)
    await signIn(context, { tables: ONE_CONVERSATION })
    await open(page, '/notes')
    await expect(page.getByRole('textbox', { name: 'Note' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start voice capture' })).toHaveCount(0)
    await open(page, '/inbox/conv-ana')
    await expect(page.getByRole('textbox', { name: 'Write a reply' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Dictate a reply' })).toHaveCount(0)
  })

  test('where speech recognition exists, the microphones stay', async ({ context, page }) => {
    await signIn(context, { tables: ONE_CONVERSATION })
    await open(page, '/capture')
    await expect(page.getByRole('button', { name: 'Start talking' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Or type it' })).toBeVisible()
    await open(page, '/notes')
    await expect(page.getByRole('button', { name: 'Start voice capture' })).toBeVisible()
    await open(page, '/inbox/conv-ana')
    await expect(page.getByRole('button', { name: 'Dictate a reply' })).toBeVisible()
    await open(page, '/jobs/c-job1')
    await expect(page.getByRole('group', { name: 'Job actions' }).getByRole('button', { name: 'Capture a voice note for this job' })).toBeVisible()
  })
})

// Invented long lists: n jobs each with one linked note, and open tasks.
function longLists(n: number, tasks = 0) {
  const now = Date.now()
  const fh_contacts = Array.from({ length: n }, (_, i) => ({ id: `c-n${i}`, org_id: 'org-1', user_id: USER.id, stage: 'job', name: `Customer ${i + 1}`, job_title: `Driveway pour ${i + 1}`, address: `${100 + i} Main St`, amount: 1000 + i, updated_at: iso(now - i * HOUR), created_at: iso(now - (i + 1) * 24 * HOUR) }))
  const fh_notes = Array.from({ length: n }, (_, i) => ({ id: `n-${i}`, org_id: 'org-1', user_id: USER.id, contact_id: `c-n${i}`, text: `Site note ${i + 1}: base compacted and checked.`, category: 'note', done: false, created_at: iso(now - i * HOUR) }))
  const fh_job_todos = Array.from({ length: tasks }, (_, i) => ({ id: `t-${i}`, org_id: 'org-1', user_id: USER.id, job_id: `c-n${i % Math.max(n, 1)}`, text: `Task ${i + 1}: call the inspector`, done: false, completed_at: null, assigned_to: null, due_at: i % 3 ? iso(now + (i % 20 - 5) * 24 * HOUR) : null, created_at: iso(now - i * HOUR) }))
  return { fh_contacts, fh_notes, fh_job_todos }
}

// One more key in the report box, to the second paint after it, in ms.
function keyToPaint(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve) => {
    const field = document.querySelector('main textarea') as HTMLTextAreaElement
    const start = performance.now()
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(field, `${field.value}x`)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)))
  }))
}

const mainNodes = (page: Page) => page.evaluate(() => document.querySelector('main')!.querySelectorAll('*').length)

// states-5: with 300 notes Notes drew every one of them (15,607 nodes, a
// page 89,761 px tall) and redrew them on every key typed in the report.
test.describe('Long lists stay quick (states-5)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone lists')
    await page.setViewportSize(PHONE)
  })

  test('Notes draws 40 jobs at a time and typing does not redraw them', async ({ context, page }) => {
    await signIn(context, { tables: longLists(300) })
    await open(page, '/notes')
    await expect(page.getByText('Showing 40 of 300 jobs.')).toBeVisible({ timeout: 20_000 })
    expect(await mainNodes(page)).toBeLessThan(3_000)
    await page.getByRole('textbox', { name: 'Note' }).click()
    await page.getByRole('textbox', { name: 'Note' }).pressSequentially('Poured the east pad')
    const lags: number[] = []
    for (let i = 0; i < 5; i++) lags.push(await keyToPaint(page))
    lags.sort((a, b) => a - b)
    expect(lags[2]).toBeLessThan(150)
    await page.getByRole('button', { name: 'Load more jobs' }).click()
    await expect(page.getByText('Showing 80 of 300 jobs.')).toBeVisible()
    // With all 300 drawn, a key still redraws only the report box: the
    // lists are memoized with steady handlers (review of states-5). Paging
    // alone would leave this near 290 ms.
    for (let shown = 120; shown <= 320; shown += 40) {
      await page.getByRole('button', { name: 'Load more jobs' }).click()
      await expect(page.getByText(`Showing ${Math.min(shown, 300)} of 300 jobs.`)).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'Load more jobs' })).toHaveCount(0)
    const allDrawn: number[] = []
    for (let i = 0; i < 5; i++) allDrawn.push(await keyToPaint(page))
    allDrawn.sort((a, b) => a - b)
    expect(allDrawn[2]).toBeLessThan(150)
  })

  // Each urgency group draws 40 rows at a time with its own Load more, so a
  // backlog in one group never hides another (review of states-5: with 50
  // overdue, Due today vanished behind Load more).
  test('Tasks draws 40 tasks a group at a time', async ({ context, page }) => {
    await signIn(context, { tables: longLists(240, 240) })
    await open(page, '/tasks')
    const none = page.getByRole('region', { name: /^No due date/ })
    await expect(none.getByText('Showing 40 of 80 tasks with no due date.')).toBeVisible({ timeout: 20_000 })
    const drawn = await page.locator('.fh-tasks-group').evaluateAll((groups) => groups.map((g) => g.querySelectorAll('.fh-task-row').length))
    expect(drawn).toHaveLength(4)
    for (const n of drawn) expect(n).toBeLessThanOrEqual(40)
    expect(await mainNodes(page)).toBeLessThan(2_000)
    await none.getByRole('button', { name: 'Load more tasks with no due date' }).click()
    await expect(none.locator('.fh-task-row')).toHaveCount(80)
    await expect(none.getByText('Showing 80 of 80 tasks with no due date.')).toBeVisible()
  })

  test('with 50 overdue, the tasks due today still show on the first draw', async ({ context, page }) => {
    const now = Date.now()
    // 11 pm today in the browser's zone (Central, playwright.config.ts), not
    // the runner's: in UTC from midnight to 6 am, today here is tomorrow there.
    const endToday = new Date(await page.evaluate(() => new Date().setHours(23, 0, 0, 0)))
    const task = (id: string, text: string, due: string) => ({ id, org_id: 'org-1', user_id: USER.id, job_id: 'c-job1', text, done: false, completed_at: null, assigned_to: null, due_at: due, created_at: iso(now) })
    await signIn(context, { tables: { fh_job_todos: [
      ...Array.from({ length: 50 }, (_, i) => task(`t-o${i}`, `Old task ${i + 1}`, iso(now - (i + 2) * 24 * HOUR))),
      ...Array.from({ length: 3 }, (_, i) => task(`t-d${i}`, `Due today ${i + 1}`, endToday.toISOString()))
    ] } })
    await open(page, '/tasks')
    await expect(page.locator('.fh-tasks-group h2')).toHaveText(['Overdue 50', 'Due today 3'], { timeout: 20_000 })
    await expect(page.getByText('Due today 1', { exact: true })).toBeVisible()
    const overdue = page.getByRole('region', { name: /^Overdue/ })
    await expect(overdue.locator('.fh-task-row')).toHaveCount(40)
    await expect(overdue.getByText('Showing 40 of 50 overdue tasks.')).toBeVisible()
  })
})

// states-9: when the messaging setting could not be read, the Inbox told
// a company that has messaging that it was off, with no error and no
// retry, and the off state sent people to an email address that does not
// exist, under the brand spelled "FieldHorse".
test.describe('Inbox when the messaging setting cannot be read (states-9)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone inbox')
    await page.setViewportSize(PHONE)
  })

  test('a failed read says the inbox could not load, with Try again, never that messaging is off', async ({ context, page }) => {
    await signIn(context, { tables: ONE_CONVERSATION })
    let fail = true
    await page.route((url) => url.pathname.endsWith('/rest/v1/fh_org_settings'), (route) => fail
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream timeout' }) })
      : route.fallback())
    await open(page, '/inbox')
    await expect(page.getByText("Couldn't load the inbox")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Inbox turns on with messaging')).toHaveCount(0)
    fail = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Ana Whitlock')).toBeVisible()
    await expect(page.getByText("Couldn't load the inbox")).toHaveCount(0)
  })

  // Review of states-9: in a fresh session where the membership read fails
  // there is no company to read the setting for, and that too was taken
  // as messaging off.
  test('a failed membership read says the inbox could not load, never that messaging is off', async ({ context, page }) => {
    await signIn(context, { tables: ONE_CONVERSATION })
    let fail = true
    await page.route((url) => url.pathname.endsWith('/rest/v1/org_members'), (route) => fail && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream timeout' }) })
      : route.fallback())
    await open(page, '/inbox')
    await expect(page.getByText("Couldn't load the inbox")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.getByText('Inbox turns on with messaging')).toHaveCount(0)
    // Try again reads the membership again too, not only the setting.
    fail = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Ana Whitlock')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText("Couldn't load the inbox")).toHaveCount(0)
  })

  test('the off state points to the Support page, with the brand spelled Fieldhorse', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/inbox')
    await expect(page.getByText('Inbox turns on with messaging', { exact: true })).toBeVisible()
    await expect(page.getByText('The Fieldhorse team turns messaging on for your company.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Support page' })).toHaveAttribute('href', '/support')
    await expect(page.locator('#fh-main a[href^="mailto:"]')).toHaveCount(0)
    await expect(page.locator('#fh-main')).not.toContainText('FieldHorse')
  })
})

// Three open tasks across the urgency groups, two jobs and two people.
const TASK_TEXT = ['Saw cut joints within 12 hours', 'Photos of the finished drive for the customer', 'Apply cure and seal, then barricade the drive']
function threeTasks(endOfToday: string) {
  const now = Date.now()
  const row = (id: string, text: string, job: string, who: string | null, due: string | null, hoursAgo: number) => ({
    id, org_id: 'org-1', user_id: USER.id, job_id: job, text, assigned_to: who, due_at: due,
    done: false, completed_at: null, created_at: iso(now - hoursAgo * HOUR)
  })
  return [
    row('t-saw', TASK_TEXT[0], 'c-job1', USER.id, iso(now - 30 * HOUR), 1),
    row('t-photos', TASK_TEXT[1], 'c-job2', null, endOfToday, 2),
    row('t-cure', TASK_TEXT[2], 'c-job1', 'u-marco', iso(now + 3 * 24 * HOUR), 3)
  ]
}

const TEAM = [
  { user_id: USER.id, is_self: true, name: 'Dana Pruitt', email: 'dana@example.com', role: 'owner' },
  { user_id: 'u-marco', is_self: false, name: 'Marco Ruiz', email: 'marco@example.com', role: 'crew' }
]

type Write = { method: string; url: string; body: Record<string, unknown> | null }
async function tasksScreen(context: BrowserContext, page: Page, viewport: { width: number; height: number }, team = TEAM) {
  // 11 pm today in the browser's zone (Central, playwright.config.ts), not
  // the runner's: in UTC from midnight to 6 am, today here is tomorrow there.
  const endOfToday = await page.evaluate(() => new Date(new Date().setHours(23, 0, 0, 0)).toISOString())
  await signIn(context, { tables: { fh_job_todos: threeTasks(endOfToday) } })
  // After signIn: the mock's own /api route answers {} unless a later one wins.
  await context.route('**/api/org-members-list', (route) => route.fulfill({ json: { ok: true, org_id: 'org-1', members: team, invites: [] } }))
  const writes: Write[] = []
  page.on('request', (request) => {
    if (!request.url().includes('/rest/v1/fh_job_todos') || request.method() === 'GET') return
    writes.push({ method: request.method(), url: request.url(), body: request.postDataJSON() })
  })
  await page.setViewportSize(viewport)
  await open(page, '/tasks')
  await expect(page.locator('.fh-task-row')).toHaveCount(3, { timeout: 20_000 })
  return writes
}

/** Where the rows sit against the app header and the dock. */
function rowsOnScreen(page: Page) {
  return page.evaluate(() => {
    const headerBottom = document.querySelector('.fhs-header')?.getBoundingClientRect().bottom ?? 0
    const dockTop = document.querySelector('.fhs-dock')?.getBoundingClientRect().top ?? window.innerHeight
    const rows = [...document.querySelectorAll('.fh-task-row')].map((row) => row.getBoundingClientRect())
    return {
      headerBottom, dockTop,
      tops: rows.map((r) => Math.round(r.top)), heights: rows.map((r) => Math.round(r.height)),
      above: rows.filter((r) => r.bottom <= dockTop).length
    }
  })
}

// craft-phone-11: on Tasks each task was a form 266 to 335 px tall, with an
// open assignee picker, a Complete button and a red bin, while the same
// task on its job is a checkbox row.
test.describe('A task is a checkbox row (craft-phone-11)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone list')

  test('each task is a checkbox row with who and when on one quiet line, as on a job', async ({ context, page }) => {
    await tasksScreen(context, page, PHONE)
    const rows = page.locator('.fh-task-row')
    for (const [i, text] of TASK_TEXT.entries()) {
      const row = rows.nth(i)
      await expect(row).toHaveClass(/fh-work-task/)
      await expect(row.getByRole('checkbox', { name: `Complete ${text}`, exact: true })).toHaveClass(/fh-work-check/)
      await expect(row.getByRole('combobox')).toHaveCount(0)
      await expect(row.getByRole('button', { name: /delete/i })).toHaveCount(0)
    }
    await expect(rows.nth(0)).toContainText('You')
    await expect(rows.nth(0)).toContainText('overdue')
    await expect(rows.nth(1)).toContainText('Unassigned')
    await expect(rows.nth(1)).toContainText('Due today')
    await expect(rows.nth(2)).toContainText('Marco Ruiz')
    const place = await rowsOnScreen(page)
    for (const h of place.heights) expect(h).toBeLessThanOrEqual(110)
    // The job page draws the same task with the same row and box.
    await open(page, '/jobs/c-job1')
    await expect(page.locator('li.fh-work-task').filter({ hasText: TASK_TEXT[0] }).locator('button.fh-work-check')).toBeVisible({ timeout: 20_000 })
  })

  test('a tap opens the task in the page: assign, due date, open job, and delete on a second tap', async ({ context, page }) => {
    const writes = await tasksScreen(context, page, PHONE)
    const open = page.getByRole('button', { name: new RegExp(`^${TASK_TEXT[0]}`) })
    await expect(open).toHaveAttribute('aria-expanded', 'false')
    await open.click()
    await expect(open).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const editor = page.locator('.fh-task-row').nth(0)
    const assignee = editor.getByRole('combobox', { name: 'Assigned to' })
    await expect(assignee).toHaveValue(USER.id)
    await expect(editor.getByLabel('Due date')).toBeVisible()
    await expect(editor.getByRole('link', { name: 'Open job' })).toHaveAttribute('href', '/jobs/c-job1')
    await assignee.selectOption('u-marco')
    await expect.poll(() => writes.find((w) => w.method === 'PATCH')?.body).toEqual({ assigned_to: 'u-marco' })
    await expect(editor).toContainText('Marco Ruiz')

    const remove = editor.getByRole('button', { name: 'Delete task' })
    await remove.click()
    await expect(editor.getByRole('button', { name: 'Tap again to delete' })).toBeVisible()
    expect(writes.filter((w) => w.method === 'DELETE')).toHaveLength(0)
    await page.waitForTimeout(600)
    await editor.getByRole('button', { name: 'Tap again to delete' }).click()
    await expect.poll(() => writes.filter((w) => w.method === 'DELETE').length).toBe(1)
    await expect(page.getByText('Task deleted', { exact: true })).toBeVisible()
    await expect(page.locator('.fh-task-row')).toHaveCount(2)
  })

  // Review of craft-phone-11: the one quiet line cut from its end, so a
  // long name hid when the task is due. The job's name gives way first.
  test('at 320 px a long name never hides when the task is due', async ({ context, page }) => {
    await tasksScreen(context, page, { width: 320, height: 700 }, [TEAM[0], { ...TEAM[1], name: 'Alexandra Montgomery-Vasquez' }])
    const lines = await page.locator('.fh-task-row__meta').evaluateAll((metas) => metas.map((meta) => {
      const box = meta.getBoundingClientRect()
      // Where some words of the line are drawn, from its text.
      const drawn = (pattern: RegExp) => {
        const walk = document.createTreeWalker(meta, NodeFilter.SHOW_TEXT)
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          const hit = pattern.exec(node.textContent || '')
          if (!hit) continue
          const range = document.createRange()
          range.setStart(node, hit.index)
          range.setEnd(node, hit.index + hit[0].length)
          return range.getBoundingClientRect()
        }
        return null
      }
      const due = drawn(/\d+ days? overdue|Due [A-Za-z0-9 ]+|No due date/)
      const who = drawn(/^(You|Unassigned|Ale)/)
      return {
        text: meta.textContent,
        dueWhole: !!due && due.left >= box.left - 0.5 && due.right <= box.right + 0.5,
        whoShown: !!who && who.right <= box.right + 0.5
      }
    }))
    expect(lines.some((l) => l.text?.startsWith('Alexandra Montgomery-Vasquez'))).toBe(true)
    for (const line of lines) expect(line, line.text ?? '').toMatchObject({ dueWhole: true, whoShown: true })
  })

  test('a date picked on a phone saves when the task closes', async ({ context, page }) => {
    const writes = await tasksScreen(context, page, PHONE)
    const toggle = page.getByRole('button', { name: new RegExp(`^${TASK_TEXT[1]}`) })
    await toggle.click()
    // The phone's picker hands over a whole date at once.
    await page.locator('.fh-task-row__editor').getByLabel('Due date').fill('2026-12-24')
    await toggle.click()
    const endOfDay = await page.evaluate(() => new Date(2026, 11, 24, 23, 59, 59, 999).toISOString())
    await expect.poll(() => writes.filter((w) => w.method === 'PATCH').map((w) => w.body)).toEqual([{ due_at: endOfDay }])
  })

  test('ticking the box completes the task', async ({ context, page }) => {
    const writes = await tasksScreen(context, page, PHONE)
    await page.getByRole('checkbox', { name: `Complete ${TASK_TEXT[1]}`, exact: true }).click()
    await expect.poll(() => writes.find((w) => w.method === 'PATCH')?.body).toMatchObject({ done: true })
    await expect(page.getByText('Task completed', { exact: true })).toBeVisible()
    await expect(page.locator('.fh-task-row')).toHaveCount(2)
  })
})

// Review of craft-phone-11: the open task's Due date saved on every input
// event, so the first key typed saved no date, the row jumped to No due
// date, the field lost focus and the rest of the date went nowhere.
test.describe('Typing a due date on an open task (craft-phone-11)', () => {
  test.skip(({ isMobile }) => isMobile, 'A keyboard on a desktop or an iPad')

  test('the date saves once, when it is done, and the row stays put until it closes', async ({ context, page }) => {
    const writes = await tasksScreen(context, page, { width: 1440, height: 900 })
    const upcoming = page.getByRole('region', { name: /^Upcoming/ })
    const row = upcoming.locator('.fh-task-row').filter({ hasText: TASK_TEXT[2] })
    await row.getByRole('button', { name: new RegExp(`^${TASK_TEXT[2]}`) }).click()
    const due = row.getByLabel('Due date')
    await due.click({ position: { x: 22, y: 24 } })
    await page.keyboard.type('01', { delay: 60 })
    await expect(due).toBeFocused()
    await page.keyboard.type('15', { delay: 60 })
    await page.keyboard.type('2026', { delay: 60 })
    await expect(due).toBeFocused()
    await expect(due).toHaveValue('2026-01-15')
    expect(writes.filter((w) => w.method === 'PATCH')).toHaveLength(0)
    await page.keyboard.press('Enter')
    const endOfDay = await page.evaluate(() => new Date(2026, 0, 15, 23, 59, 59, 999).toISOString())
    await expect.poll(() => writes.filter((w) => w.method === 'PATCH').map((w) => w.body)).toEqual([{ due_at: endOfDay }])
    // Now overdue, but it stays where the person is working until it closes.
    await expect(row).toContainText('overdue')
    await expect(upcoming.locator('.fh-task-row').filter({ hasText: TASK_TEXT[2] })).toHaveCount(1)
    await due.press('Tab')
    await page.waitForTimeout(300)
    expect(writes.filter((w) => w.method === 'PATCH')).toHaveLength(1)
    await row.getByRole('button', { name: new RegExp(`^${TASK_TEXT[2]}`) }).click()
    await expect(page.getByRole('region', { name: /^Overdue/ }).locator('.fh-task-row').filter({ hasText: TASK_TEXT[2] })).toHaveCount(1)
    expect(writes.some((w) => w.body && 'due_at' in w.body && w.body.due_at === null)).toBe(false)
  })
})

// Review of craft-phone-11: on an iPad in portrait the open task's two
// fields ran the full 600 to 765 px, from the phone's one column rule.
test.describe('The open task on an iPad (craft-phone-11)', () => {
  test.skip(({ isMobile }) => isMobile, 'iPad sizes, set here')

  test('in portrait the fields sit side by side at the desktop width', async ({ context, page }) => {
    await tasksScreen(context, page, { width: 820, height: 1180 })
    await page.getByRole('button', { name: new RegExp(`^${TASK_TEXT[2]}`) }).click()
    const editor = page.locator('.fh-task-row__editor')
    const who = await editor.getByRole('combobox', { name: 'Assigned to' }).boundingBox()
    const due = await editor.getByLabel('Due date').boundingBox()
    expect(who!.width).toBeLessThanOrEqual(240)
    expect(due!.width).toBeLessThanOrEqual(240)
    expect(Math.abs(who!.y - due!.y)).toBeLessThanOrEqual(1)
    expect(due!.x).toBeGreaterThan(who!.x + who!.width)
  })
})

// craft-phone-3 (Tasks): the four counters, the filter and a 266 to 335 px
// row left one task on the first screen at 390 by 844.
test.describe('Tasks start near the top (craft-phone-3)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone list')

  test('at 390 by 844 and 375 by 667 the first screen shows three tasks', async ({ context, page }) => {
    await tasksScreen(context, page, PHONE)
    expect((await rowsOnScreen(page)).above).toBe(3)
    await page.setViewportSize({ width: 375, height: 667 })
    const place = await rowsOnScreen(page)
    expect(place.above).toBeGreaterThanOrEqual(3)
    const usable = place.dockTop - place.headerBottom
    expect((place.tops[0] - place.headerBottom) / usable).toBeLessThanOrEqual(0.35)
  })

  // Review of craft-phone-3: at 320 px the label and the count beside the
  // filter left it 115 px, so "Everyone (3)" lost its count.
  test('at 320 px the filter shows its whole choice with its count', async ({ context, page }) => {
    await tasksScreen(context, page, { width: 320, height: 640 })
    const filter = page.getByRole('combobox', { name: 'Show tasks for' })
    await expect(filter.locator('option:checked')).toHaveText('Everyone (3)')
    const fit = await filter.evaluate((el: HTMLSelectElement) => {
      const s = getComputedStyle(el)
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
      const text = ctx.measureText(el.selectedOptions[0].textContent || '').width
      // The room inside the padding, less about 24 px for the arrow.
      return { text, room: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 24 }
    })
    expect(fit.text).toBeLessThanOrEqual(fit.room)
    await expect(page.getByRole('status').filter({ hasText: '3 tasks' })).toBeVisible()
  })
})

// forms-8 (Tasks): with a task typed and no job chosen, Add task was grey
// and Return did nothing, with no word that a job must be chosen.
test.describe('Add task says what it needs (forms-8)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Phone form')

  test('a tap with no job says Choose a job and moves to the Job field', async ({ context, page }) => {
    const writes = await tasksScreen(context, page, PHONE)
    await page.getByRole('button', { name: 'New task', exact: true }).click()
    const form = page.getByRole('form', { name: 'New task' })
    const text = form.getByRole('textbox', { name: 'Task', exact: true })
    const job = form.getByRole('combobox', { name: 'Job', exact: true })
    const add = form.getByRole('button', { name: 'Add task', exact: true })
    await add.click()
    await expect(form.getByText('Type the task.', { exact: true })).toBeVisible()
    await expect(text).toBeFocused()
    await text.fill('Order rebar chairs')
    await expect(add).toBeEnabled()
    await add.click()
    await expect(form.getByText('Choose a job.', { exact: true })).toBeVisible()
    await expect(job).toBeFocused()
    await expect(job).toHaveAttribute('aria-invalid', 'true')
    await expect(job).toHaveAccessibleDescription('Choose a job.')
    await text.press('Enter')
    await expect(job).toBeFocused()
    expect(writes.filter((w) => w.method === 'POST')).toHaveLength(0)
    await job.selectOption('c-job1')
    await expect(form.getByText('Choose a job.', { exact: true })).toHaveCount(0)
    await add.click()
    await expect.poll(() => writes.filter((w) => w.method === 'POST').length).toBe(1)
  })
})

// craft-wide-13: turning an iPad from 820 to 1180 px wide swaps the phone
// and desktop layouts. The Inbox reply lost its focus, and its words when
// the turn came within half a second of the last key; Customers search and
// Settings fields lost their focus.
test.describe('Turning the iPad keeps the field (craft-wide-13)', () => {
  test.use({ hasTouch: true })
  test.skip(({ isMobile }) => isMobile, 'iPad sizes, set here')
  const PORTRAIT = { width: 820, height: 1180 }
  const LANDSCAPE = { width: 1180, height: 820 }

  test('an Inbox reply keeps its words and the keyboard, both ways', async ({ context, page }) => {
    await signIn(context, { tables: ONE_CONVERSATION })
    await page.setViewportSize(PORTRAIT)
    await open(page, '/inbox/conv-ana')
    const reply = page.getByRole('textbox', { name: 'Write a reply' })
    await reply.click()
    await page.keyboard.type('Half typed reply')
    await page.setViewportSize(LANDSCAPE)
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeVisible()
    await expect(reply).toHaveValue('Half typed reply')
    await expect(reply).toBeFocused()
    await page.keyboard.type(', then more')
    await page.setViewportSize(PORTRAIT)
    // From 744 px the list stays beside the thread on an upright iPad too
    // (craft-wide-4); the turn swaps the top bar for the dock and app bar.
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeVisible()
    await expect(page.locator('.fhs-dock')).toBeVisible()
    await expect(reply).toHaveValue('Half typed reply, then more')
    await expect(reply).toBeFocused()
    await page.reload()
    await expect(reply).toHaveValue('Half typed reply, then more')
  })

  // Review of craft-wide-13: in a thread longer than the screen, turning
  // to landscape left the window scrolled about 1,100 px down past the
  // split view, so the screen was blank and the reply sat above it.
  test('in a long thread the reply stays on screen after each turn', async ({ context, page }) => {
    const now = Date.now()
    const fh_messages = Array.from({ length: 26 }, (_, i) => ({
      id: `m-${i}`, org_id: 'org-1', conversation_id: 'conv-ana', client_id: 'cl-ana', direction: i % 2 ? 'inbound' : 'outbound', channel: 'sms',
      body: `Message ${i + 1} about the pour and the pump truck timing`, status: i % 2 ? 'received' : 'sent', created_at: iso(now - (26 - i) * 300_000)
    }))
    await signIn(context, { tables: { ...ONE_CONVERSATION, fh_messages } })
    await page.setViewportSize(PORTRAIT)
    await open(page, '/inbox/conv-ana')
    const reply = page.getByRole('textbox', { name: 'Write a reply' })
    await expect(page.getByText('Message 26 about the pour and the pump truck timing')).toBeVisible({ timeout: 20_000 })
    await reply.click()
    await page.keyboard.type('On my way')
    const onScreen = () => reply.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= window.innerHeight
    })
    await page.setViewportSize(LANDSCAPE)
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeVisible()
    await expect.poll(onScreen).toBe(true)
    await expect(reply).toBeFocused()
    // The split view fills the window and nothing hangs below it.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1)
    await expect(page.getByText('Message 26 about the pour and the pump truck timing')).toBeInViewport()
    await page.setViewportSize(PORTRAIT)
    // The list stays beside the thread from 744 px (craft-wide-4).
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeVisible()
    await expect(page.locator('.fhs-dock')).toBeVisible()
    await expect.poll(onScreen).toBe(true)
    await expect(reply).toHaveValue('On my way')
  })

  test('Customers search and a Settings field take the focus back after the turn', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize(PORTRAIT)
    await open(page, '/clients')
    // Typed at a person's pace: the search follows the address, which
    // drops letters typed faster than it updates.
    await page.getByRole('textbox', { name: 'Search customers' }).click()
    await page.keyboard.type('kess', { delay: 60 })
    await expect(page.getByRole('textbox', { name: 'Search customers' })).toHaveValue('kess')
    await page.setViewportSize(LANDSCAPE)
    await expect(page.getByRole('textbox', { name: 'Search customers' })).toBeFocused()
    await expect(page.getByRole('textbox', { name: 'Search customers' })).toHaveValue('kess')
    await page.keyboard.type('ler', { delay: 60 })
    await page.setViewportSize(PORTRAIT)
    await expect(page.getByRole('textbox', { name: 'Search customers' })).toBeFocused()
    await expect(page.getByRole('textbox', { name: 'Search customers' })).toHaveValue('kessler')

    await open(page, '/settings')
    const company = page.getByRole('textbox', { name: 'Company name' })
    await company.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' LLC')
    const typed = await company.inputValue()
    await page.setViewportSize(LANDSCAPE)
    await expect(company).toBeFocused()
    await expect(company).toHaveValue(typed)
  })

  // Review of craft-wide-13: an edit form that is drawn again across 900 px
  // read its saved draft before the old one had written the last words,
  // then cleared it, so a turn right after typing lost them.
  test('the customer edit form keeps words typed right before the turn, both ways', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize(LANDSCAPE)
    await open(page, '/clients/cl-1?edit=contact')
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    await name.click()
    await page.keyboard.press('End')
    const before = await name.inputValue()
    await page.keyboard.type(' typed', { delay: 30 })
    await page.setViewportSize(PORTRAIT)
    await expect(name).toHaveValue(`${before} typed`)
    await expect(name).toBeFocused()
    await page.keyboard.type(' twice', { delay: 30 })
    await page.setViewportSize(LANDSCAPE)
    await expect(name).toHaveValue(`${before} typed twice`)
    // Handed from one layout to the other, not brought back from an earlier visit.
    await expect(page.getByText('Unsaved changes restored')).toHaveCount(0)
  })
})
