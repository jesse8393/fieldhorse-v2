// The phone app bar's screen (native-feel-10): PageHeader puts its Back and
// title in the bar while it is on show, and takes them out when it leaves.
import { describe, expect, it, vi } from 'vitest'
import { createAppBarStore, type AppBarScreen } from './appBar.ts'

const screen = (title: string, back = () => undefined): AppBarScreen => ({ title, backLabel: 'Back', back, heading: null })

describe('the app bar store', () => {
  it('shows the last screen put there, and the one before once it leaves', () => {
    const store = createAppBarStore()
    const a = {}
    const b = {}
    expect(store.current()).toBeNull()
    store.set(a, screen('Compose'))
    store.set(b, screen('Whitcomb garage slab'))
    expect(store.current()?.title).toBe('Whitcomb garage slab')
    store.remove(b)
    expect(store.current()?.title).toBe('Compose')
    store.remove(a)
    expect(store.current()).toBeNull()
  })

  it('tells the bar only when something it shows has changed', () => {
    const store = createAppBarStore()
    const listener = vi.fn()
    store.subscribe(listener)
    const owner = {}
    const back = () => undefined
    store.set(owner, screen('Compose', back))
    store.set(owner, screen('Compose', back))
    expect(listener).toHaveBeenCalledTimes(1)
    const first = store.current()
    store.set(owner, screen('Compose', back))
    expect(store.current()).toBe(first)
    store.set(owner, screen('Kitchen renovation', back))
    expect(listener).toHaveBeenCalledTimes(2)
    store.remove({})
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
