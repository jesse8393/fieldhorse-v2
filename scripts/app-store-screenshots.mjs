// scripts/app-store-screenshots.mjs
//
// Makes the App Store screenshots in docs/app-store/screenshots from the web
// app running on a local dev server against the hermetic Supabase mock that
// the end to end tests use (scripts/qa-mock.mjs). Nothing leaves the machine:
// every Supabase call, every /api call and the weather lookups are answered
// here, so no email, text or push can be sent and no production data is read.
//
// The sample company and its customers are invented for these pictures. None
// of them come from the live database or the test seeds.
//
// Run it from the repository root:
//
//   PW_CHANNEL=chrome node scripts/app-store-screenshots.mjs
//
// It starts its own Vite dev server on port 5199 with its own dependency
// cache, so it never disturbs another dev server. Set SHOTS_BASE_URL to use a
// dev server that is already running with the mock env values instead, and
// SHOTS_ONLY to a comma separated list of shot names (today, job, quote,
// schedule, invoices) or size names to make only some of them. Leave
// PW_CHANNEL unset to use Playwright's bundled Chromium.

// The page callbacks below run in the browser.
/* global document, localStorage */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { installMock, session } from './qa-mock.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'docs', 'app-store', 'screenshots')
const PORT = Number(process.env.SHOTS_PORT || 5199)
const MOCK_URL = 'https://qa-mock.supabase.co'
const MOCK_ANON_KEY = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  'eyJyb2xlIjoiYW5vbiIsImlhdCI6MTcxMDAwMDAwMCwiZXhwIjoyMDAwMDAwMDAwfQ',
  'qa-signature'
].join('.')

// The three sizes App Store Connect asks for. Each viewport times its scale
// gives the pixel size Apple lists for that display.
const SIZES = [
  { name: 'iphone-6.9', width: 440, height: 956, scale: 3, mobile: true },   // 1320 x 2868
  { name: 'iphone-6.5', width: 428, height: 926, scale: 3, mobile: true },   // 1284 x 2778
  { name: 'ipad-13', width: 1032, height: 1376, scale: 2, mobile: false }    // 2064 x 2752
]

// Tuesday, May 12, 2026, 6:40 am Central: a working morning in pouring season.
const NOW = new Date('2026-05-12T11:40:00Z')
const TZ = 'America/Chicago'
const DAY = 86_400_000
const at = (ms) => new Date(NOW.getTime() + ms).toISOString()
const dateOnly = (ms) => at(ms).slice(0, 10)
// A time today, Central (UTC minus 5 in May), as an ISO instant.
const today = (hh, mm = 0) => new Date(Date.UTC(2026, 4, 12, hh + 5, mm)).toISOString()
const onDay = (offsetDays, hh, mm = 0) => new Date(Date.UTC(2026, 4, 12 + offsetDays, hh + 5, mm)).toISOString()

const USER_ID = 'qa-user-1'

// ---- the invented company --------------------------------------------------
const PROFILE = {
  user_id: USER_ID,
  full_name: 'Dana Whitfield',
  company_name: 'Red Clay Concrete and Roofing',
  onboarded_at: at(-200 * DAY),
  logo_url: null,
  location_lat: 36.15,
  location_lon: -95.99,
  services: ['Concrete', 'Roofing'],
  company_email: 'office@redclayexample.com',
  company_phone: '918-555-0142',
  company_address: '2210 Foundry Lane, Tulsa, OK 74107',
  brand_accent_hex: null,
  preferences: { quote_follow_up: { enabled: true, days: 3 } }
}

const CLIENTS = [
  { id: 'cl-avery', name: 'Marisol Avery', phone: '918-555-0117', email: 'marisol.avery@example.com', address: '1408 Willow Bend Dr, Broken Arrow, OK' },
  { id: 'cl-kessler', name: 'Kessler Farm Supply', phone: '918-555-0163', email: 'orders@kesslerfarm.example.com', address: '9800 E 71st St, Tulsa, OK' },
  { id: 'cl-tuttle', name: 'Graham and Lena Tuttle', phone: '918-555-0188', email: 'lena.tuttle@example.com', address: '57 Ridgecrest Ct, Jenks, OK' },
  { id: 'cl-oak', name: 'Oak Hollow Community Church', phone: '918-555-0124', email: 'facilities@oakhollow.example.org', address: '3300 S Memorial Dr, Tulsa, OK' },
  { id: 'cl-raman', name: 'Priya Raman', phone: '918-555-0179', email: 'priya.raman@example.com', address: '822 Larkspur Ln, Bixby, OK' },
  { id: 'cl-hill', name: 'Hillside Dental Group', phone: '918-555-0136', email: 'office@hillsidedental.example.com', address: '4510 S Harvard Ave, Tulsa, OK' },
  { id: 'cl-brennan', name: 'Colin Brennan', phone: '918-555-0151', email: 'colin.brennan@example.com', address: '19 Sandstone Pl, Owasso, OK' },
  { id: 'cl-north', name: 'Northgate Self Storage', phone: '918-555-0195', email: 'manager@northgate.example.com', address: '7600 N Garnett Rd, Owasso, OK' }
]
const client = (id) => CLIENTS.find((c) => c.id === id)

function job(p) {
  const c = client(p.client_id)
  return {
    user_id: USER_ID, phone: c.phone, email: c.email, address: c.address, name: c.name,
    notes: null, scope_text: null, milestones: [], created_at: at(-40 * DAY), updated_at: at(-DAY),
    proposal_status: 'approved', follow_up_on: null, completed_at: null, invoice_no: null, cost: null,
    job_type: 'Concrete', referred_by: null, client_name: c.name, fh_clients: c, ...p
  }
}

const JOBS = [
  job({ id: 'c-avery', client_id: 'cl-avery', stage: 'job', job_title: 'Driveway tear out and repour', amount: 18450, cost: 11200,
    scope_text: 'Remove the cracked driveway and apron, regrade and compact the base, form and pour 5 inch 4,000 psi concrete with fiber and rebar, broom finish, saw cut joints and seal.',
    created_at: at(-21 * DAY) }),
  job({ id: 'c-kessler', client_id: 'cl-kessler', stage: 'job', job_title: 'Shop slab, 40 by 60 with thickened edges', amount: 31800, cost: 21400, created_at: at(-18 * DAY) }),
  job({ id: 'c-tuttle', client_id: 'cl-tuttle', stage: 'invoice', job_title: 'Stamped patio and front walk', amount: 12900, cost: 7600, created_at: at(-35 * DAY) }),
  job({ id: 'c-oak', client_id: 'cl-oak', stage: 'job', job_title: 'Parking lot patch and curb repair', amount: 46200, cost: 30100, created_at: at(-12 * DAY) }),
  job({ id: 'c-brennan', client_id: 'cl-brennan', stage: 'job', job_type: 'Roofing', job_title: 'Storm damage reroof, 28 squares', amount: 17850, cost: 10900, created_at: at(-9 * DAY) }),
  job({ id: 'c-north', client_id: 'cl-north', stage: 'closed', job_type: 'Roofing', job_title: 'Metal roof coating, building C', amount: 22400, cost: 14300, completed_at: at(-16 * DAY), created_at: at(-60 * DAY) })
]

const LEADS = [
  { id: 'l-hill', client_id: 'cl-hill', title: 'ADA ramp and sidewalk replacement', job_type: 'Concrete', source: 'Website', referred_by: 'Website', follow_up_on: dateOnly(0), created_at: at(-3 * DAY), updated_at: at(-DAY) },
  { id: 'l-north2', client_id: 'cl-north', title: 'Gutter and downspout replacement', job_type: 'Roofing', source: 'Repeat customer', referred_by: 'Repeat customer', follow_up_on: dateOnly(DAY), created_at: at(-2 * DAY), updated_at: at(-2 * DAY) }
].map((l) => ({ user_id: USER_ID, status: 'open', notes: null, last_contact: null, quote_id: null, origin_contact_id: null, fh_clients: client(l.client_id), ...l }))

const QUOTES = [
  { id: 'q-raman', client_id: 'cl-raman', title: 'Architectural shingle reroof', job_type: 'Roofing', amount: 21640, status: 'sent', sent_at: at(-2 * DAY), expires_at: dateOnly(28 * DAY), created_at: at(-4 * DAY), updated_at: at(-2 * DAY),
    scope_text: 'Tear off one layer of shingles down to the deck, replace damaged decking at the listed rate, install ice and water shield at eaves and valleys, synthetic underlayment, drip edge, and 30 year architectural shingles. Clean up and magnet sweep the yard daily.' },
  { id: 'q-hill', client_id: 'cl-hill', title: 'ADA ramp and sidewalk replacement', job_type: 'Concrete', amount: 9875, status: 'draft', sent_at: null, created_at: at(-DAY), updated_at: at(-DAY) },
  { id: 'q-tuttle2', client_id: 'cl-tuttle', title: 'Sealer recoat, patio and walk', job_type: 'Concrete', amount: 1450, status: 'approved', sent_at: at(-9 * DAY), created_at: at(-11 * DAY), updated_at: at(-6 * DAY) }
].map((q) => ({
  user_id: USER_ID, origin_contact_id: null, lead_id: null, job_id: null, terms_text: null, exclusions_text: null,
  change_request_note: null, change_requested_at: null, approved_version_id: null, scope_text: null, expires_at: null,
  fh_clients: client(q.client_id), ...q
}))

function line(id, sort, description, qty, unit, rate, extra = {}) {
  return {
    id, quote_id: 'q-raman', contact_id: null, user_id: USER_ID, section: null, description, qty, unit, rate,
    amount: Math.round(qty * rate * 100) / 100, notes: null, is_optional: false, is_excluded: false, sort_order: sort,
    created_at: at(-4 * DAY), updated_at: at(-2 * DAY), ...extra
  }
}
// 32 squares; the base lines add up to the quote's 21,640, and the gutters
// are an option the customer can add.
const QUOTE_ITEMS = [
  line('qi-1', 0, 'Tear off and haul away existing shingles', 32, 'sq', 95),
  line('qi-2', 1, 'Ice and water shield, eaves and valleys', 9, 'roll', 140),
  line('qi-3', 2, 'Synthetic underlayment', 32, 'sq', 38),
  line('qi-4', 3, 'Architectural shingles, 30 year, installed', 32, 'sq', 395),
  line('qi-5', 4, 'Drip edge and ridge vent', 1, 'lot', 1424),
  line('qi-6', 5, 'Replace damaged decking, allowance', 10, 'sheet', 86),
  line('qi-7', 6, 'Pipe boots, step flashing and vents', 1, 'lot', 1200),
  line('qi-8', 7, 'Seamless 6 inch gutters with guards', 180, 'lf', 14.5, { is_optional: true })
]

const INVOICES = [
  { id: 'inv-tuttle-1', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Deposit', amount: 3870, status: 'paid', sequence_number: 1041, issued_at: at(-34 * DAY), due_at: dateOnly(-27 * DAY) },
  { id: 'inv-tuttle-2', client_id: 'cl-tuttle', contact_id: 'c-tuttle', title: 'Final balance', amount: 9030, status: 'sent', sequence_number: 1052, issued_at: at(-5 * DAY), due_at: dateOnly(9 * DAY) },
  { id: 'inv-avery-1', client_id: 'cl-avery', contact_id: 'c-avery', title: 'Deposit, driveway', amount: 5535, status: 'paid', sequence_number: 1047, issued_at: at(-20 * DAY), due_at: dateOnly(-13 * DAY) },
  { id: 'inv-oak-1', client_id: 'cl-oak', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: at(-19 * DAY), due_at: dateOnly(-4 * DAY) },
  { id: 'inv-north-1', client_id: 'cl-north', contact_id: 'c-north', title: 'Roof coating, building C', amount: 22400, status: 'paid', sequence_number: 1038, issued_at: at(-16 * DAY), due_at: dateOnly(-1 * DAY) },
  { id: 'inv-kessler-1', client_id: 'cl-kessler', contact_id: 'c-kessler', title: 'Deposit, shop slab', amount: 9540, status: 'sent', sequence_number: 1053, issued_at: at(-3 * DAY), due_at: dateOnly(11 * DAY) },
  { id: 'inv-brennan-1', client_id: 'cl-brennan', contact_id: 'c-brennan', title: 'Insurance first check', amount: 8925, status: 'draft', sequence_number: 1054, issued_at: null, due_at: null }
].map((i) => ({ user_id: USER_ID, description: null, notes: null, created_at: i.issued_at || at(-DAY), updated_at: at(-DAY), fh_clients: client(i.client_id), ...i }))

const PAYMENTS = [
  { id: 'p-1', contact_id: 'c-tuttle', invoice_id: 'inv-tuttle-1', amount: 3870, method: 'check', reference: '2291', paid_on: dateOnly(-31 * DAY), created_at: at(-31 * DAY) },
  { id: 'p-2', contact_id: 'c-avery', invoice_id: 'inv-avery-1', amount: 5535, method: 'card', reference: null, paid_on: dateOnly(-18 * DAY), created_at: at(-18 * DAY) },
  { id: 'p-3', contact_id: 'c-north', invoice_id: 'inv-north-1', amount: 22400, method: 'transfer', reference: null, paid_on: dateOnly(-DAY), created_at: at(-DAY) }
].map((p) => ({ user_id: USER_ID, kind: null, ...p }))

const SCHEDULE = [
  { id: 's-1', contact_id: 'c-avery', title: 'Pour driveway, crew A', start_at: today(7, 0), end_at: today(11, 30) },
  { id: 's-3', contact_id: 'c-kessler', title: 'Set forms and rebar, shop slab', start_at: today(12, 30), end_at: today(16, 0) },
  { id: 's-4', contact_id: 'c-oak', title: 'Walk the lot with the facilities team', start_at: today(16, 30), end_at: today(17, 15) },
  { id: 's-5', contact_id: 'c-kessler', title: 'Pour shop slab', start_at: onDay(1, 6, 30), end_at: onDay(1, 13, 0) },
  { id: 's-6', contact_id: 'c-avery', title: 'Saw cut joints', start_at: onDay(1, 14, 0), end_at: onDay(1, 15, 30) },
  { id: 's-2', contact_id: 'c-brennan', title: 'Tear off and dry in', start_at: onDay(2, 7, 30), end_at: onDay(2, 15, 0) },
  { id: 's-9', contact_id: 'c-tuttle', title: 'Final walkthrough', start_at: onDay(2, 15, 30), end_at: onDay(2, 16, 30) },
  { id: 's-8', contact_id: 'c-brennan', title: 'Shingles and ridge vent', start_at: onDay(3, 7, 30), end_at: onDay(3, 16, 0) },
  { id: 's-7', contact_id: 'c-oak', title: 'Patch and curb repair', start_at: onDay(4, 7, 0), end_at: onDay(4, 12, 0) }
].map((s) => ({ user_id: USER_ID, description: null, created_at: at(-5 * DAY), ...s }))

// Two invented crew members, answered by the team roster call below.
const CREW = [
  { id: 'm1', user_id: USER_ID, role: 'owner', name: 'Dana Whitfield', email: 'dana@redclayexample.com', is_self: true },
  { id: 'm2', user_id: 'crew-luis', role: 'foreman', name: 'Luis Ortega', email: 'luis@redclayexample.com', is_self: false },
  { id: 'm3', user_id: 'crew-jo', role: 'crew', name: 'Jo Pruitt', email: 'jo@redclayexample.com', is_self: false }
].map((m) => ({ joined_at: at(-200 * DAY), invited_by: null, default_hourly_rate: null, company_name: null, ...m }))

const TODOS = [
  { id: 't-1', job_id: 'c-avery', text: 'Confirm 14 yards with the ready mix plant', done: true, completed_at: at(-14 * 3600e3) },
  { id: 't-2', job_id: 'c-avery', text: 'Photos of the finished drive for the customer', done: false, completed_at: null, assigned_to: 'crew-jo' },
  { id: 't-3', job_id: 'c-avery', text: 'Saw cut joints within 12 hours', done: false, completed_at: null, due_at: onDay(1, 14, 0), assigned_to: 'crew-luis' },
  { id: 't-4', job_id: 'c-avery', text: 'Apply cure and seal, then barricade the drive', done: false, completed_at: null }
].map((t) => ({ user_id: USER_ID, assigned_to: null, due_at: null, created_at: at(-2 * DAY), ...t }))

const NOTES = [
  { id: 'n-1', contact_id: 'c-avery', text: 'Ready mix confirmed for 7:15, 14 yards. Pump not needed, chute reaches the whole drive.', category: 'note', created_at: at(-14 * 3600e3) },
  { id: 'n-2', contact_id: 'c-avery', text: 'Base compacted and inspected. Customer moved both cars to the street.', category: 'note', created_at: at(-DAY - 3 * 3600e3) },
  { id: 'n-3', contact_id: 'c-kessler', text: 'Vapor barrier and chairs on site.', category: 'note', created_at: at(-DAY) }
].map((n) => ({ user_id: USER_ID, ...n }))

// Every table the default mock seeds, replaced, so no row from the test
// seeds can appear in a picture.
const TABLES = {
  profiles: [PROFILE],
  org_members: [{ id: 'm1', org_id: 'org-1', user_id: USER_ID, role: 'owner', revoked_at: null, joined_at: at(-200 * DAY), default_hourly_rate: null, status: 'active' }],
  organizations: [{ id: 'org-1', name: PROFILE.company_name, created_at: at(-200 * DAY) }],
  fh_contacts: JOBS,
  fh_leads: LEADS,
  fh_quotes: QUOTES,
  fh_quote_items: QUOTE_ITEMS,
  fh_clients: CLIENTS.map((c) => ({ ...c, user_id: USER_ID, company_name: null, created_at: at(-90 * DAY) })),
  fh_payments: PAYMENTS,
  fh_invoices: INVOICES,
  fh_change_orders: [],
  fh_schedule: SCHEDULE,
  fh_notes: NOTES,
  fh_job_todos: TODOS,
  fh_subs: [], fh_expenses: [], fh_inspections: [],
  fh_insurance_claims: [], fh_stage_transitions: [], fh_notifications: [],
  fh_public_links: [], fh_partnerships: [], fh_push_subscriptions: [],
  fh_documents: [], fh_files: [], fh_job_files: [],
  fh_v_inbox: [], fh_messages: [], fh_agent_runs: [], fh_org_settings: []
}

// Open-Meteo as the weather helper asks for it: clear and mild all week, a
// good pour window.
function forecast() {
  const hours = Array.from({ length: 7 * 24 }, (_, i) => i)
  const time = hours.map((i) => new Date(Date.UTC(2026, 4, 12) + i * 3_600_000).toISOString().slice(0, 13) + ':00')
  return {
    timezone: TZ,
    current: { time: '2026-05-12T06:30', temperature_2m: 64, relative_humidity_2m: 58, precipitation: 0, wind_speed_10m: 5, weather_code: 1, is_day: 1 },
    hourly: {
      time,
      temperature_2m: hours.map((i) => 62 + Math.round(12 * Math.sin(Math.PI * Math.max(0, (i % 24) - 6) / 14))),
      precipitation_probability: hours.map(() => 5),
      precipitation: hours.map(() => 0),
      wind_speed_10m: hours.map(() => 6),
      relative_humidity_2m: hours.map(() => 55),
      weather_code: hours.map(() => 1)
    },
    daily: {
      time: Array.from({ length: 7 }, (_, d) => `2026-05-${String(12 + d).padStart(2, '0')}`),
      temperature_2m_max: [78, 80, 79, 76, 81, 83, 82],
      temperature_2m_min: [58, 60, 61, 57, 59, 62, 63],
      precipitation_probability_max: [5, 5, 10, 20, 10, 5, 5],
      precipitation_sum: [0, 0, 0, 0, 0, 0, 0],
      wind_speed_10m_max: [8, 7, 9, 10, 7, 6, 7]
    }
  }
}

// What each picture is, and what must be on screen before it is taken.
const SHOTS = [
  { name: 'today', file: '01-today', path: '/' },
  { name: 'job', file: '02-job', path: '/jobs/c-avery' },
  { name: 'quote', file: '03-quote', path: '/quotes/q-raman' },
  { name: 'schedule', file: '04-schedule', path: '/schedule' },
  { name: 'invoices', file: '05-invoices', path: '/invoices' }
]

// Words that mean the screen is not ready or went wrong. A picture with one
// of them on screen is retaken, then the run fails rather than save it.
// "no job yet" is not one of them: Today says it of a quote the customer
// approved that has no job, a row that asks the owner to make the job.
const BAD_TEXT = /could not|couldn.t|went wrong|try again|not found|loading|\bno (?!job yet\b)[a-z ]{0,30}yet\b|nothing (here|yet)|unavailable/i

async function startServer() {
  if (process.env.SHOTS_BASE_URL) return { url: process.env.SHOTS_BASE_URL.replace(/\/$/, ''), close: async () => {} }
  process.env.VITE_SUPABASE_URL = MOCK_URL
  process.env.VITE_SUPABASE_ANON_KEY = MOCK_ANON_KEY
  const { createServer } = await import('vite')
  const server = await createServer({
    configFile: path.join(ROOT, 'vite.config.js'),
    root: ROOT,
    // Its own dependency cache, so a dev server already running from this
    // checkout keeps its optimized deps.
    cacheDir: path.join(os.tmpdir(), 'fieldhorse-app-store-vite-cache'),
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: PORT, strictPort: true }
  })
  await server.listen()
  return { url: `http://127.0.0.1:${PORT}`, close: () => server.close() }
}

async function newContext(browser, size) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    isMobile: size.mobile,
    hasTouch: true,
    timezoneId: TZ,
    locale: 'en-US',
    serviceWorkers: 'block',
    reducedMotion: 'reduce'
  })
  await installMock(context, { supabaseHosts: ['qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co'], tables: TABLES })
  // Any other outside host is refused, so nothing can reach a real service.
  await context.route((u) => !['127.0.0.1', 'localhost', 'qa-mock.supabase.co', 'pnmhblvslftdzfcdezbw.supabase.co', 'api.open-meteo.com', 'api.bigdatacloud.net'].includes(u.hostname), (route) => route.abort())
  await context.route('https://api.open-meteo.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(forecast()) }))
  await context.route('https://api.bigdatacloud.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ city: 'Tulsa', locality: 'Tulsa', principalSubdivisionCode: 'US-OK', principalSubdivision: 'Oklahoma' }) }))
  await context.route('**/api/org-members-list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, caller_role: 'owner', org_id: 'org-1', members: CREW, invites: [] }) }))
  await context.addInitScript(([savedSession]) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(savedSession))
    localStorage.setItem('sb-pnmhblvslftdzfcdezbw-auth-token', JSON.stringify(savedSession))
    localStorage.setItem('fh:theme-mode', 'day')
    localStorage.setItem('fh-onboarding-seen', '1')
    localStorage.setItem('fh-pwa-install-dismissed-at', String(Date.now()))
  }, [session])
  return context
}

async function settle(page) {
  await page.locator('.fh-app').first().waitFor({ state: 'visible', timeout: 30_000 })
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
  // Wait until no busy region or skeleton is left, then let fonts and the
  // last layout pass finish.
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], .fh-skeleton, [data-loading="true"]'), null, { timeout: 20_000 }).catch(() => {})
  // A phone or an iPad draws no scrollbar; desktop Chrome would leave a gutter.
  await page.addStyleTag({ content: 'html, body, * { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; }' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1200)
}

async function visibleProblem(page) {
  const text = await page.evaluate(() => document.body.innerText)
  const m = BAD_TEXT.exec(text)
  return m ? m[0] : null
}

function pngSize(file) {
  const buf = fs.readFileSync(file)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

async function main() {
  // SHOTS_ONLY names sizes, shots or both; an unnamed kind means all of it.
  const only = (process.env.SHOTS_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean)
  const sizes = SIZES.filter((s) => !only.some((o) => SIZES.some((z) => z.name === o)) || only.includes(s.name))
  const shots = SHOTS.filter((s) => !only.some((o) => SHOTS.some((z) => z.name === o)) || only.includes(s.name))
  const server = await startServer()
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
  const problems = []
  try {
    for (const size of sizes) {
      fs.mkdirSync(path.join(OUT, size.name), { recursive: true })
      for (const shot of shots) {
        const file = path.join(OUT, size.name, `${shot.file}.png`)
        let problem = null
        for (let attempt = 1; attempt <= 2; attempt++) {
          const context = await newContext(browser, size)
          const page = await context.newPage()
          await page.clock.setFixedTime(NOW)
          await page.goto(server.url + shot.path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
          await settle(page)
          problem = await visibleProblem(page)
          if (!problem) await page.screenshot({ path: file, fullPage: false })
          await context.close()
          if (!problem) break
        }
        if (problem) {
          problems.push(`${size.name}/${shot.file}: "${problem}" on screen`)
          continue
        }
        const px = pngSize(file)
        const want = { width: size.width * size.scale, height: size.height * size.scale }
        if (px.width !== want.width || px.height !== want.height) problems.push(`${size.name}/${shot.file}: ${px.width}x${px.height}, wanted ${want.width}x${want.height}`)
        console.log(`saved ${path.relative(ROOT, file)} (${px.width}x${px.height})`)
      }
    }
  } finally {
    await browser.close()
    await server.close()
  }
  if (problems.length) {
    console.error(`\n${problems.length} picture(s) not saved or wrong:\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
