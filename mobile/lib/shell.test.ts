import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_API_BASE } from './apiBase'
import {
  APP_BOUND_DOMAINS_MAX,
  CLEAR_BOOT_PAINT,
  SHELL_FEATURES,
  SPLASH_AFTER_LOAD_MS,
  SPLASH_GUARD_MS,
  WEB_VIEW_BEHAVIOR,
  appBoundDomains,
  bootstrapScript,
  deliverScript,
  limitsToAppBoundDomains,
  notificationPath,
  pageInsets,
  pageTextScale,
  parseWebMessage,
  routeNavigation,
  safeFileName,
  shareContent,
  statusBarStyle,
  textZoomFor,
} from './shell'

// The phone app shows the live web app in a WebView and adds the native
// pieces: push, the share sheet, the system browser for other sites and the
// phone, mail and maps apps for their links. These are its pure decisions.

const APP = 'https://animated-kheer-db7c2c.netlify.app'

describe('routeNavigation', () => {
  it('keeps the web app itself in the WebView', () => {
    expect(routeNavigation(`${APP}/jobs/abc`, APP)).toBe('app')
    expect(routeNavigation(`${APP}/p/tok123`, APP)).toBe('app')
    expect(routeNavigation('about:blank', APP)).toBe('app')
    expect(routeNavigation('blob:https://animated-kheer-db7c2c.netlify.app/9f2c', APP)).toBe('app')
  })

  it('opens other web sites in the in-app browser, never inside the app frame', () => {
    expect(routeNavigation('https://stripe.com/pay/x', APP)).toBe('browser')
    expect(routeNavigation('https://abc.supabase.co/storage/v1/object/sign/job-files/a.pdf?token=1', APP)).toBe('browser')
    expect(routeNavigation('http://animated-kheer-db7c2c.netlify.app.evil.example/', APP)).toBe('browser')
  })

  it('hands phone, text, mail and map links to the phone', () => {
    expect(routeNavigation('tel:+16155550100', APP)).toBe('system')
    expect(routeNavigation('sms:+16155550100', APP)).toBe('system')
    expect(routeNavigation('mailto:office@example.test', APP)).toBe('system')
    expect(routeNavigation('maps:?q=12+Main', APP)).toBe('system')
    expect(routeNavigation('geo:36.1,-86.7', APP)).toBe('system')
  })

  // Navigate on Today, a job, a lead and a client is a web address for
  // Apple Maps or Google Maps (src/lib/todayView.ts navigateHref). The
  // phone opens it in the Maps app, with the route ready to start.
  it('hands directions to the Maps app, not the in-app browser', () => {
    expect(routeNavigation('https://maps.apple.com/?daddr=412%20Burkitt%20Station%20Rd', APP)).toBe('system')
    expect(routeNavigation('https://www.google.com/maps/dir/?api=1&destination=412%20Burkitt%20Station%20Rd', APP)).toBe('system')
    expect(routeNavigation('https://google.com/maps/place/Murfreesboro', APP)).toBe('system')
    expect(routeNavigation('https://maps.google.com/?q=412+Burkitt+Station+Rd', APP)).toBe('system')
    expect(routeNavigation('https://maps.app.goo.gl/abc123', APP)).toBe('system')
  })

  it('keeps the rest of Google and Apple in the in-app browser', () => {
    expect(routeNavigation('https://www.google.com/search?q=concrete', APP)).toBe('browser')
    expect(routeNavigation('https://www.google.com/mapsearch', APP)).toBe('browser')
    expect(routeNavigation('https://www.apple.com/maps/', APP)).toBe('browser')
    expect(routeNavigation('https://maps.apple.com.evil.example/?daddr=x', APP)).toBe('browser')
    expect(routeNavigation('http://maps.apple.com/?daddr=x', APP)).toBe('browser')
  })

  it('blocks everything else', () => {
    expect(routeNavigation('javascript:alert(1)', APP)).toBe('block')
    expect(routeNavigation('file:///etc/passwd', APP)).toBe('block')
    expect(routeNavigation('intent://scan#Intent;end', APP)).toBe('block')
    expect(routeNavigation('not a url', APP)).toBe('block')
  })
})

describe('parseWebMessage', () => {
  it('reads the messages the page sends', () => {
    expect(parseWebMessage('{"type":"push:register"}')).toEqual({ type: 'push:register' })
    expect(parseWebMessage('{"type":"push:unregister"}')).toEqual({ type: 'push:unregister' })
    expect(parseWebMessage(JSON.stringify({ type: 'file:save', filename: 'Quote 4.pdf', mimeType: 'application/pdf', base64: 'JVBERi0=' })))
      .toEqual({ type: 'file:save', filename: 'Quote 4.pdf', mimeType: 'application/pdf', base64: 'JVBERi0=' })
  })

  it('ignores anything else', () => {
    expect(parseWebMessage('not json')).toBeNull()
    expect(parseWebMessage('{"type":"eval","code":"x"}')).toBeNull()
    expect(parseWebMessage('{"type":"file:save","filename":"a.pdf","mimeType":"application/pdf"}')).toBeNull()
    expect(parseWebMessage('{"type":"file:save","filename":"a.exe","mimeType":"application/x-msdownload","base64":"AA=="}')).toBeNull()
    expect(parseWebMessage('"push:register"')).toBeNull()
  })
})

// Share link on a quote, an invoice, a job's money and a partner invite
// asks the phone for its share sheet. Only a link into the web app itself
// is shared, so the page can never make the phone offer some other site.
describe('share messages', () => {
  const link = `${APP}/p/6Mig4kQ2`

  it('reads a customer link with its title and the line that goes with it', () => {
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link, title: 'Proposal for Jeff Roy' }), APP))
      .toEqual({ type: 'share', url: link, title: 'Proposal for Jeff Roy', text: 'Proposal for Jeff Roy' })
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link, title: 'Partner invite', text: 'Manage Roy driveway with me:' }), APP))
      .toEqual({ type: 'share', url: link, title: 'Partner invite', text: 'Manage Roy driveway with me:' })
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link }), APP))
      .toEqual({ type: 'share', url: link, title: '', text: '' })
  })

  it('refuses a link to anywhere but the web app', () => {
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: 'https://evil.example/p/x', title: 'Invoice' }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: `${APP}.evil.example/p/x` }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: 'http://animated-kheer-db7c2c.netlify.app/p/x' }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: 'javascript:alert(1)' }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: '/p/x' }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', title: 'No link' }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: 42 }), APP)).toBeNull()
  })

  it('refuses a link, a title or a line too long to be one', () => {
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: `${APP}/p/${'a'.repeat(2100)}` }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link, title: 'T'.repeat(201) }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link, text: 't'.repeat(1001) }), APP)).toBeNull()
    expect(parseWebMessage(JSON.stringify({ type: 'share', url: link, title: { toString: 1 } }), APP)).toBeNull()
  })

  it('gives the iPhone the line and the link as two things to share', () => {
    expect(shareContent({ type: 'share', url: link, title: 'Proposal for Jeff Roy', text: 'Proposal for Jeff Roy' }, 'ios')).toEqual({
      content: { url: link, message: 'Proposal for Jeff Roy' },
      options: { subject: 'Proposal for Jeff Roy' },
    })
    expect(shareContent({ type: 'share', url: link, title: '', text: '' }, 'ios')).toEqual({ content: { url: link }, options: {} })
  })

  it('gives Android one message that ends with the link', () => {
    expect(shareContent({ type: 'share', url: link, title: 'Proposal for Jeff Roy', text: 'Proposal for Jeff Roy' }, 'android')).toEqual({
      content: { message: `Proposal for Jeff Roy\n${link}`, title: 'Proposal for Jeff Roy' },
      options: { dialogTitle: 'Proposal for Jeff Roy' },
    })
    expect(shareContent({ type: 'share', url: link, title: '', text: '' }, 'android')).toEqual({ content: { message: link }, options: {} })
  })

  it('tells the page it can share, so an older app keeps the copy', () => {
    expect(SHELL_FEATURES).toContain('share')
    const win: Record<string, unknown> = {}
    new Function('window', 'document', bootstrapScript({ platform: 'ios', version: '1.0.0', features: [...SHELL_FEATURES] }))(win, {})
    expect((win.FieldhorseNative as { features: string[] }).features).toContain('share')
  })
})

// The clock and battery at the top of the phone are drawn over the page.
// The page follows sunrise and sunset, not the phone's Light or Dark
// setting, so the page says what is under them and the bar follows that.
describe('the status bar follows the page', () => {
  it('reads what the page says is under the status bar', () => {
    expect(parseWebMessage('{"type":"chrome","top":"dark"}')).toEqual({ type: 'chrome', top: 'dark' })
    expect(parseWebMessage('{"type":"chrome","top":"light"}')).toEqual({ type: 'chrome', top: 'light' })
  })

  it('ignores anything else said about it', () => {
    expect(parseWebMessage('{"type":"chrome"}')).toBeNull()
    expect(parseWebMessage('{"type":"chrome","top":"auto"}')).toBeNull()
    expect(parseWebMessage('{"type":"chrome","top":1}')).toBeNull()
  })

  it('draws a light clock over a dark page and a dark clock over a light one', () => {
    expect(statusBarStyle('dark')).toBe('light')
    expect(statusBarStyle('light')).toBe('dark')
  })

  it('starts with a light clock: the splash, Sign in and the app header are all dark', () => {
    expect(statusBarStyle(null)).toBe('light')
  })
})

// How the WebView itself behaves. Kept as plain data so the choices that
// make the app feel like an app are pinned here, where no phone is needed.
describe('the WebView', () => {
  // The WebView's own pull to refresh reloads the whole app: blank page,
  // logo, skeleton, and the scroll position lost. The page refreshes its
  // own data on a pull instead (src/components/NativePullToRefresh.tsx).
  it('does not reload the app on a pull, and tells the page so', () => {
    expect(WEB_VIEW_BEHAVIOR.pullToRefreshEnabled).toBe(false)
    expect(SHELL_FEATURES).toContain('pull')
  })

  // On an iPhone the WebView forces the rubber band on whenever its pull
  // to refresh is on, which dragged the header and dock with the page.
  it('keeps the header and dock still: no rubber band at the ends of a scroll', () => {
    expect(WEB_VIEW_BEHAVIOR.bounces).toBe(false)
    expect(WEB_VIEW_BEHAVIOR.overScrollMode).toBe('never')
  })

  // Search, New lead and New client open with their first field in focus.
  // An iPhone WebView only raises the keyboard for a focus that a tap
  // caused unless it is told otherwise, so typing took one more tap.
  it('raises the keyboard for a field the page focuses', () => {
    expect(WEB_VIEW_BEHAVIOR.keyboardDisplayRequiresUserAction).toBe(false)
  })

  // A long press on a dock tab or a row is a long press on a link, and an
  // iPhone WebView answers it with a preview of the web address.
  it('shows no web link preview on a long press', () => {
    expect(WEB_VIEW_BEHAVIOR.allowsLinkPreview).toBe(false)
  })
})

// One loading sequence: the splash stays until the page says its first
// real screen has painted, so nobody sees a white page and then a second
// logo screen on the way in.
describe('the splash waits for the first real screen', () => {
  it('reads the page saying it is ready', () => {
    expect(parseWebMessage('{"type":"ready"}')).toEqual({ type: 'ready' })
  })

  it('never outstays a slow start: a late fallback after the load, and the guard', () => {
    expect(SPLASH_GUARD_MS).toBe(8000)
    expect(SPLASH_AFTER_LOAD_MS).toBeGreaterThanOrEqual(2000)
    expect(SPLASH_AFTER_LOAD_MS).toBeLessThan(SPLASH_GUARD_MS)
  })

  // What the script does to a page, played on a small stand in for one.
  function page(withRoot = true) {
    const classes = new Set<string>()
    const styles: { id: string; textContent: string }[] = []
    const timers: { fn: () => void; ms: number }[] = []
    const root = {
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
      appendChild: (el: { id: string; textContent: string }) => { styles.push(el) },
    }
    const document = {
      documentElement: withRoot ? root : null as typeof root | null,
      createElement: () => ({ id: '', textContent: '' }),
    }
    let observer: (() => void) | null = null
    class MutationObserver {
      fn: (records: unknown[], self: MutationObserver) => void
      constructor(fn: (records: unknown[], self: MutationObserver) => void) { this.fn = fn }
      observe() { observer = () => this.fn([], this) }
      disconnect() { observer = null }
    }
    const setTimeout = (fn: () => void, ms: number) => { timers.push({ fn, ms }) }
    const win: Record<string, unknown> = {}
    const run = (script: string) => new Function('window', 'document', 'MutationObserver', 'setTimeout', script)(win, document, MutationObserver, setTimeout)
    return { win, classes, styles, timers, document, root, run, mutate: () => observer?.() }
  }

  it('paints the splash colour behind the page before anything else draws', () => {
    const p = page()
    p.run(bootstrapScript({ platform: 'ios', version: '1.1.0' }))
    expect(p.win.FieldhorseNative).toMatchObject({ platform: 'ios' })
    expect(p.classes.has('fh-native-boot')).toBe(true)
    expect(p.styles).toHaveLength(1)
    expect(p.styles[0].textContent).toContain('#141414')
    expect(p.styles[0].textContent).toContain('html.fh-native-boot')
  })

  it('waits for the page to have a root when it runs before one exists', () => {
    const p = page(false)
    p.run(bootstrapScript({ platform: 'android', version: '1.1.0' }))
    expect(p.win.FieldhorseNative).toMatchObject({ platform: 'android' })
    expect(p.styles).toHaveLength(0)
    p.document.documentElement = p.root
    p.mutate()
    expect(p.classes.has('fh-native-boot')).toBe(true)
    expect(p.styles).toHaveLength(1)
  })

  it('takes the colour away by itself if the page never says it is ready', () => {
    const p = page()
    p.run(bootstrapScript({ platform: 'ios', version: '1.1.0' }))
    expect(p.timers).toHaveLength(1)
    expect(p.timers[0].ms).toBeGreaterThanOrEqual(SPLASH_GUARD_MS)
    p.timers[0].fn()
    expect(p.classes.has('fh-native-boot')).toBe(false)
  })

  // An older web build never says ready and never takes the colour off.
  // When the splash leaves on one of its nets, the app takes it off itself,
  // so that page is not left dark behind its own dark text.
  it('takes the colour away when the splash leaves without the page having spoken', () => {
    const p = page()
    p.run(bootstrapScript({ platform: 'ios', version: '1.1.0' }))
    expect(p.classes.has('fh-native-boot')).toBe(true)
    p.run(CLEAR_BOOT_PAINT)
    expect(p.classes.has('fh-native-boot')).toBe(false)
    // And it is harmless on a page that has no root yet.
    const empty = page(false)
    expect(() => empty.run(CLEAR_BOOT_PAINT)).not.toThrow()
  })

  it('still announces the app when the page will not let it paint', () => {
    const win: Record<string, unknown> = {}
    new Function('window', 'document', bootstrapScript({ platform: 'ios', version: '1.1.0' }))(win, { get documentElement() { throw new Error('no') } })
    expect(win.FieldhorseNative).toEqual({ platform: 'ios', version: '1.1.0' })
  })
})

// The app follows the phone's text size. Every size in the web app is in
// px, so nothing grew with the phone's setting, and the WebView's own
// zoom was pinned at 100 percent.
describe('text size', () => {
  it('zooms the text in the Android WebView by the phone setting', () => {
    expect(textZoomFor(1)).toBe(100)
    expect(textZoomFor(1.15)).toBe(115)
    expect(textZoomFor(1.3)).toBe(130)
  })

  it('stays inside the sizes the layouts were checked at: 100 to 135 percent', () => {
    expect(textZoomFor(0.85)).toBe(100)
    // An iPhone's largest standard size, xxxLarge, is 135 percent.
    expect(textZoomFor(1.35)).toBe(135)
    expect(textZoomFor(1.5)).toBe(135)
    expect(textZoomFor(2)).toBe(135)
    expect(textZoomFor(3.1)).toBe(135)
  })

  it('reads a setting it cannot use as the usual size', () => {
    expect(textZoomFor(Number.NaN)).toBe(100)
    expect(textZoomFor(undefined)).toBe(100)
    expect(textZoomFor(0)).toBe(100)
  })

  it('tells the page the scale on an iPhone, where the page grows its own text', () => {
    expect(pageTextScale('ios', 1.235)).toBe(1.24)
    expect(pageTextScale('ios', 3.1)).toBe(1.35)
    expect(pageTextScale('ios', 0.82)).toBe(1)
  })

  it('tells the page nothing on Android, where the WebView already zoomed the text', () => {
    expect(pageTextScale('android', 1.3)).toBeUndefined()
  })

  it('hands the scale to the page before it loads', () => {
    const win: Record<string, unknown> = {}
    new Function('window', bootstrapScript({ platform: 'ios', version: '1.1.0', textScale: pageTextScale('ios', 1.3) }))(win)
    expect(win.FieldhorseNative).toEqual({ platform: 'ios', version: '1.1.0', textScale: 1.3 })
  })
})

// On Android the app draws edge to edge, behind the status bar and the
// system buttons. The page keeps clear of them with the WebView's safe
// areas, but not every Android WebView reports any. The app knows the real
// insets and passes them on, and the page uses whichever is larger.
describe('system bar insets for the page', () => {
  it('passes the real insets on Android, in whole px', () => {
    expect(pageInsets('android', { top: 27.6, right: 0, bottom: 48, left: 0 })).toEqual({ top: 28, right: 0, bottom: 48, left: 0 })
  })

  it('passes nothing on an iPhone, whose WebView reports its safe areas', () => {
    expect(pageInsets('ios', { top: 59, right: 0, bottom: 34, left: 0 })).toBeUndefined()
  })

  it('never passes a negative or absurd inset', () => {
    expect(pageInsets('android', { top: -4, right: Number.NaN, bottom: 5000, left: 0 })).toEqual({ top: 0, right: 0, bottom: 200, left: 0 })
  })

  it('hands them to the page before it loads', () => {
    const win: Record<string, unknown> = {}
    const insets = pageInsets('android', { top: 28, right: 0, bottom: 48, left: 0 })
    new Function('window', bootstrapScript({ platform: 'android', version: '1.1.0', insets }))(win)
    expect(win.FieldhorseNative).toEqual({ platform: 'android', version: '1.1.0', insets: { top: 28, right: 0, bottom: 48, left: 0 } })
  })
})

describe('safeFileName', () => {
  it('keeps a readable name and its extension', () => {
    expect(safeFileName('Invoice PCC-2D3E-01.pdf', 'application/pdf')).toBe('Invoice PCC-2D3E-01.pdf')
  })

  it('takes out folders and characters a file name cannot hold', () => {
    expect(safeFileName('../../etc/Quote: Smith/drive?.pdf', 'application/pdf')).toBe('drive.pdf')
    expect(safeFileName('', 'text/csv')).toBe('Fieldhorse.csv')
    expect(safeFileName('Customers', 'text/csv')).toBe('Customers.csv')
  })

  it('keeps a very long name to a size the phone accepts', () => {
    const name = safeFileName(`${'a'.repeat(300)}.pdf`, 'application/pdf')
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name.endsWith('.pdf')).toBe(true)
  })
})

describe('notificationPath', () => {
  it('opens the path a notification carries, and nothing outside the app', () => {
    expect(notificationPath({ link: '/quotes/q1' })).toBe('/quotes/q1')
    expect(notificationPath({ link: 'https://evil.example' })).toBeNull()
    expect(notificationPath({ link: '//evil.example' })).toBeNull()
    expect(notificationPath(undefined)).toBeNull()
    expect(notificationPath({})).toBeNull()
  })
})

describe('scripts injected into the page', () => {
  it('announces the app before the page loads', () => {
    const script = bootstrapScript({ platform: 'ios', version: '1.0.0' })
    const win: Record<string, unknown> = {}
    new Function('window', script)(win)
    expect(win.FieldhorseNative).toEqual({ platform: 'ios', version: '1.0.0' })
  })

  it('delivers a message as a window event, with the text kept as data', () => {
    const events: { type: string; detail: unknown }[] = []
    const win = { dispatchEvent: (e: { type: string; detail: unknown }) => events.push(e) }
    class CustomEvent { type: string; detail: unknown; constructor(type: string, init: { detail: unknown }) { this.type = type; this.detail = init.detail } }
    const detail = { type: 'navigate', path: "/jobs/a'); alert('x" }
    new Function('window', 'CustomEvent', deliverScript(detail))(win, CustomEvent)
    expect(events).toEqual([{ type: 'fieldhorse-native', detail }])
  })
})

// native-feel-4: an iPhone's WebView runs a service worker only for an app
// bound site, one named under WKAppBoundDomains in the app's Info.plist and
// kept to by a WebView that limits its navigations to those sites. Without
// both, the app could not open with no signal, while the same web app in
// Safari opens offline from what its worker kept.
describe('the WebView keeps to the web app, so it opens with no signal', () => {
  const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..')
  const appJson = JSON.parse(readFileSync(join(MOBILE, 'app.json'), 'utf8'))
  const eas = JSON.parse(readFileSync(join(MOBILE, 'eas.json'), 'utf8'))
  const bound = appBoundDomains(appJson.expo)

  it('names the web app the app shows as an app bound site', () => {
    expect(appJson.expo.ios.infoPlist.WKAppBoundDomains).toEqual(bound)
    expect(bound).toContain(new URL(DEFAULT_API_BASE).hostname)
    // Every build points at a site it binds.
    for (const [profile, config] of Object.entries(eas.build) as [string, { env?: Record<string, string> }][]) {
      const site = config.env?.EXPO_PUBLIC_WEB_APP_URL || config.env?.EXPO_PUBLIC_API_BASE_URL || DEFAULT_API_BASE
      expect(bound, profile).toContain(new URL(site).hostname)
    }
  })

  it('binds only sites the app shows itself: other sites keep opening in the in-app browser', () => {
    // Apple takes at most ten, each a bare host.
    expect(bound.length).toBeGreaterThan(0)
    expect(bound.length).toBeLessThanOrEqual(APP_BOUND_DOMAINS_MAX)
    for (const host of bound) {
      expect(host).toMatch(/^[a-z0-9.-]+$/)
      expect(routeNavigation(`https://${host}/jobs`, APP)).toBe('app')
    }
    // Payment pages, Google sign in and stored files are not bound, so
    // WebKit itself would refuse to show them inside the app's frame.
    for (const outside of ['https://buy.stripe.com/x', 'https://accounts.google.com/o/oauth2', 'https://abc.supabase.co/storage/v1/object/a.pdf']) {
      expect(bound).not.toContain(new URL(outside).hostname)
      expect(routeNavigation(outside, APP)).toBe('browser')
    }
  })

  it('limits the WebView to those sites when the site it shows is one of them', () => {
    expect(limitsToAppBoundDomains(APP, bound)).toBe(true)
    expect(limitsToAppBoundDomains(`${APP}/`, bound)).toBe(true)
  })

  it('does not limit a build pointed at a site the app does not bind, which would leave it blank', () => {
    expect(limitsToAppBoundDomains('http://192.168.1.20:5173', bound)).toBe(false)
    expect(limitsToAppBoundDomains('https://staging.example.test', bound)).toBe(false)
    expect(limitsToAppBoundDomains('not a url', bound)).toBe(false)
    expect(limitsToAppBoundDomains(APP, [])).toBe(false)
    expect(appBoundDomains(undefined)).toEqual([])
    expect(appBoundDomains({ ios: { infoPlist: { WKAppBoundDomains: 'one.example' } } })).toEqual([])
    expect(appBoundDomains({ ios: { infoPlist: { WKAppBoundDomains: ['one.example', 7, ''] } } })).toEqual(['one.example'])
  })

  it('the WebView is given the limit, read from the app config it was built with', () => {
    const shell = readFileSync(join(MOBILE, 'app', 'index.tsx'), 'utf8')
    expect(shell).toMatch(/limitsToAppBoundDomains\(WEB_APP_URL, appBoundDomains\(Constants\.expoConfig\)\)/)
    expect(shell).toMatch(/limitsNavigationsToAppBoundDomains=\{APP_BOUND\}/)
  })
})
