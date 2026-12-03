import { describe, expect, it } from 'vitest'
import { Arming, SECOND_TAP_MIN_MS, SECOND_TAP_MS, cancelledLine, secondTapStep } from './secondTap.ts'

describe('second tap confirmation', () => {
  it('arms on the first tap', () => {
    expect(secondTapStep(null, 1000)).toBe('arm')
  })
  it('ignores a second tap that lands too soon after arming, so a fast double tap cannot confirm', () => {
    expect(SECOND_TAP_MIN_MS).toBeGreaterThanOrEqual(400)
    expect(secondTapStep(1000, 1080)).toBe('ignore')
    expect(secondTapStep(1000, 1150)).toBe('ignore')
    expect(secondTapStep(1000, 1000 + SECOND_TAP_MIN_MS - 1)).toBe('ignore')
  })
  it('runs a deliberate second tap', () => {
    expect(secondTapStep(1000, 1000 + SECOND_TAP_MIN_MS)).toBe('run')
    expect(secondTapStep(1000, 1000 + SECOND_TAP_MS - 1)).toBe('run')
  })
})

// a11y-1: the armed button waits for the person, and both changes are said.
describe('an armed button waits and says what it is doing', () => {
  function setup() {
    const doc = Object.assign(new EventTarget(), { hidden: false })
    const timers: { at: number; run: () => void; id: number }[] = []
    let now = 0
    let nextId = 1
    const said: string[] = []
    const env = {
      doc,
      setTimeout: (run: () => void, ms: number) => { const id = nextId++; timers.push({ at: now + ms, run, id }); return id },
      clearTimeout: (id: unknown) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
      announce: (text: string) => { said.push(text) }
    }
    const advance = (ms: number) => {
      now += ms
      for (const t of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.run() }
    }
    const inner = { name: 'span' }
    const elsewhere = { name: 'elsewhere' }
    const attrs: Record<string, string> = { 'aria-label': 'Delete job' }
    const control = {
      isConnected: true,
      contains: (node: unknown) => node === control || node === inner,
      getAttribute: (n: string) => attrs[n] ?? null,
      setAttribute: (n: string, v: string) => { attrs[n] = v },
      removeAttribute: (n: string) => { delete attrs[n] }
    }
    let cancelled = 0
    const page = { question: null as unknown }
    const arming = new Arming(() => { cancelled += 1 }, SECOND_TAP_MS, { ...env, findQuestion: () => page.question as any })
    // The event's target is a getter, so the fakes are put on as values.
    const fire = (type: string, init: Record<string, unknown>) => {
      const event = new Event(type)
      for (const [key, value] of Object.entries(init)) Object.defineProperty(event, key, { value })
      doc.dispatchEvent(event)
    }
    return { arming, control, attrs, advance, said, fire, inner, elsewhere, doc, page, cancelled: () => cancelled }
  }

  it('stays armed for ten seconds and more, and goes back after the long safety wait', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.attrs['aria-label'] = 'Tap again to delete'
    t.arming.said()
    expect(t.said).toEqual(['Tap again to delete'])
    expect(t.attrs['data-armed']).toBe('true')
    t.advance(10_000)
    expect(t.arming.armed).toBe(true)
    t.advance(SECOND_TAP_MS - 10_001)
    expect(t.arming.armed).toBe(true)
    t.advance(1)
    expect(t.arming.armed).toBe(false)
    expect(t.cancelled()).toBe(1)
    expect(t.said.at(-1)).toBe('Delete cancelled')
    expect(t.attrs['data-armed']).toBeUndefined()
  })

  it('goes back when focus leaves it, not when focus moves inside it', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.fire('focusout', { target: t.control, relatedTarget: t.inner })
    expect(t.arming.armed).toBe(true)
    t.fire('focusout', { target: t.control, relatedTarget: t.elsewhere })
    expect(t.arming.armed).toBe(false)
    expect(t.cancelled()).toBe(1)
  })

  it('goes back on a tap anywhere else, never on a tap on itself', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.fire('pointerdown', { target: t.inner })
    t.fire('click', { target: t.inner })
    expect(t.arming.armed).toBe(true)
    t.fire('pointerdown', { target: t.elsewhere })
    t.fire('click', { target: t.elsewhere })
    expect(t.arming.armed).toBe(false)
  })

  // Going back can take words off the screen (Capture's "The photo is not
  // saved yet."). Done as the finger landed, it moved the button being
  // tapped before its click, and Save after Done never ran.
  it('waits for the click of a tap elsewhere, so nothing moves under the finger first', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.fire('pointerdown', { target: t.elsewhere })
    t.fire('focusout', { target: t.control, relatedTarget: t.elsewhere })
    t.advance(0)
    expect(t.arming.armed).toBe(true)
    t.fire('click', { target: t.elsewhere })
    expect(t.arming.armed).toBe(false)
    expect(t.cancelled()).toBe(1)
  })

  it('goes back when a press elsewhere becomes a scroll, or lands on a disabled control', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.fire('pointerdown', { target: t.elsewhere })
    t.fire('pointercancel', { target: t.elsewhere })
    expect(t.arming.armed).toBe(false)
    t.arming.arm(t.control)
    const disabled: any = { closest: (selector: string) => (selector === ':disabled' ? disabled : null) }
    t.fire('pointerdown', { target: disabled })
    expect(t.arming.armed).toBe(false)
  })

  it('goes back when the app goes to the background', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.doc.hidden = true
    t.fire('visibilitychange', {})
    expect(t.arming.armed).toBe(false)
  })

  it('says nothing and stops listening once it ran or the screen closed', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.arming.release()
    t.fire('pointerdown', { target: t.elsewhere })
    t.advance(SECOND_TAP_MS)
    expect(t.cancelled()).toBe(0)
    expect(t.said).toEqual([])
  })

  it('takes a Tap again button the screen draws beside the one tapped as the armed control', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.arming.said()
    const attrs: Record<string, string> = {}
    const question: any = {
      isConnected: true,
      textContent: 'Tap again to reopen',
      contains: (node: unknown) => node === question,
      closest: () => question,
      getAttribute: (n: string) => attrs[n] ?? null,
      setAttribute: (n: string, v: string) => { attrs[n] = v },
      removeAttribute: (n: string) => { delete attrs[n] }
    }
    // Focus moves to it: it is adopted, not a reason to go back.
    t.fire('focusout', { target: t.control, relatedTarget: question })
    expect(t.arming.armed).toBe(true)
    expect(attrs['data-armed']).toBe('true')
    expect(t.attrs['data-armed']).toBeUndefined()
    expect(t.said.at(-1)).toBe('Tap again to reopen')
    // A tap on it is the second tap, not a tap elsewhere.
    t.fire('pointerdown', { target: question })
    expect(t.arming.armed).toBe(true)
    // Focus leaving it puts it back.
    t.fire('focusout', { target: question, relatedTarget: t.elsewhere })
    expect(t.arming.armed).toBe(false)
    expect(t.said.at(-1)).toBe('Reopen cancelled')
  })

  it('when the screen takes the tapped control out of the page, waits for focus to land on its question', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.control.isConnected = false
    t.fire('focusout', { target: t.control, relatedTarget: null })
    t.advance(0)
    expect(t.arming.armed).toBe(true)
  })

  it('a control still on the page that loses focus to nothing goes back once the page settles', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.fire('focusout', { target: t.control, relatedTarget: null })
    expect(t.arming.armed).toBe(true)
    t.advance(0)
    expect(t.arming.armed).toBe(false)
  })

  it('when the screen draws the question as a new button in place of the one tapped, watches that one', () => {
    const t = setup()
    t.arming.arm(t.control)
    t.control.isConnected = false
    const attrs: Record<string, string> = {}
    const question: any = {
      isConnected: true,
      textContent: 'Tap again to delete',
      contains: (node: unknown) => node === question,
      getAttribute: (n: string) => attrs[n] ?? null,
      setAttribute: (n: string, v: string) => { attrs[n] = v },
      removeAttribute: (n: string) => { delete attrs[n] }
    }
    t.page.question = question
    t.arming.said()
    expect(t.said).toEqual(['Tap again to delete'])
    expect(attrs['data-armed']).toBe('true')
    t.fire('pointerdown', { target: question })
    expect(t.arming.armed).toBe(true)
    t.fire('pointerdown', { target: t.elsewhere })
    t.fire('click', { target: t.elsewhere })
    expect(t.arming.armed).toBe(false)
    expect(t.said.at(-1)).toBe('Delete cancelled')
  })

  it('words the cancel from the armed label', () => {
    expect(cancelledLine('Tap again to delete', 'Delete job')).toBe('Delete cancelled')
    expect(cancelledLine('Tap again to mark lost', 'Mark lost')).toBe('Mark lost cancelled')
    expect(cancelledLine('Tap again to discard', 'Done')).toBe('Discard cancelled')
    expect(cancelledLine('', 'Remove member')).toBe('Remove member cancelled')
  })
})
