import { describe, expect, it } from 'vitest'
import {
  bootstrapScript,
  deliverScript,
  notificationPath,
  parseWebMessage,
  routeNavigation,
  safeFileName,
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
