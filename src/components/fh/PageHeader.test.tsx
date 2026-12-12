// PageHeader (craft-phone-5): the one way a screen draws its title.
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import PageHeader, { backStep } from './PageHeader.tsx'
import Button from './Button.tsx'
import { AppBarContext, createAppBarStore } from '../../lib/appBar.ts'

function html(node: JSX.Element) {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>)
}

describe('PageHeader', () => {
  it('draws Back, then the title, then its status line, then one action', () => {
    const out = html(
      <PageHeader back="/quotes" title="Parking lot repour" status="Sent yesterday" action={<Button variant="primary">Send</Button>} />
    )
    const back = out.indexOf('aria-label="Back"')
    const title = out.indexOf('<h1')
    const status = out.indexOf('Sent yesterday')
    const action = out.indexOf('Send<')
    expect(back).toBeGreaterThan(-1)
    expect(title).toBeGreaterThan(back)
    expect(status).toBeGreaterThan(title)
    expect(action).toBeGreaterThan(status)
    expect(out.match(/<h1/g)).toHaveLength(1)
  })

  it('has no Back on a dock root', () => {
    const out = html(<PageHeader title="Quotes" action={<Button variant="primary">New quote</Button>} />)
    expect(out).not.toContain('aria-label="Back"')
    expect(out).toContain('>Quotes</h1>')
  })

  it('shows Back for a screen that brings its own way back', () => {
    const out = html(<PageHeader onBack={() => undefined} backLabel="Back to the job" title="Compose" />)
    expect(out).toContain('aria-label="Back to the job"')
  })

  // native-feel-10: inside the app shell on a phone, Back lives in the
  // shell's bar, so the page draws no second one.
  it('draws no Back of its own inside the shell on a phone', () => {
    const out = html(
      <AppBarContext.Provider value={createAppBarStore()}>
        <PageHeader back="/jobs" backLabel="Back to jobs" title="Whitcomb garage slab" />
      </AppBarContext.Provider>
    )
    expect(out).not.toContain('aria-label="Back to jobs"')
    expect(out).toContain('>Whitcomb garage slab</h1>')
  })

  it('leaves out an empty status line and an empty action', () => {
    const out = html(<PageHeader back="/" title="Compose" status={null} action={false} />)
    expect(out).not.toContain('fhc-pagehead__status')
    expect(out).not.toContain('fhc-pagehead__action')
  })
})

describe('backStep', () => {
  it('goes back a step when this screen was reached from another', () => {
    expect(backStep({ idx: 3 }, '/quotes')).toBe(-1)
  })

  it('goes to the back target when this screen was opened first', () => {
    expect(backStep({ idx: 0 }, '/quotes')).toBe('/quotes')
    expect(backStep(null, '/')).toBe('/')
    expect(backStep(undefined, '/jobs')).toBe('/jobs')
  })
})
