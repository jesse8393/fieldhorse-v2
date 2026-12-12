// The rename pass, Notes (docs/design/naming.md): what the crew writes down
// on a job is a note, never a field report or field notes. Every screen
// where the word shows is opened on a phone and on a desktop, in the roles
// that see it, empty, filled, loading and failed, and what a person reads
// there (the page's text, every aria label, title, placeholder and alt,
// and the tab title) must not say the old word. Reports stays as the name
// of the numbers screen, and report as in report a problem.
//
// The second half pins the one wording for a failed read's title: each
// screen that said "Could not load" says "Couldn't load", as Today, the
// week and Quotes already do.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn, type SignInOptions } from './helpers/signIn.ts'

const isPhone = (project: string) => project.startsWith('mobile')

// ---- shared helpers --------------------------------------------------------

// The old words: Field reports, Field notes, and report when it means a note.
const OLD = /\bfield\s+(reports?|notes?)\b|\breports?\b/i
// The glossary's Keep list: Reports is the numbers screen (its menu item,
// link and tab title, and on a desktop that link's title naming the keys
// that go to it), and report as in report a problem.
const KEEP = [/^Reports$/, /^Reports · Fieldhorse$/, /^More Reports$/, /^Reports \(G then R\)$/, /\breport (a|this) problem\b/i]

/** Everything a person reads on the page: its text, labels, titles, placeholders, alt text and the tab title. */
async function readable(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    for (const line of document.body.innerText.split('\n')) if (line.trim()) out.push(line.trim())
    for (const el of Array.from(document.querySelectorAll('[aria-label], [title], [placeholder], [alt]'))) {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = el.getAttribute(name)
        if (value && value.trim()) out.push(value.trim())
      }
    }
    out.push(document.title)
    return out
  })
}

/** Fails with every line that still says an old word. */
async function expectNotes(page: Page, where: string) {
  const hits = (await readable(page)).filter((text) => OLD.test(text) && !KEEP.some((keep) => keep.test(text)))
  expect([...new Set(hits)], `${where} says the old word`).toEqual([])
}

type Matcher = (url: URL, method: string) => boolean
const anyRead: Matcher = (_url, method) => method === 'GET' || method === 'HEAD'

/**
 * Answers the reads of one table with an error while `failing.on` is true (as
 * loading-truth.spec.ts does): a server error by default, or a 400, a failure
 * of no known kind, which a screen words with its own sentence.
 */
async function fail(context: BrowserContext, table: string, match: Matcher = anyRead, status = 500) {
  const failing = { on: true }
  await context.route((url) => url.pathname === `/rest/v1/${table}`, (route) => {
    const request = route.request()
    if (failing.on && match(new URL(request.url()), request.method())) {
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: status >= 500 ? 'Server error' : 'Bad request' }) })
    }
    return route.fallback()
  })
  return failing
}

/** Holds the reads of one table until release() is called. */
async function hold(context: BrowserContext, table: string) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const held: string[] = []
  await context.route((url) => url.pathname === `/rest/v1/${table}`, async (route) => {
    if (anyRead(new URL(route.request().url()), route.request().method())) {
      held.push(route.request().url())
      await gate
    }
    return route.fallback()
  })
  return { release, held }
}

async function open(page: Page, path: string, ready = '#fh-main') {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 })
}

/** The Notes screen's composer, on either layout, once the screen is drawn. */
const composer = (page: Page) => page.locator('textarea.fh-notes-textarea, textarea.fh-build-capture__textarea')

const iso = (ms: number) => new Date(ms).toISOString()
// Two invented notes: one linked to the mock's job, one unlinked with an
// AI parse that found a risk and an action item, so every count, the risk
// lines and the unlinked lines show.
function filledNotes() {
  const now = Date.now()
  return [
    { id: 'n1', org_id: 'org-1', user_id: 'qa-user-1', contact_id: 'c-job1', text: 'Inspector confirmed Friday.', category: 'note', done: false, created_at: iso(now - 2 * 3600e3) },
    {
      id: 'n2', org_id: 'org-1', user_id: 'qa-user-1', contact_id: null, text: 'Rain forecast Thursday. Cover the east pad.', category: 'note', done: false, created_at: iso(now - 26 * 3600e3),
      parsed: { summary: 'Rain Thursday, cover the east pad.', action_items: ['Order poly sheeting'], risks: ['Rain on fresh concrete'], materials_needed: ['Poly sheeting'], follow_up_date: null }
    }
  ]
}

// ---- the Notes screen ----------------------------------------------------

test.describe('the Notes screen says notes', () => {
  test('filled, with a note read in full, for the owner', async ({ context, page }) => {
    await signIn(context, { tables: { fh_notes: filledNotes() } })
    await open(page, '/notes')
    await expect(page.getByText('Inspector confirmed Friday.').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1, name: 'Notes', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: 'Search notes' })).toBeVisible()
    await expect(page.getByText('Showing 2 of 2 notes. Newest first.', { exact: true })).toBeVisible()
    await expectNotes(page, '/notes filled')
    await page.getByText('Read the full note', { exact: true }).filter({ visible: true }).first().click()
    await expectNotes(page, '/notes with a note open')
  })

  test('one heading and no Field notes eyebrow above it on a phone', async ({ context, page }, testInfo) => {
    test.skip(!isPhone(testInfo.project.name), 'The phone header')
    await signIn(context)
    await open(page, '/notes')
    const heading = page.locator('.fh-notes-intro').getByRole('heading', { level: 1, name: 'Notes', exact: true })
    await expect(heading).toBeVisible({ timeout: 30_000 })
    // Nothing stands above the heading: the Field notes eyebrow said Notes twice.
    expect(await heading.evaluate((h) => h.previousElementSibling?.textContent ?? null)).toBeNull()
  })

  test('the desktop names its panels with notes', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop Notes screen')
    await signIn(context, { tables: { fh_notes: filledNotes() } })
    await open(page, '/notes', '[data-build-screen="SnowNotesBuild"]')
    const list = page.getByRole('region', { name: 'Latest notes' })
    await expect(list).toContainText('Note history · 2 notes', { timeout: 30_000 })
    // The list is the note history; the summary above it has a name of its own.
    await expect(page.getByText(/^Note history\b/)).toHaveCount(1)
    await expect(page.getByText('New note', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save note', exact: true })).toBeVisible()
    // The header's count line (hidden below 1440 px, read all the same).
    await expect(page.locator('.fh-build-topbar__meta')).toContainText('2 notes captured')
    await expect(page.getByRole('button', { name: 'Review unlinked notes' })).toBeVisible()
  })

  test('for a crew member', async ({ context, page }) => {
    await signIn(context, { role: 'crew', tables: { fh_notes: filledNotes() } })
    await open(page, '/notes')
    await expect(page.getByText('Inspector confirmed Friday.').first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/notes as crew')
  })

  test('empty, and with a search that matches nothing', async ({ context, page }) => {
    await signIn(context, { tables: { fh_notes: [] } })
    await open(page, '/notes')
    await expect(composer(page)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/Nothing logged yet\.|No notes yet\./).first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/notes empty')
    await open(page, '/notes?q=zzzz')
    await expect(page.getByText(/No notes match your search\./).first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/notes with no match')
  })

  test('while the notes load', async ({ context, page }) => {
    await signIn(context)
    const read = await hold(context, 'fh_notes')
    await open(page, '/notes')
    await expect(composer(page)).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => read.held.length).toBeGreaterThan(0)
    await expectNotes(page, '/notes loading')
    read.release()
    await expect(page.getByText('Inspector confirmed Friday.').first()).toBeVisible({ timeout: 30_000 })
  })

  test('when the notes cannot be read', async ({ context, page }) => {
    await signIn(context)
    await fail(context, 'fh_notes')
    await open(page, '/notes')
    await expect(page.getByRole('alert').filter({ hasText: "Couldn't load your notes" })).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/notes read failed')
  })

  test('when the job names cannot be read', async ({ context, page }) => {
    await signIn(context, { tables: { fh_notes: filledNotes() } })
    await fail(context, 'fh_contacts')
    await open(page, '/notes')
    await expect(page.locator('.fh-data-error').filter({ hasText: "Couldn't load job names" }).first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/notes job names failed')
  })

  test('when the AI parse cannot finish', async ({ context, page }, testInfo) => {
    await context.route('**/api/claude', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'upstream' }) }))
    await signIn(context)
    await open(page, '/notes')
    await composer(page).fill('Forms set on the north wall.')
    await page.getByRole('button', { name: isPhone(testInfo.project.name) ? 'AI parse' : 'Parse with AI', exact: true }).click()
    const reason = page.getByText(/AI parsing could not finish/).first()
    await expect(reason).toBeVisible({ timeout: 30_000 })
    // The reason already says the note can be saved as written: the box says it once.
    const box = await reason.evaluate((el) => (el.closest('div') ?? el).textContent ?? '')
    expect(box.match(/\bsave\b/gi) ?? [], box).toHaveLength(1)
    await expectNotes(page, '/notes AI parse failed')
  })
})

// ---- menus, the crew home, the job page and search -----------------------

test.describe('the rest of the app calls them notes', () => {
  test('the workspace menu', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/workspace')
    const menu = page.getByRole('navigation', { name: 'Workspace' })
    await expect(menu.getByRole('button', { name: 'Notes', exact: true })).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/workspace')
  })

  test('the desktop header names the open screen Notes', async ({ context, page }, testInfo) => {
    test.skip(isPhone(testInfo.project.name), 'The desktop header')
    await signIn(context)
    await open(page, '/notes', '[data-build-screen="SnowNotesBuild"]')
    const more = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /^More/ })
    await expect(more).toHaveAccessibleName('More Notes')
    await expect(page).toHaveTitle('Notes · Fieldhorse')
  })

  test('the crew home', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/crew')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/crew')
  })

  test('the crew home for a crew member', async ({ context, page }) => {
    await signIn(context, { role: 'crew' })
    await open(page, '/crew')
    await expect(page.locator('#fh-main h1').first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/crew as crew')
  })

  test('the job section that lists notes is headed Notes', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/jobs/c-job1?tab=messages')
    const section = page.getByRole('region', { name: 'Notes workspace' })
    await expect(section).toBeVisible({ timeout: 30_000 })
    await expect(section.getByText('Notes', { exact: true })).toBeVisible()
    await expect(section.getByText('Inspector confirmed Friday.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Messages workspace' })).toHaveCount(0)
    await expectNotes(page, '/jobs/c-job1 notes')
  })

  test('the job materials point to notes', async ({ context, page }) => {
    await signIn(context, { tables: { fh_materials: [] } })
    await open(page, '/jobs/c-job1?tab=materials')
    await expect(page.getByText(/No materials tracked yet\./)).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/jobs/c-job1 materials empty')
    await page.getByRole('button', { name: 'Pull from notes' }).first().click()
    await expect(page.getByText(/No materials in this job's/)).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/jobs/c-job1 pull from notes')
  })

  test('a material taken from a note says so', async ({ context, page }) => {
    const now = Date.now()
    await signIn(context, {
      tables: {
        fh_materials: [{ id: 'mat-1', org_id: 'org-1', user_id: 'qa-user-1', contact_id: 'c-job1', name: 'Poly sheeting', qty_needed: 2, qty_ordered: 0, qty_received: 0, qty_installed: 0, unit: 'roll', source: { from: 'note', note_id: 'n1' }, created_at: iso(now - 3600e3) }]
      }
    })
    await open(page, '/jobs/c-job1?tab=materials')
    await expect(page.getByText('Poly sheeting').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('from notes', { exact: true })).toBeVisible()
    await expectNotes(page, '/jobs/c-job1 material from a note')
  })

  test('search finds the Notes screen by its name', async ({ context, page }) => {
    await signIn(context)
    await open(page, '/search?q=notes')
    await expect(page.getByText('What you wrote on site').first()).toBeVisible({ timeout: 30_000 })
    await expectNotes(page, '/search notes')
  })
})

// ---- one wording for a failed read's title -------------------------------

const ENGINE_ON = { fh_org_settings: [{ engine_enabled: true }] }
const AGENTS_ON = { fh_org_settings: [{ engine_enabled: true, owner_alert_phone: '+16155550142' }] }
const CONVERSATION = {
  org_id: 'org-1', conversation_id: 'conv-ana', client_id: 'cl-ana', client_name: 'Ana Ruiz', company_name: null,
  last_preview: 'Can you come Tuesday?', last_message_at: iso(Date.now() - 3600e3), last_channel: 'sms',
  unread_count: 1, pending_drafts: 0, held_messages: 0, starred: false, status: 'open', snoozed_until: null,
  email: null, phone: '555-0177', latest_record: null, latest_record_id: null, latest_stage: null
}

type FailureCase = {
  screen: string
  path: string
  table: string
  title: string | RegExp
  tables?: SignInOptions['tables']
  only?: 'phone' | 'desktop'
}

const FAILURES: FailureCase[] = [
  // Money, phone (MoneyPhone) and desktop (SnowInvoicesBuild).
  { screen: 'Money', path: '/invoices', table: 'fh_quotes', title: "Couldn't load quotes waiting on approval" },
  // The desktop vendor profile; the phone shows the sentence alone.
  { screen: 'a vendor profile', path: '/subs/ace-concrete', table: 'fh_subs', title: "Couldn't load vendor profile", only: 'desktop' },
  { screen: 'a new quote from a lead', path: '/quotes/new?lead=l-lead1', table: 'fh_leads', title: "Couldn't fill this quote from the lead" },
  { screen: 'a lead', path: '/leads/l-lead1', table: 'fh_leads', title: "Couldn't load this lead" },
  { screen: 'the leads', path: '/leads', table: 'fh_leads', title: "Couldn't load your leads" },
  // The rest of this title is the customer lane's word.
  { screen: 'Merge duplicates', path: '/clients/merge', table: 'fh_clients', title: /^Couldn't load your \S+$/ },
  { screen: 'the Inbox list', path: '/inbox', table: 'fh_v_inbox', title: "Couldn't load your messages", tables: { ...ENGINE_ON } },
  { screen: 'the Inbox setting', path: '/inbox', table: 'fh_org_settings', title: "Couldn't load the inbox" },
  { screen: 'a conversation', path: '/inbox/conv-ana', table: 'fh_messages', title: "Couldn't load this conversation", tables: { ...ENGINE_ON, fh_v_inbox: [CONVERSATION], fh_messages: [], fh_agent_runs: [] } },
  { screen: 'Waits for you', path: '/waiting', table: 'fh_agent_runs', title: "Couldn't load what waits for you", tables: { ...AGENTS_ON, fh_agent_runs: [] } },
]

test.describe('a failed read is titled Couldn\'t load', () => {
  for (const c of FAILURES) {
    test(`on ${c.screen}`, async ({ context, page }, testInfo) => {
      const phone = isPhone(testInfo.project.name)
      test.skip(c.only === 'phone' && !phone, 'A phone screen')
      test.skip(c.only === 'desktop' && phone, 'A desktop screen')
      await signIn(context, { tables: c.tables })
      await fail(context, c.table)
      if (c.table === 'fh_subs') await fail(context, 'fh_sub_profiles')
      await open(page, c.path, '.fh-app')
      const alert = page.locator('.fh-data-error').filter({ visible: true }).first()
      await expect(alert).toBeVisible({ timeout: 30_000 })
      await expect(alert.locator('strong').first()).toHaveText(c.title)
      await expect(page.getByText(/^Could not load\b/)).toHaveCount(0)
    })
  }
})

// Some failed states are not drawn by DataErrorState, so nothing rewrites
// their words as they draw: the line a person reads first is the screen's
// own sentence (on a vendor profile, the job money and the sub portal, the
// one a failure of no known kind gets). It says Couldn't load too.
type LineCase = {
  screen: string
  path: string
  line: string
  tables?: SignInOptions['tables']
  arrange: (context: BrowserContext) => Promise<unknown>
}

const answer = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
// The job money reads its job with the customer's details joined; the job page's own read stays answered.
const jobMoneyRead: Matcher = (url, method) => anyRead(url, method) && (url.searchParams.get('select') ?? '').startsWith('*,fh_clients!fh_contacts_client_id_fkey')

const LINES: LineCase[] = [
  {
    screen: 'Edit times', path: '/timesheets/tp-3/edit', line: "Couldn't load this shift. Check your connection and try again.",
    arrange: (context) => context.route('**/api/org-timesheets-list', (route) => route.fulfill(answer(500, { error: 'upstream_failed' })))
  },
  {
    screen: 'a vendor profile', path: '/subs/ace-concrete', line: "Couldn't load this sub. Check your connection and try again.",
    arrange: async (context) => { await fail(context, 'fh_subs', anyRead, 400); await fail(context, 'fh_sub_profiles', anyRead, 400) }
  },
  {
    screen: 'the job money', path: '/jobs/c-job1?tab=financials', line: "Couldn't load the invoice. Check your connection and try again.",
    arrange: (context) => fail(context, 'fh_contacts', jobMoneyRead, 400)
  },
  {
    screen: 'the Google Calendar card', path: '/settings#calendar', line: "Couldn't load the calendar connection.", tables: { ...AGENTS_ON },
    arrange: (context) => fail(context, 'fh_integrations')
  },
  {
    screen: 'the sub portal', path: '/sub-portal', line: "Couldn't load portal data. Check your connection and retry.",
    arrange: (context) => context.route('**/api/sub-portal-context', (route) => route.fulfill(answer(400, {})))
  },
]

test.describe('a failed read\'s own first line says Couldn\'t load', () => {
  for (const c of LINES) {
    test(`on ${c.screen}`, async ({ context, page }) => {
      await signIn(context, { tables: c.tables })
      await c.arrange(context)
      await open(page, c.path, '.fh-app')
      await expect(page.getByText(c.line, { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText(/^Could not load\b/)).toHaveCount(0)
    })
  }
})
