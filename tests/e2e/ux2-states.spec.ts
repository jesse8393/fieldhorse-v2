// The app with no signal or a dead connection, wave 2 (UI and UX rescore,
// lane "states"). What was saved stays on screen, what was taken with no
// signal shows at once, and an error that is on screen holds still.
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'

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
