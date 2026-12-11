// Wave 2 of the 2026-12 UI and UX fixes, the design lane, part 1: the
// shared controls, contrast and the shell. Each block names the finding it
// pins. Every test runs against the mock (scripts/qa-mock.mjs).
import { expect, test, type Locator, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { contrastOf } from './helpers/contrast.ts'

const PHONE = { width: 390, height: 844 }
const MODES = ['day', 'night'] as const

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await expect(page.locator('.fh-app')).toBeVisible({ timeout: 30_000 })
}

const phoneOnly = (testInfo: { project: { name: string } }) =>
  test.skip(!testInfo.project.name.startsWith('mobile'), 'Phone layout')
const desktopOnly = (testInfo: { project: { name: string } }) =>
  test.skip(!testInfo.project.name.startsWith('desktop'), 'Desktop layout')

/**
 * Puts a row of buttons on the page, inside the signed in app (so the glass
 * theme's rules apply), on a ground of the given token. Returns the row.
 */
async function buttonRow(page: Page, ground: string, buttons: { cls: string, disabled?: boolean, armed?: boolean }[]) {
  await page.evaluate(([ground, buttons]) => {
    document.querySelector('[data-test-row]')?.remove()
    const row = document.createElement('div')
    row.setAttribute('data-test-row', '')
    row.style.cssText = `display:flex;flex-wrap:wrap;gap:12px;padding:16px;background:var(${ground})`
    for (const [i, b] of buttons.entries()) {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = `fhc-btn fhc-btn--md ${b.cls}`
      el.textContent = `Button ${i + 1}`
      el.setAttribute('data-test-button', String(i))
      if (b.disabled) el.disabled = true
      if (b.armed) el.setAttribute('data-armed', 'true')
      row.appendChild(el)
    }
    document.querySelector('#fh-main')!.prepend(row)
  }, [ground, buttons] as const)
  return page.locator('[data-test-row]')
}

// flows-ops-r1: the armed second tap on Record payment kept the copper fill
// of the glass primary rule and only changed its text to the danger ink,
// 1.64 to 1 by day and 3.23 to 1 at night, so it looked dead at the moment
// of decision.
test.describe('An armed button reads as armed (flows-ops-r1)', () => {
  for (const mode of MODES) {
    test(`Record payment's second tap reads at 4.5 to 1 in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/invoices/inv1/payment')
      await page.getByRole('textbox', { name: 'Amount' }).fill('9540')
      const record = page.locator('button.fhc-btn--primary', { hasText: 'Record $9,540.00' })
      await record.click()
      const armed = page.locator('button[data-armed="true"]', { hasText: 'Tap again to record $9,540.00' })
      await expect(armed).toBeVisible()
      expect(await contrastOf(armed, 'text')).toBeGreaterThanOrEqual(4.5)
      // A pointer resting on it keeps the armed look.
      await armed.hover()
      expect(await contrastOf(armed, 'text')).toBeGreaterThanOrEqual(4.5)
    })

    test(`every variant that can arm reads at 4.5 to 1 in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/')
      const variants = ['fhc-btn--primary', 'fhc-btn--secondary', 'fhc-btn--quiet', 'fhc-btn--destructive']
      await buttonRow(page, '--fh-plaster', variants.map((cls) => ({ cls, armed: true })))
      for (const [i, cls] of variants.entries()) {
        const button = page.locator(`[data-test-button="${i}"]`)
        expect(await contrastOf(button, 'text'), cls).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

// craft-phone-x1: on a 320 wide phone the crew and foreman dock (Crew, Jobs,
// Forecast, Schedule) went to five bare icons, because Forecast and
// Schedule stood 2 px apart in their 53 px slots, while the owner's dock
// kept its words. Every role keeps its labels now.
test.describe('The dock keeps its words on a narrow phone (craft-phone-x1)', () => {
  for (const role of ['owner', 'crew', 'foreman']) {
    for (const width of [320, 340, 352]) {
      test(`${role} at ${width} px`, async ({ context, page }, testInfo) => {
        phoneOnly(testInfo)
        await page.setViewportSize({ width, height: 568 })
        await signIn(context, { role })
        await open(page, role === 'owner' ? '/' : '/crew')
        const dock = page.locator('nav.fhs-dock')
        await expect(dock).toBeVisible()
        await expect(dock).not.toHaveClass(/is-icons-only/)
        const labels = await dock.locator('.fhs-dock__label').evaluateAll((spans) => spans.map((span) => {
          const box = span.getBoundingClientRect()
          return { text: span.textContent, left: box.left, right: box.right, width: box.width }
        }).sort((a, b) => a.left - b.left))
        expect(labels.length).toBe(5)
        const nav = await dock.boundingBox()
        for (const [i, label] of labels.entries()) {
          expect(label.width, `${label.text} shows`).toBeGreaterThan(1)
          expect(label.left).toBeGreaterThanOrEqual(nav!.x)
          expect(label.right).toBeLessThanOrEqual(nav!.x + nav!.width)
          // Closer than 6 px, two words read as one.
          if (i > 0) expect(label.left - labels[i - 1].right, `${labels[i - 1].text} and ${label.text}`).toBeGreaterThanOrEqual(6)
        }
      })
    }
  }
})

// A shift the signed in owner has running, on a job, so the header shows
// On the clock.
function runningShift() {
  const started = new Date(Date.now() - 2 * 3_600_000 - 14 * 60_000).toISOString()
  return {
    id: 'tp-running', user_id: 'qa-user-1', contact_id: 'c-job1',
    punch_in_at: started, punch_out_at: null,
    punch_in_lat: null, punch_in_lon: null, punch_in_accuracy_m: null,
    punch_out_lat: null, punch_out_lon: null, punch_out_accuracy_m: null,
    hourly_rate: null, break_minutes: 0, notes: null, flagged: false, flag_reason: null,
    approved_at: null, approved_by: null, created_at: started, updated_at: started
  }
}

// craft-wide-r1: from 1280 px the More crumb ("More > Timesheets") sits out
// of the flow beside More, and with a shift running it ran into the On the
// clock chip on 1280 to 1360 px screens, so neither could be read.
// nav-copy-14 put Customers and Reports in the bar, so with a shift
// running a long name has no room below 1440 px, and Quote builder none
// below 1600: the name steps back (More still lights) rather than run
// into the clock. Wherever it shows it is clear of it, and from 1440 px
// Timesheets shows.
test.describe('The More crumb clears the clock (craft-wide-r1)', () => {
  for (const width of [1280, 1340, 1366, 1440, 1600]) {
    test(`at ${width} px with a shift running`, async ({ context, page }, testInfo) => {
      desktopOnly(testInfo)
      await page.setViewportSize({ width, height: 800 })
      await signIn(context, { tables: { fh_time_punches: [runningShift()] } })
      for (const path of ['/timesheets', '/team', '/bid', '/settings']) {
        await open(page, path)
        const chip = page.locator('.fh-onclock')
        await expect(chip, path).toBeVisible()
        const crumb = page.locator('.fh-glass-nav__here')
        await expect(page.locator('.fh-glass-nav').getByRole('link', { name: /^More/ }), path).toHaveAttribute('aria-current', 'page')
        if (width >= 1440 && path === '/timesheets') await expect(crumb, path).toBeVisible()
        if (/is-crowded/.test(await crumb.getAttribute('class') ?? '')) {
          await expect(crumb, path).toBeHidden()
          continue
        }
        await expect(crumb, path).toBeVisible()
        const gap = await page.evaluate(() => {
          const here = document.querySelector('.fh-glass-nav__here')!
          const range = document.createRange()
          range.selectNodeContents(here)
          const end = Math.max(...Array.from(range.getClientRects(), (r) => r.right))
          return document.querySelector('.fh-onclock')!.getBoundingClientRect().left - end
        })
        expect(gap, `${path}: room between the crumb and the clock`).toBeGreaterThanOrEqual(8)
      }
    })
  }

  test('with no room left, the crumb steps back instead of running under the actions', async ({ context, page }, testInfo) => {
    desktopOnly(testInfo)
    await page.setViewportSize({ width: 1440, height: 800 })
    await signIn(context, { tables: { fh_time_punches: [runningShift()] } })
    await open(page, '/timesheets')
    await expect(page.locator('.fh-onclock')).toBeVisible()
    await expect(page.locator('.fh-glass-nav__here')).toBeVisible()
    // The chip's words forced back on, as a wider actions group would be.
    await page.addStyleTag({ content: '.fh-glass-header .fh-onclock__label { display: inline !important; }' })
    await expect(page.locator('.fh-glass-nav__here')).toHaveClass(/is-crowded/)
    await expect(page.locator('.fh-glass-nav__here')).toBeHidden()
  })
})

// How a control and its first children are painted: what a pressed style
// would change.
async function paintOf(control: Locator) {
  return control.evaluate((el) => [el, ...Array.from(el.querySelectorAll('*'))].slice(0, 12).map((node) => {
    const look = getComputedStyle(node)
    const before = getComputedStyle(node, '::before')
    const after = getComputedStyle(node, '::after')
    return [look.backgroundColor, look.backgroundImage, look.transform, look.opacity, look.filter, look.boxShadow, look.color,
      before.backgroundColor, before.opacity, after.backgroundColor, after.opacity].join('|')
  }).join(' / '))
}

// native-feel-7: with :active forced, nothing changed on the dock tab, the
// Jobs tabs and chips, a customer row, the Schedule day and view switch, the
// job's Back, its section tabs and Add task, so a touch gave no sign that
// it landed. They share one pressed wash now. The review then found the
// rest of the finding's list still unchanged when pressed: Today's
// shortcuts and Quick guides, Workspace Sign out, the customer page's
// address link, Call, Email and Back, a customer row's Call link and the
// invoice's job link. The wash now reaches every link and button in the
// app that has no pressed look of its own.
test.describe('A touch shows where it landed (native-feel-7)', () => {
  const controls: Record<string, [string, string][]> = {
    '/': [
      ['.fhs-dock__item:not(.is-active)', 'dock tab'],
      ['.fh-today-actions__items > button', "Today's Capture update"],
      ['.fh-today-actions__items > a', "Today's shortcut link"],
      ['.fh-today-actions__heading > a', 'Quick guides']
    ],
    '/jobs': [['.fhjl-tab:not([aria-selected="true"])', 'Jobs filter tab'], ['.fhjl-chip', 'Jobs chip']],
    '/clients': [['.fh-customer-row', 'customer row'], ['#fh-main a[href^="tel:"]', "a customer row's Call link"]],
    '/clients/cl-1': [
      ['.fh-client-directions', 'the address link'],
      ['.fh-client-detail__hero a[href^="tel:"]', 'Call'],
      ['.fh-client-detail__hero a[href^="mailto:"]', 'Email'],
      ['button[aria-label="Back to customers"]', 'Back to customers']
    ],
    '/invoices/inv1': [['a.fhinv-hero__job', "the invoice's job link"]],
    '/workspace': [['.fhws-signout', 'Sign out']],
    '/schedule': [['.dispatch-day', 'Schedule day'], ['.dispatch-state__opt:not(.is-on)', 'view switch']],
    '/jobs/c-job1': [['.fh-job-back', "the job's Back"], ['.fh-job-sections__link:not(.is-active)', 'job section tab'], ['.fh-work-link', 'Add task']]
  }
  for (const [path, list] of Object.entries(controls)) {
    test(`pressed on ${path}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context)
      await open(page, path)
      const cdp = await context.newCDPSession(page)
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      for (const [selector, what] of list) {
        const control = page.locator(selector).first()
        await expect(control, what).toBeVisible()
        await control.evaluate((el) => el.setAttribute('data-press-probe', ''))
        const resting = await paintOf(control)
        const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-press-probe]' })
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
        await page.waitForTimeout(150)
        const pressed = await paintOf(control)
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
        await control.evaluate((el) => el.removeAttribute('data-press-probe'))
        expect(pressed, `${what} looks pressed`).not.toBe(resting)
      }
    })
  }
})

// How much of the focused control a person can see: 9 points across its
// box, each one showing the control itself, not what covers it.
async function focusShows(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return null
    const box = el.getBoundingClientRect()
    let seen = 0
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) {
      const x = box.left + box.width * fx
      const y = box.top + box.height * fy
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
      const hit = document.elementFromPoint(x, y)
      if (hit && (hit === el || el.contains(hit) || hit.contains(el))) seen++
    }
    const name = (el.getAttribute('aria-label') || el.innerText || el.id || el.tagName).trim().slice(0, 40)
    return { name, top: Math.round(box.top), seen }
  })
}

// a11y-x1: on desktop Settings the sticky section bar stuck 12 px from the
// top, under the 76 px app header, so its section links were hidden when
// they took focus, and Shift+Tab landed on fields hidden under the bar.
test.describe('Settings keeps focus clear of the header and the bar (a11y-x1)', () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
    for (const section of ['documents', 'business']) {
      test(`${section} at ${viewport.width}x${viewport.height}`, async ({ context, page }, testInfo) => {
        desktopOnly(testInfo)
        await page.setViewportSize(viewport)
        await signIn(context)
        await open(page, `/settings?section=${section}`)
        await expect(page.locator('.fh-settings-tools')).toBeVisible()
        for (let i = 0; i < 40; i++) await page.keyboard.press('Tab')
        // The bar sits below the header.
        const header = await page.locator('.fh-glass-header').boundingBox()
        const bar = await page.locator('.fh-settings-tools').boundingBox()
        expect(bar!.y).toBeGreaterThanOrEqual(header!.y + header!.height)
        const hidden: string[] = []
        for (let i = 0; i < 45; i++) {
          await page.keyboard.press('Shift+Tab')
          const stop = await focusShows(page)
          if (stop && stop.seen === 0) hidden.push(`${stop.name} at ${stop.top}`)
        }
        expect(hidden).toEqual([])
      })
    }
  }
})

// The contrast of two opaque CSS colours, "rgb(r, g, b)".
function ratio(a: string, b: string) {
  const lum = (css: string) => {
    const [r, g, bl] = (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number)
    return [r, g, bl].map((v) => {
      const s = v / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  }
  const [x, y] = [lum(a), lum(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** A token's colour as the page resolves it. */
function tokenColour(page: Page, token: string) {
  return page.evaluate((token) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = `var(${token})`
    document.querySelector('#fh-main')!.appendChild(probe)
    const colour = getComputedStyle(probe).backgroundColor
    probe.remove()
    return colour
  }, token)
}

/** A button's fill, and the colour of its 1 px inset edge (null without one). */
function buttonLook(button: Locator) {
  return button.evaluate((el) => {
    const look = getComputedStyle(el)
    const edge = /^(rgba?\([^)]*\)) 0px 0px 0px 1px inset$/.exec(look.boxShadow.trim())?.[1] ?? null
    return { fill: look.backgroundColor, edge, shadow: look.boxShadow }
  })
}

// craft-phone-19: the glass theme filled every disabled button with the
// tray colour, so on a tray panel one melted into it. Capture had a scoped
// fix; every tray now gets it from the shared rule.
test.describe('A disabled button keeps its shape on a tray (craft-phone-19)', () => {
  for (const mode of MODES) {
    test(`in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/')
      await buttonRow(page, '--fh-tray', [
        { cls: 'fhc-btn--primary', disabled: true },
        { cls: 'fhc-btn--secondary', disabled: true },
        { cls: 'fhc-btn--destructive', disabled: true },
        { cls: 'fhc-btn--quiet', disabled: true }
      ])
      const paper = await tokenColour(page, '--fh-paper')
      const edge = await tokenColour(page, '--fh-edge')
      const tray = await tokenColour(page, '--fh-tray')
      for (const i of [0, 1, 2]) {
        const look = await buttonLook(page.locator(`[data-test-button="${i}"]`))
        expect(look.fill, `button ${i + 1} fill`).toBe(paper)
        expect(look.fill).not.toBe(tray)
        expect(look.edge, `button ${i + 1} edge`).toBe(edge)
      }
      // A quiet button stays bare when disabled: no tray fill, no edge.
      const quiet = await buttonLook(page.locator('[data-test-button="3"]'))
      expect(quiet.fill).toBe('rgba(0, 0, 0, 0)')
      expect(quiet.shadow).toBe('none')
    })
  }
})

// craft-phone-25: the secondary button's edge was --fh-edge, 1.5 to 1 on
// paper by day, so Money patched two of them locally. The shared Button
// draws an edge at 3 to 1 or more now, in Day and Night, on any ground.
test.describe('A secondary button has an edge you can see (craft-phone-25)', () => {
  for (const mode of MODES) {
    test(`in ${mode}`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : { width: 1440, height: 900 })
      await signIn(context, { mode })
      await open(page, '/')
      for (const ground of ['--fh-plaster', '--fh-paper', '--fh-tray']) {
        await buttonRow(page, ground, [{ cls: 'fhc-btn--secondary' }])
        const look = await buttonLook(page.locator('[data-test-button="0"]'))
        const behind = await tokenColour(page, ground)
        expect(look.edge, `edge on ${ground}`).not.toBeNull()
        expect(ratio(look.edge!, look.fill), `edge against its fill on ${ground}`).toBeGreaterThanOrEqual(3)
        expect(ratio(look.edge!, behind), `edge against ${ground}`).toBeGreaterThanOrEqual(3)
      }
      // Money's own secondary buttons, with their local patch gone.
      await open(page, '/invoices')
      const link = page.locator('.fhm-head__link, .fhmd-toolbar__link').first()
      await expect(link).toBeVisible()
      const money = await buttonLook(link)
      expect(ratio(money.edge!, money.fill)).toBeGreaterThanOrEqual(3)
    })
  }
})

function reminderSwitch(page: Page) {
  return page.getByRole('switch', { name: 'Set a reminder when a quote is sent' })
}

/** Waits until the control and every box around it are fully opaque (a screen fades in as it arrives). */
async function opaque(control: Locator) {
  await expect.poll(() => control.evaluate((el) => {
    let opacity = 1
    for (let node: Element | null = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
    return opacity
  })).toBe(1)
}

/** A switch's track and thumb fills, once its colours stop moving. */
function switchLook(control: Locator) {
  return control.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))
    const thumb = el.querySelector('[data-slot="switch-thumb"]')!
    return { track: getComputedStyle(el).backgroundColor, edge: getComputedStyle(el).borderTopColor, thumb: getComputedStyle(thumb).backgroundColor, state: el.getAttribute('data-state') }
  })
}

// a11y-r2: an off switch was a #DEDEDE track on the #F5F5F5 row, 1.23 to
// 1, and an on switch at night was copper on dark at 2.45 to 1. Both
// states now draw an edge at 3 to 1 against the row, and the thumb stands
// out from its track, in Day and Night.
test.describe('A switch can be found in either state (a11y-r2)', () => {
  for (const mode of MODES) {
    test(`Settings reminder switch in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      await open(page, '/settings?section=preferences')
      const control = reminderSwitch(page)
      await expect(control).toBeVisible()
      await opaque(control)
      for (const step of [0, 1]) {
        if (step) await control.click()
        const look = await switchLook(control)
        // Its outline against the row: the edge, or the fill where it is stronger.
        const row = await control.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor)
        const outline = Math.max(await contrastOf(control, 'border'), ratio(look.track, row))
        expect(outline, `outline against the row, ${look.state}`).toBeGreaterThanOrEqual(3)
        expect(ratio(look.thumb, look.track), `thumb on track, ${look.state}`).toBeGreaterThanOrEqual(3)
      }
    })
  }
})

// a11y-m6: in forced colours (Windows high contrast) the chosen Jobs tab,
// the chosen sort chip and the switch drew no chosen state at all: the
// system paints every fill alike, so the copper line and tints vanished.
test.describe('Chosen states show in forced colours (a11y-m6)', () => {
  test('Jobs tabs and sort chips', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await page.emulateMedia({ forcedColors: 'active' })
    await signIn(context)
    await open(page, '/jobs')
    const fill = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor)
    const chosenTab = page.locator('.fhjl-tab[aria-selected="true"]')
    const otherTab = page.locator('.fhjl-tab[aria-selected="false"]').first()
    await expect(chosenTab).toBeVisible()
    expect(await fill(chosenTab)).not.toBe(await fill(otherTab))
    const chosenChip = page.locator('.fhjl-chip[role="radio"][aria-checked="true"]')
    const otherChip = page.locator('.fhjl-chip[role="radio"][aria-checked="false"]').first()
    await expect(chosenChip).toBeVisible()
    expect(await fill(chosenChip)).not.toBe(await fill(otherChip))
  })

  test('the Settings switch, off and on', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await page.emulateMedia({ forcedColors: 'active' })
    await signIn(context)
    await open(page, '/settings?section=preferences')
    const control = reminderSwitch(page)
    await expect(control).toBeVisible()
    const first = await switchLook(control)
    await control.click()
    const second = await switchLook(control)
    expect(second.state).not.toBe(first.state)
    for (const look of [first, second]) expect(look.thumb, `thumb shows, ${look.state}`).not.toBe(look.track)
    expect(second.track).not.toBe(first.track)
  })
})

/**
 * How many pixels around a control change by 3 to 1 or more when it takes
 * keyboard focus: a screenshot focused and one after blur, caret hidden.
 */
async function ringPixels(page: Page, control: Locator, around: Locator = control) {
  await page.addStyleTag({ content: '* { caret-color: transparent !important; }' })
  await control.scrollIntoViewIfNeeded()
  await page.keyboard.press('Shift')
  await control.focus()
  await expect(control).toBeFocused()
  await page.waitForTimeout(250)
  const box = (await around.boundingBox())!
  const clip = { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 16 }
  const focused = (await page.screenshot({ clip })).toString('base64')
  await control.evaluate((el) => (el as HTMLElement).blur())
  await page.waitForTimeout(250)
  const resting = (await page.screenshot({ clip })).toString('base64')
  return page.evaluate(async ([a, b]) => {
    const pixels = async (src: string) => {
      const img = new Image()
      img.src = `data:image/png;base64,${src}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, img.width, img.height).data
    }
    const [x, y] = [await pixels(a), await pixels(b)]
    const lum = (d: Uint8ClampedArray, i: number) => [0, 1, 2].map((k) => {
      const s = d[i + k] / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }).reduce((sum, v, k) => sum + v * [0.2126, 0.7152, 0.0722][k], 0)
    let count = 0
    for (let i = 0; i < x.length; i += 4) {
      const [p, q] = [lum(x, i), lum(y, i)]
      if ((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05) >= 3) count++
    }
    return count
  }, [focused, resting])
}

// a11y-x2: these controls showed no visible keyboard focus: the Import
// disclosure (its ring clipped by the details box), the Settings brand
// colour picker (its input is clear), the Quote builder's margin slider,
// its scope and job type at night, and the Notes text box.
test.describe('Every control shows keyboard focus (a11y-x2)', () => {
  const cases: { what: string, path: string, control: (page: Page) => Locator, around?: (page: Page) => Locator }[] = [
    { what: 'Import disclosure', path: '/import', control: (page) => page.locator('.fh-importer-build__intake summary') },
    { what: 'brand colour picker', path: '/settings?section=documents', control: (page) => page.locator('input[type="color"]'), around: (page) => page.locator('label:has(> input[type="color"])') },
    { what: 'margin slider', path: '/bid', control: (page) => page.locator('#estimate-target-margin') },
    { what: 'quote scope', path: '/bid', control: (page) => page.getByRole('textbox', { name: 'Quote scope' }) },
    { what: 'job type', path: '/bid', control: (page) => page.locator('#estimate-job-type') },
    { what: 'Notes text box', path: '/notes', control: (page) => page.locator('.fh-build-capture__textarea') }
  ]
  for (const mode of MODES) {
    for (const c of cases) {
      test(`${c.what} in ${mode}`, async ({ context, page }, testInfo) => {
        desktopOnly(testInfo)
        await page.setViewportSize({ width: 1440, height: 900 })
        await signIn(context, { mode })
        await open(page, c.path)
        const control = c.control(page)
        await expect(control).toBeAttached()
        await opaque(c.around?.(page) ?? control)
        const changed = await ringPixels(page, control, c.around?.(page) ?? control)
        expect(changed, `${c.what}: pixels that change by 3 to 1 with focus`).toBeGreaterThanOrEqual(60)
      })
    }
  }
})

// a11y-r3: the "To" label on Compose sat in a recipient line drawn at 75
// percent opacity until a customer was picked, so it read at 3.27 to 1 by
// day and 4.21 at night.
test.describe('Compose names who it is for, readably (a11y-r3)', () => {
  for (const mode of MODES) {
    test(`the To label in ${mode}`, async ({ context, page }, testInfo) => {
      await page.setViewportSize(testInfo.project.name.startsWith('mobile') ? PHONE : { width: 1440, height: 900 })
      await signIn(context, { mode })
      await open(page, '/compose')
      const label = page.locator('.fh-compose-workspace__input span').filter({ hasText: /^To$/ })
      await expect(label).toBeVisible()
      await expect.poll(() => contrastOf(label, 'text'), { timeout: 5_000 }).toBeGreaterThanOrEqual(4.5)
    })
  }
})

/** A surface's fill against the page ground, and its corner. */
function surfaceOf(surface: Locator) {
  return surface.evaluate((el) => {
    const look = getComputedStyle(el)
    const ground = getComputedStyle(document.querySelector('.fh-app')!).backgroundColor
    return { fill: look.backgroundColor, ground, radius: parseFloat(look.borderTopLeftRadius) }
  })
}

// craft-phone-13: at night Settings' section block and Crew's Recent shifts
// were square grey patches (paper on the darker ground, radius 0) that are
// invisible by day, and the dock's fade darkened the bottom of the white
// quote preview.
test.describe('No square patches at night (craft-phone-13)', () => {
  const surfaces: { what: string, path: string, role?: string, surface: (page: Page) => Locator }[] = [
    { what: "Settings' section block", path: '/settings', surface: (page) => page.locator('.fh-settings-tools') },
    { what: 'Crew, Recent shifts', path: '/crew', role: 'crew', surface: (page) => page.locator('section[aria-label="Recent shifts"]') }
  ]
  for (const s of surfaces) {
    test(s.what, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode: 'night', role: s.role })
      await open(page, s.path)
      const surface = s.surface(page)
      await expect(surface).toBeVisible()
      const look = await surfaceOf(surface)
      // It lies on the page (no fill of its own), or it is a real card.
      const onPage = look.fill === 'rgba(0, 0, 0, 0)' || look.fill === look.ground
      expect(onPage || look.radius >= 12, `${s.what}: ${look.fill} on ${look.ground}, radius ${look.radius}`).toBe(true)
    })
  }

  // With its fill gone, Recent shifts kept the old card's 16 px of inner
  // padding, so its rows started 16 px in from the title with nothing to
  // explain the step. A ruled section on a phone starts on the title's edge.
  for (const mode of MODES) {
    for (const width of [390, 320]) {
      test(`Crew's ruled sections start on the title's edge at ${width} in ${mode}`, async ({ context, page }, testInfo) => {
        phoneOnly(testInfo)
        await page.setViewportSize({ width, height: 844 })
        await signIn(context, { mode, role: 'crew' })
        await open(page, '/crew')
        const title = page.locator('#fh-main h1').first()
        await expect(title).toBeVisible({ timeout: 30_000 })
        const sections = page.locator('[data-build-screen] :is(.fh-build-card, .fh-build-rail-card)')
        await expect(sections.first()).toBeVisible({ timeout: 30_000 })
        const titleLeft = (await title.boundingBox())!.x
        const edges = await sections.evaluateAll((list) => list
          .filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)')
          .map((el) => {
            const look = getComputedStyle(el)
            return {
              what: (el.getAttribute('aria-label') || el.querySelector('h2, h3')?.textContent || el.className).trim().slice(0, 30),
              content: el.getBoundingClientRect().left + parseFloat(look.borderLeftWidth) + parseFloat(look.paddingLeft)
            }
          }))
        expect(edges.length).toBeGreaterThan(0)
        for (const e of edges) expect(Math.abs(e.content - titleLeft), `${e.what} starts at ${e.content}, the title at ${titleLeft}`).toBeLessThanOrEqual(1)
      })
    }
  }

  test('the quote preview paper is not darkened by the dock fade', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await signIn(context, { mode: 'night' })
    await open(page, '/quotes/q-quote/preview')
    const paper = page.locator('.fh-doc-shell').first()
    await expect(paper).toBeVisible()
    for (const at of [400, 900]) {
      await page.evaluate((y) => window.scrollTo(0, y), at)
      await page.waitForTimeout(200)
      const over = await page.evaluate(() => {
        const fade = getComputedStyle(document.body, '::after')
        if (fade.content === 'none' || fade.display === 'none') return 0
        const top = innerHeight - parseFloat(fade.height)
        const sheet = document.querySelector('.fh-doc-shell')!.getBoundingClientRect()
        return Math.max(0, Math.min(sheet.bottom, innerHeight) - top)
      })
      expect(over, `px of paper under the fade at ${at}`).toBe(0)
    }
  })
})

// ---------------------------------------------------------------------------
// Part 2: the one look kit. The parts are built, documented on the
// component sheet (/design, Day and Night side by side) and measured here;
// the screens move onto them in wave 2b.
// ---------------------------------------------------------------------------

/** The component sheet's Day column. */
async function sheet(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/design', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Component sheet' })).toBeVisible({ timeout: 30_000 })
  await page.evaluate(() => document.fonts.ready)
  return page.locator('.fhc-ds__col:not(.fhc-ds__col--night)')
}

/** The sheet's Night column. */
const nightOf = (page: Page) => page.locator('.fhc-ds__col--night')

// craft-phone-10: fifteen font sizes and six weights were in use, up to
// ten sizes on one screen, and section heads came in ten styles.
test.describe('One type scale (craft-phone-10)', () => {
  const STEPS = {
    title: { size: 30, weight: 600 },
    section: { size: 20, weight: 600 },
    body: { size: 16, weight: 400 },
    label: { size: 14, weight: 600 },
    meta: { size: 13, weight: 500 },
    figure: { size: 20, weight: 600 }
  } as const

  test('six steps in three weights, in the body face, the same on a phone and a desktop', async ({ page }, testInfo) => {
    const day = await sheet(page, testInfo.project.name.startsWith('mobile') ? 390 : 1440)
    const weights = new Set<number>()
    for (const [step, want] of Object.entries(STEPS)) {
      const specimen = day.locator(`[data-type-step="${step}"]`)
      await expect(specimen, step).toBeVisible()
      const look = await specimen.evaluate((el) => {
        const css = getComputedStyle(el)
        const root = getComputedStyle(document.documentElement)
        return {
          size: parseFloat(css.fontSize),
          weight: Number(css.fontWeight),
          family: css.fontFamily,
          tracking: css.letterSpacing,
          numeric: css.fontVariantNumeric,
          token: root.getPropertyValue(`--fh-text-${el.getAttribute('data-type-step')}-size`).trim()
        }
      })
      expect(look.size, step).toBe(want.size)
      expect(look.weight, step).toBe(want.weight)
      expect(look.token, `${step} has its token`).toBe(`${want.size}px`)
      expect(look.family, step).toMatch(/^"?Manrope"?,/)
      expect(look.family, step).not.toMatch(/mono|courier|menlo|consolas/i)
      if (step === 'figure') expect(look.numeric, 'figures line up').toContain('tabular-nums')
      weights.add(look.weight)
    }
    expect([...weights].sort()).toEqual([400, 500, 600])
  })

  test('a section head is one style, with one space above and below it', async ({ page }, testInfo) => {
    const day = await sheet(page, testInfo.project.name.startsWith('mobile') ? 390 : 1440)
    const heads = day.locator('.fhc-sectionhead')
    await expect(heads).toHaveCount(3)
    const looks = await heads.evaluateAll((list) => list.map((head) => {
      const title = head.querySelector('h2, h3')!
      const css = getComputedStyle(title)
      const box = head.getBoundingClientRect()
      const before = head.previousElementSibling?.getBoundingClientRect()
      const after = head.nextElementSibling?.getBoundingClientRect()
      return {
        size: css.fontSize,
        weight: css.fontWeight,
        tracking: css.letterSpacing,
        height: box.height,
        above: before ? Math.round(box.top - before.bottom) : null,
        below: after ? Math.round(after.top - box.bottom) : null
      }
    }))
    for (const look of looks) {
      expect(look.size).toBe('20px')
      expect(look.weight).toBe('600')
      expect(look.tracking).toBe(looks[0].tracking)
      // The row is 44 tall with an action or without, so the rhythm holds.
      expect(look.height).toBe(44)
    }
    const above = looks.map((l) => l.above).filter((v) => v != null)
    const below = looks.map((l) => l.below).filter((v) => v != null)
    expect(new Set(above).size, `space above: ${above}`).toBe(1)
    expect(new Set(below).size, `space below: ${below}`).toBe(1)
  })
})

// craft-phone-5: the page title and its bar were drawn seven ways, in
// sizes 36, 30, 24 and 14, starting at x 20, 24, 60 or 96. PageHeader is
// the one way: Back at the gutter, the title (30 / 600) under it, a status
// line under the title, at most one trailing action, one left edge.
test.describe('One page header (craft-phone-5)', () => {
  /** Where the parts of the PageHeader specimen sit inside its frame. */
  async function layoutOf(frame: Locator) {
    return frame.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const head = el.querySelector('.fhc-pagehead')!
      const back = head.querySelector<HTMLElement>('.fhc-pagehead__back')
      const title = head.querySelector('h1')!
      const status = head.querySelector('.fhc-pagehead__status')
      const action = head.querySelector<HTMLElement>('.fhc-pagehead__action > *')
      const css = getComputedStyle(title)
      const rect = (node: Element | null | undefined) => node ? node.getBoundingClientRect() : null
      const range = document.createRange()
      range.selectNodeContents(title)
      const ink = range.getBoundingClientRect()
      const actionIcon = action?.classList.contains('fhc-iconbtn') ? action.querySelector('svg') : null
      return {
        gutter: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fh-page-gutter')),
        frameLeft: box.left,
        frameRight: box.right,
        back: back ? { ...back.getBoundingClientRect().toJSON(), icon: rect(back.querySelector('svg'))!.toJSON(), label: back.getAttribute('aria-label') } : null,
        title: { left: ink.left, top: ink.top, size: css.fontSize, weight: css.fontWeight, tracking: css.letterSpacing },
        status: status ? rect(status)!.toJSON() : null,
        action: action ? { ...rect(action)!.toJSON(), iconRight: actionIcon ? actionIcon.getBoundingClientRect().right : null } : null,
        h1s: head.querySelectorAll('h1').length
      }
    })
  }

  for (const width of [390, 1440]) {
    test(`Back at the gutter, the title under it, one action, at ${width} px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name.startsWith('mobile') && width > 900, 'The desktop width runs on the desktop')
      test.skip(testInfo.project.name.startsWith('desktop') && width < 900, 'The phone width runs on the phone')
      const day = await sheet(page, width)
      const gutter = width < 900 ? 20 : 28

      const record = await layoutOf(day.locator('[data-pagehead="record"]'))
      expect(record.gutter).toBe(gutter)
      expect(record.h1s).toBe(1)
      expect(record.back, 'a record has Back').not.toBeNull()
      expect(record.back!.label).toBe('Back')
      expect(record.back!.width).toBe(44)
      expect(record.back!.height).toBe(44)
      // One left edge: Back's chevron box and the title both start on the gutter.
      expect(Math.round(record.back!.icon.left - record.frameLeft)).toBe(gutter)
      expect(Math.round(record.title.left - record.frameLeft)).toBeLessThanOrEqual(gutter + 2)
      expect(Math.round(record.title.left - record.frameLeft)).toBeGreaterThanOrEqual(gutter)
      // The title sits under Back, in the title step.
      expect(record.title.top).toBeGreaterThanOrEqual(record.back!.bottom)
      expect(record.title.size).toBe('30px')
      expect(record.title.weight).toBe('600')
      expect(record.title.tracking).toBe('-1.05px')
      // The status line sits under the title.
      expect(record.status).not.toBeNull()
      expect(record.status!.top).toBeGreaterThan(record.title.top)
      // The one action, an icon button, ends its icon on the right gutter.
      expect(record.action).not.toBeNull()
      expect(Math.round(record.frameRight - record.action!.iconRight!)).toBe(gutter)

      const root = await layoutOf(day.locator('[data-pagehead="root"]'))
      expect(root.back, 'a dock root has no Back').toBeNull()
      expect(Math.round(root.title.left - root.frameLeft)).toBeLessThanOrEqual(gutter + 2)
      expect(Math.round(root.title.left - root.frameLeft)).toBeGreaterThanOrEqual(gutter)
      expect(root.title.size).toBe('30px')
      // A filled create button ends on the right gutter.
      expect(Math.round(root.frameRight - root.action!.right)).toBe(gutter)
      expect(root.action!.height).toBeGreaterThanOrEqual(44)
    })
  }

  // Inside the shell on a phone, Back lives in the app bar, its chevron on
  // the same gutter (native-feel-10, wave 2b): the page draws none.
  test('Compose on a phone wears it', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/compose')
    const head = page.locator('#fh-main .fhc-pagehead')
    await expect(head).toBeVisible()
    await expect(head.getByRole('heading', { level: 1, name: 'Compose' })).toBeVisible()
    await expect(head.locator('.fhc-pagehead__back')).toHaveCount(0)
    const look = await head.evaluate((el) => {
      const title = el.querySelector('h1')!
      const range = document.createRange()
      range.selectNodeContents(title)
      return {
        titleLeft: range.getBoundingClientRect().left,
        size: getComputedStyle(title).fontSize,
        icon: document.querySelector('.fh-app-header [data-app-bar-back] svg')!.getBoundingClientRect().left,
        back: document.querySelector('.fh-app-header [data-app-bar-back]')!.getBoundingClientRect().width
      }
    })
    expect(look.size).toBe('30px')
    expect(Math.round(look.icon)).toBe(20)
    expect(Math.round(look.titleLeft)).toBeGreaterThanOrEqual(20)
    expect(Math.round(look.titleLeft)).toBeLessThanOrEqual(22)
    expect(look.back).toBe(44)
  })

  // The shared page title (page-system.css) drew 24 px under 900 px wide,
  // so Settings, Team and Timesheets read smaller than every rebuilt screen.
  for (const [path, selector] of [['/settings', '#fh-main h1'], ['/team', '.fh-build-title']] as const) {
    test(`${path}'s title is 30 px on a phone too`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context)
      await open(page, path)
      const title = page.locator(selector).first()
      await expect(title).toBeVisible({ timeout: 30_000 })
      expect(await title.evaluate((el) => getComputedStyle(el).fontSize)).toBe('30px')
    })
  }
})

// craft-phone-8: the chosen option was drawn seven ways (a filled copper
// button, a copper underline, an ink underline, a copper chip, a copper
// tint, an old gold tint and a grey fill). Two patterns are left: Tabs, an
// underline bar for the views of one list or record, and Segmented, one
// pill control for two to four modes or sorts.
test.describe('Two ways to show a choice (craft-phone-8)', () => {
  const columns = { day: (page: Page) => page.locator('.fhc-ds__col:not(.fhc-ds__col--night)'), night: nightOf }

  for (const mode of MODES) {
    test(`Tabs: a copper underline and words that read, in ${mode}`, async ({ page }, testInfo) => {
      await sheet(page, testInfo.project.name.startsWith('mobile') ? 390 : 1440)
      const bar = columns[mode](page).locator('[data-kit="tabs"]')
      const tabs = bar.getByRole('tab')
      await expect(tabs).toHaveCount(3)
      await expect(bar.getByRole('tablist', { name: 'Jobs views' })).toBeVisible()
      const look = await bar.evaluate((el) => {
        const frame = el.getBoundingClientRect()
        const ground = getComputedStyle(el.querySelector('.fhc-tabs')!.parentElement!).backgroundColor
        const gutter = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fh-page-gutter'))
        const tabs = [...el.querySelectorAll('[role="tab"]')].map((tab) => {
          const label = tab.querySelector('.fhc-tab__label')!
          const line = getComputedStyle(label, '::after')
          const range = document.createRange()
          range.selectNodeContents(label)
          return {
            selected: tab.getAttribute('aria-selected'),
            box: tab.getBoundingClientRect().toJSON(),
            words: range.getBoundingClientRect().left,
            ink: getComputedStyle(tab).color,
            size: getComputedStyle(tab).fontSize,
            weight: getComputedStyle(tab).fontWeight,
            line: line.backgroundColor,
            lineHeight: parseFloat(line.height)
          }
        })
        return { tabs, ground, gutter, frameLeft: frame.left }
      })
      const chosen = look.tabs.filter((t) => t.selected === 'true')
      expect(chosen).toHaveLength(1)
      expect(chosen[0].lineHeight, 'a 2 px underline').toBe(2)
      expect(ratio(chosen[0].line, look.ground), 'the underline against the page').toBeGreaterThanOrEqual(3)
      for (const tab of look.tabs) {
        expect(ratio(tab.ink, look.ground), 'the words').toBeGreaterThanOrEqual(4.5)
        expect(tab.box.height).toBeGreaterThanOrEqual(44)
        expect(tab.box.width).toBeGreaterThanOrEqual(44)
        // One step of the type scale: the label step.
        expect(tab.size).toBe('14px')
        expect(tab.weight).toBe('600')
        if (tab.selected !== 'true') expect(tab.line, 'only the chosen tab is underlined').toBe('rgba(0, 0, 0, 0)')
      }
      // The first tab's words start on the page's left edge.
      expect(Math.round(look.tabs[0].words - look.frameLeft - look.gutter)).toBeLessThanOrEqual(1)
      expect(Math.round(look.tabs[0].words - look.frameLeft - look.gutter)).toBeGreaterThanOrEqual(-1)
    })

    test(`Segmented: a paper thumb with an edge, and words that read, in ${mode}`, async ({ page }, testInfo) => {
      await sheet(page, testInfo.project.name.startsWith('mobile') ? 390 : 1440)
      const group = columns[mode](page).getByRole('radiogroup', { name: 'Calendar view' })
      await expect(group.getByRole('radio')).toHaveCount(3)
      const look = await group.evaluate((el) => {
        const track = getComputedStyle(el).backgroundColor
        return {
          track,
          height: el.getBoundingClientRect().height,
          options: [...el.querySelectorAll('[role="radio"]')].map((opt) => {
            const thumb = getComputedStyle(opt, '::before')
            const edge = /(rgba?\([^)]*\)) 0px 0px 0px 1px inset/.exec(thumb.boxShadow)?.[1] ?? null
            return {
              checked: opt.getAttribute('aria-checked'),
              ink: getComputedStyle(opt).color,
              fill: thumb.backgroundColor,
              edge,
              box: opt.getBoundingClientRect().toJSON(),
              tabIndex: (opt as HTMLElement).tabIndex
            }
          })
        }
      })
      expect(look.height).toBe(44)
      const checked = look.options.filter((o) => o.checked === 'true')
      expect(checked).toHaveLength(1)
      expect(checked[0].edge, 'the thumb has an edge').not.toBeNull()
      expect(ratio(checked[0].edge!, look.track), 'the thumb edge against the track').toBeGreaterThanOrEqual(3)
      expect(ratio(checked[0].ink, checked[0].fill), 'the chosen words on the thumb').toBeGreaterThanOrEqual(4.5)
      for (const opt of look.options) {
        expect(opt.box.height).toBe(44)
        expect(opt.box.width).toBeGreaterThanOrEqual(44)
        if (opt.checked !== 'true') {
          expect(ratio(opt.ink, look.track), 'the other words on the track').toBeGreaterThanOrEqual(4.5)
          expect(opt.fill).toBe('rgba(0, 0, 0, 0)')
        }
      }
      // One stop for the Tab key: the chosen option.
      expect(look.options.map((o) => o.tabIndex)).toEqual(look.options.map((o) => (o.checked === 'true' ? 0 : -1)))
    })
  }

  test('Tabs: arrows, Home and End move the choice', async ({ page }, testInfo) => {
    phoneOnly(testInfo)
    const day = await sheet(page)
    const bar = day.getByRole('tablist', { name: 'Jobs views' })
    const tabs = bar.getByRole('tab')
    await tabs.nth(0).click()
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.nth(1)).toBeFocused()
    await expect(day.locator('[data-kit="tabs"] [role="tabpanel"]')).toHaveAttribute('aria-labelledby', (await tabs.nth(1).getAttribute('id'))!)
    await page.keyboard.press('End')
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.nth(0)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Home')
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
    expect(await tabs.evaluateAll((list) => list.map((t) => (t as HTMLElement).tabIndex))).toEqual([0, -1, -1])
  })

  test('Segmented: arrows move the choice and keep focus on it', async ({ page }, testInfo) => {
    phoneOnly(testInfo)
    const day = await sheet(page)
    const group = day.getByRole('radiogroup', { name: 'Calendar view' })
    const radios = group.getByRole('radio')
    await radios.nth(1).click()
    await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(radios.nth(2)).toHaveAttribute('aria-checked', 'true')
    await expect(radios.nth(2)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(radios.nth(2)).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Home')
    await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'true')
  })

  // Both kinds of tab and every segment take the shared pressed wash
  // (native-feel-7) at touch down, so a touch shows where it landed.
  test('a touch shows on a tab of either kind and on a segment', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    const day = await sheet(page)
    const cdp = await context.newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const controls: [Locator, string][] = [
      [day.locator('[data-kit="tabs"] [role="tab"][aria-selected="false"]').first(), 'a tab'],
      [day.locator('[data-kit="tabs-links"] a:not([aria-current])').first(), 'a tab that is a link'],
      [day.getByRole('radiogroup', { name: 'Calendar view' }).locator('[aria-checked="false"]').first(), 'a segment']
    ]
    for (const [control, what] of controls) {
      await expect(control, what).toBeVisible()
      await control.evaluate((el) => el.setAttribute('data-press-probe', ''))
      const resting = await paintOf(control)
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-press-probe]' })
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
      await page.waitForTimeout(150)
      const pressed = await paintOf(control)
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
      await control.evaluate((el) => el.removeAttribute('data-press-probe'))
      expect(pressed, `${what} looks pressed`).not.toBe(resting)
    }
  })

  test('both show the choice in forced colours', async ({ page }, testInfo) => {
    phoneOnly(testInfo)
    await page.emulateMedia({ forcedColors: 'active' })
    const day = await sheet(page)
    const fill = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor)
    const tabs = day.locator('[data-kit="tabs"] [role="tab"]')
    expect(await fill(tabs.and(day.locator('[aria-selected="true"]')))).not.toBe(await fill(tabs.and(day.locator('[aria-selected="false"]')).first()))
    const links = day.locator('[data-kit="tabs-links"] a')
    expect(await fill(links.and(day.locator('[aria-current="page"]')))).not.toBe(await fill(links.and(day.locator(':not([aria-current])')).first()))
    const radios = day.getByRole('radiogroup', { name: 'Calendar view' }).getByRole('radio')
    expect(await fill(radios.and(day.locator('[aria-checked="true"]')))).not.toBe(await fill(radios.and(day.locator('[aria-checked="false"]')).first()))
  })
})

// craft-phone-r1 (a wave 1 regression): once the chips had colour, one
// status wore different colours on different lists. Sent was blue on Jobs
// and plain on Quotes, Money and the invoice; Changes requested was red on
// Jobs and blue on Quotes; Inbox and Search coloured record kinds (Job,
// Quote) as if they were statuses. One table (src/lib/statusTone.ts) now
// gives every status its tone, and a record kind is always plain.
test.describe('One status wears one colour everywhere (craft-phone-r1)', () => {
  /** The tone class and the colours of the chip reading `word` on the screen. */
  async function chipOn(page: Page, path: string, word: string, within = '#fh-main') {
    await open(page, path)
    const chip = page.locator(`${within} .fhc-chip`).filter({ hasText: new RegExp(`^${word}$`) }).first()
    await expect(chip, `${word} on ${path}`).toBeVisible({ timeout: 30_000 })
    return chip.evaluate((el) => ({
      tone: [...el.classList].find((c) => c.startsWith('fhc-chip--')),
      fill: getComputedStyle(el).backgroundColor,
      ink: getComputedStyle(el).color
    }))
  }

  for (const mode of MODES) {
    test(`Sent and Changes requested look the same on every list in ${mode}`, async ({ context, page }, testInfo) => {
      phoneOnly(testInfo)
      await page.setViewportSize(PHONE)
      await signIn(context, { mode })
      const sent = [
        await chipOn(page, '/jobs', 'Sent'),
        await chipOn(page, '/quotes', 'Sent'),
        await chipOn(page, '/invoices?panel=invoices', 'Sent'),
        await chipOn(page, '/invoices/inv1', 'Sent')
      ]
      for (const look of sent) expect(look, 'Sent waits on the customer: blue').toEqual({ ...sent[0], tone: 'fhc-chip--info' })
      const asked = [await chipOn(page, '/jobs', 'Changes requested'), await chipOn(page, '/quotes', 'Changes requested')]
      expect(asked[1]).toEqual(asked[0])
    })
  }

  test('Inbox draws a record kind plain', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    const row = (name: string, record: string, stage: string | null) => ({
      conversation_id: `conv-${name}`, client_id: `cl-${name}`, client_name: name, org_id: 'org-1', company_name: null,
      last_channel: 'sms', unread_count: 0, pending_drafts: 0, held_messages: 0, starred: false, status: 'open',
      snoozed_until: null, email: null, phone: '555-0142', last_preview: 'Hello', last_message_at: '2026-10-10T13:14:00Z',
      latest_record: record, latest_record_id: `${record}-${name}`, latest_stage: stage
    })
    await signIn(context, {
      tables: {
        fh_org_settings: [{ engine_enabled: true }],
        fh_v_inbox: [row('Avery Lund', 'quote', null), row('Brook Hale', 'job', 'job'), row('Cass Ortiz', 'lead', null), row('Dana Fyfe', 'invoice', null)]
      }
    })
    await open(page, '/inbox')
    for (const kind of ['Quote', 'Job', 'Lead', 'Invoice']) {
      const chip = page.locator('#fh-main .fhc-chip').filter({ hasText: new RegExp(`^${kind}$`) }).first()
      await expect(chip, kind).toBeVisible({ timeout: 30_000 })
      await expect(chip, kind).toHaveClass(/fhc-chip--neutral/)
    }
  })

  test('Search draws a job plain and a sent quote blue', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/search')
    await page.getByRole('searchbox').fill('Plumbing')
    const job = page.locator('#fh-main .fhc-chip').filter({ hasText: /^Job$/ }).first()
    await expect(job).toBeVisible({ timeout: 30_000 })
    await expect(job).toHaveClass(/fhc-chip--neutral/)
    await page.getByRole('searchbox').fill('Parking')
    const quote = page.locator('#fh-main .fhc-chip').filter({ hasText: /^Sent$/ }).first()
    await expect(quote).toBeVisible({ timeout: 30_000 })
    await expect(quote).toHaveClass(/fhc-chip--info/)
  })
})

// craft-phone-15: the same control had different corners and heights from
// screen to screen: filled primaries 44, 48 and 56 tall at radii 8, 10, 12
// and 14 with 14, 16 or 20 px words; fields at radii 8, 10 and 12; cards at
// 8, 10, 12 and 14. Tokens now hold one control radius, one card radius,
// round chips, and two heights: 44 for a button or a field, 52 for the
// primary in a bottom bar. Button and Field read them.
test.describe('One radius and two heights for controls (craft-phone-15)', () => {
  type Box = { cls: string, text: string, height: number, radius: number, size: string }
  const boxes = (scope: Locator, selector: string) => scope.locator(selector).evaluateAll((list) => list
    .filter((el) => el.getBoundingClientRect().width > 0)
    .map((el) => ({
      cls: String((el as HTMLElement).className),
      text: (el.textContent ?? '').trim().slice(0, 30),
      height: Math.round(el.getBoundingClientRect().height),
      radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
      size: getComputedStyle(el).fontSize
    })))

  test('the tokens, and the sheet built on them', async ({ page }, testInfo) => {
    const day = await sheet(page, testInfo.project.name.startsWith('mobile') ? 390 : 1440)
    const tokens = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      return ['--fh-r-control', '--fh-r-card', '--fh-r-pill', '--fh-control-height', '--fh-control-height-bar'].map((t) => root.getPropertyValue(t).trim())
    })
    expect(tokens).toEqual(['12px', '12px', '999px', '44px', '52px'])
    const one = (b: Box) => !/fhc-ds__grow/.test(b.cls) && b.text.length < 26
    for (const b of (await boxes(day, '.fhc-btn--md')).filter(one)) {
      expect(b.height, `${b.text} is 44`).toBe(44)
      expect(b.radius, b.text).toBe(12)
      expect(b.size, b.text).toBe('16px')
    }
    for (const b of (await boxes(day, '.fhc-btn--lg')).filter(one)) {
      expect(b.height, `${b.text} is 52`).toBe(52)
      expect(b.radius, b.text).toBe(12)
      expect(b.size, b.text).toBe('16px')
    }
    for (const b of await boxes(day, '.fhc-btn--mini')) {
      expect(b.height, b.text).toBe(36)
      expect(b.radius, b.text).toBe(12)
    }
    for (const b of await boxes(day, '.fhc-field__control:not(.fhc-field__control--multiline)')) {
      expect(b.height, 'a field is as tall as a button').toBe(44)
      expect(b.radius).toBe(12)
    }
    for (const b of await boxes(day, '.fhc-chip')) expect(b.radius, `${b.text} is round`).toBeGreaterThanOrEqual(b.height / 2)
  })

  test('a lead, Tasks and Capture use them', async ({ context, page }, testInfo) => {
    phoneOnly(testInfo)
    await page.setViewportSize(PHONE)
    await signIn(context)
    await open(page, '/leads/l-lead1')
    const main = page.locator('#fh-main')
    await expect(main.locator('.fhl-actions .fhc-btn--lg').first()).toBeVisible({ timeout: 30_000 })
    for (const b of await boxes(main, '.fhl-actions .fhc-btn--lg')) {
      expect(b.height, b.text).toBe(52)
      expect(b.radius, b.text).toBe(12)
      expect(b.size, b.text).toBe('16px')
    }
    for (const b of await boxes(main, '.fhc-field__control:not(.fhc-field__control--multiline)')) expect(b.height).toBe(44)

    await open(page, '/tasks')
    const add = page.locator('#fh-main').getByRole('button', { name: 'New task' })
    await expect(add).toBeVisible({ timeout: 30_000 })
    // Read once the screen has settled (it draws its header twice as it loads).
    await expect.poll(() => add.evaluate((el) => [el.getBoundingClientRect().height, getComputedStyle(el).borderTopLeftRadius])).toEqual([44, '12px'])

    await open(page, '/capture')
    const panel = page.locator('.fh-capture__panel').first()
    await expect(panel).toBeVisible({ timeout: 30_000 })
    expect(await panel.evaluate((el) => getComputedStyle(el).borderTopLeftRadius), 'a card at the card radius').toBe('12px')
    const file = page.getByRole('button', { name: 'File it' })
    expect(await file.evaluate((el) => [Math.round(el.getBoundingClientRect().height), getComputedStyle(el).borderTopLeftRadius])).toEqual([52, '12px'])
  })

  // Public quotes keep their own composition (docs/design/page-patterns.md).
  // When the kit's lg button went to 16 px words, the customer's Approve
  // button kept the page's own 56 px height but lost its 20 px words and
  // its 14 px corners: neither its own look nor the kit's.
  test("the customer's quote page keeps its own big buttons", async ({ context, page }) => {
    await page.setViewportSize(PHONE)
    await context.route((url) => url.pathname.startsWith('/api/'), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }))
    await context.route(/supabase\.co/, (route) => route.abort())
    await context.route((url) => url.pathname === '/api/public-link' && url.searchParams.get('token') === 't1', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        kind: 'proposal',
        contact: {
          id: 'c-portal', name: 'Rosa Delgado', address: '18 Lantern Way', phone: '555 0101', email: 'rosa@example.com',
          job_title: 'Patio pour', stage: 'quote', proposal_status: 'sent', amount: 9400,
          created_at: '2026-10-01T12:00:00.000Z', quote_sent_at: '2026-10-02T12:00:00.000Z', terms_text: ''
        },
        company: {
          name: 'Brightline Concrete', phone: '555 0100', email: 'office@brightline.example', insured_text: 'Licensed and insured',
          license_number: '', logo_url: null, estimate_template: 'fieldhorse', payment_link: ''
        },
        items: [{ id: 'i1', section: 'Concrete', description: '4 in slab, broom finish', qty: 1, rate: 9400, amount: 9400, is_optional: false, is_excluded: false, sort_order: 1 }],
        payments: [], changeOrders: [], insurance: null, invoices: [], photos: []
      })
    }))
    await page.goto('/p/t1', { waitUntil: 'domcontentloaded' })
    const approve = page.getByRole('button', { name: 'Approve this quote' })
    await expect(approve).toBeVisible({ timeout: 30_000 })
    const look = await approve.evaluate((el) => {
      const s = getComputedStyle(el)
      return { height: el.getBoundingClientRect().height, radius: s.borderTopLeftRadius, size: s.fontSize, line: s.lineHeight }
    })
    expect(look.height).toBeGreaterThanOrEqual(56)
    expect(look.radius).toBe('14px')
    expect(look.size).toBe('20px')
    expect(look.line).toBe('24px')
  })
})
