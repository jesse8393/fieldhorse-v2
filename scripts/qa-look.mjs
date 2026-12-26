// scripts/qa-look.mjs: open the screens a change touched and say what looks
// broken. The first step of the verify skill (.claude/skills/verify).
//
//   node scripts/qa-look.mjs /invoices /jobs/c-job1
//   node scripts/qa-look.mjs --role crew /timesheets /jobs/c-job1
//   node scripts/qa-look.mjs --empty /quotes
//
// It starts its own Vite server on the fake company in qa-mock.mjs, opens
// every screen on a phone by day, a phone by night and a desktop, saves a
// picture of each in test-results/look, and lists the problems it can see:
// crashes, blank pages, calls that failed, anything drawn past the right
// edge, and raw server wording on the screen. Exits 1 when it finds one.
//
// Nothing real is read or written. Supabase and /api are answered here and
// every other address is blocked. The mock settings win over .env.local, so
// this is safe on a computer that holds the real keys.
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { installMock, session } from './qa-mock.mjs'
import { pastTheRightEdge } from '../tests/e2e/helpers/overflow.ts'
import { RAW_ERROR_TEXT } from '../tests/e2e/helpers/rawErrors.ts'

const args = process.argv.slice(2)
const empty = args.includes('--empty')
const role = args.includes('--role') ? args[args.indexOf('--role') + 1] : undefined
const paths = args.filter((a, i) => a.startsWith('/') && args[i - 1] !== '--role')
if (!paths.length) {
  console.error('Name at least one screen, for example: node scripts/qa-look.mjs /invoices')
  process.exit(2)
}

const LISTS = ['fh_contacts', 'fh_leads', 'fh_quotes', 'fh_clients', 'fh_payments', 'fh_invoices', 'fh_change_orders', 'fh_schedule', 'fh_notes', 'fh_subs', 'fh_public_links', 'fh_documents']
const tables = empty ? Object.fromEntries(LISTS.map((t) => [t, []])) : undefined
const VIEWS = [
  ['phone day', { width: 390, height: 844 }, 'day'],
  ['phone night', { width: 390, height: 844 }, 'night'],
  ['desktop', { width: 1440, height: 900 }, 'day']
]
const out = 'test-results/look'
mkdirSync(out, { recursive: true })

process.env.VITE_SUPABASE_URL = 'https://qa-mock.supabase.co'
process.env.VITE_SUPABASE_ANON_KEY = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJyb2xlIjoiYW5vbiIsImlhdCI6MTcxMDAwMDAwMCwiZXhwIjoyMDAwMDAwMDAwfQ', 'qa-signature'].join('.')
const server = await createServer({ logLevel: 'error', server: { host: '127.0.0.1', port: 5299 } })
await server.listen()
const base = server.resolvedUrls.local[0].replace(/\/$/, '')
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
let broken = 0

for (const [view, viewport, mode] of VIEWS) {
  const context = await browser.newContext({ viewport, hasTouch: viewport.width < 900, isMobile: viewport.width < 900, serviceWorkers: 'block', timezoneId: 'America/Chicago' })
  await context.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort())
  await context.routeWebSocket((url) => url.hostname !== '127.0.0.1', () => { /* live updates: open, and silent */ })
  await installMock(context, { tables, role })
  await context.addInitScript(([saved, theme]) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(saved))
    localStorage.setItem('fh:theme-mode', theme)
    localStorage.setItem('fh-onboarding-seen', '1')
  }, [session, mode])

  for (const path of paths) {
    const page = await context.newPage()
    const problems = []
    const notes = []
    page.on('pageerror', (e) => problems.push(`crashed: ${String(e).slice(0, 200)}`))
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console error: ${m.text().slice(0, 200)}`)
    })
    page.on('response', (r) => {
      const url = new URL(r.url())
      const mocked = url.hostname === 'qa-mock.supabase.co' || url.pathname.startsWith('/api/')
      if (mocked && r.status() >= 400 && !url.pathname.includes('/storage/')) problems.push(`${r.request().method()} ${url.pathname} answered ${r.status()}`)
    })
    await page.goto(base + path)
    await page.waitForFunction(() => document.body.innerText.trim().length > 40, null, { timeout: 20_000 }).catch(() => problems.push('blank after 20 seconds'))
    await page.waitForTimeout(1200)

    const landed = new URL(page.url()).pathname
    const text = await page.locator('body').innerText()
    // Roles are meant to be turned away from some screens; an owner is not.
    if (landed !== path.split(/[?#]/)[0]) (role ? notes : problems).push(`sent to ${landed} instead`)
    const raw = text.match(RAW_ERROR_TEXT)
    if (raw) problems.push(`raw server wording on the screen: "${raw[0]}"`)
    problems.push(...(await pastTheRightEdge(page)).past.slice(0, 3).map((p) => `past the right edge: ${p}`))

    const file = `${out}/${[path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'today', view, role, empty && 'empty'].filter(Boolean).join('-').replace(/ /g, '-')}.png`
    await page.screenshot({ path: file })
    console.log(`${problems.length ? 'LOOK ' : 'ok   '} ${path}  ${view}  ${file}`)
    for (const p of new Set([...problems, ...notes])) console.log(`        ${p}`)
    broken += problems.length ? 1 : 0
    await page.close()
  }
  await context.close()
}

await browser.close()
await server.close()
console.log(broken ? `${broken} of ${paths.length * VIEWS.length} views need a look.` : `All ${paths.length * VIEWS.length} views opened clean. Now open the pictures.`)
process.exit(broken ? 1 : 0)
