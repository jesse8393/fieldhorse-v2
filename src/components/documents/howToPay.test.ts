import { describe, expect, it } from 'vitest'
import { howToPay, paidOn } from './howToPay.ts'

const company = { name: 'Oak and Stone Builders', phone: '615 555 0100', email: 'office@oakandstone.example', payment_link: '', payment_instructions: '' }

describe('howToPay', () => {
  it('says to call or text the company when it has no payment link and no details', () => {
    const how = howToPay(company)
    expect(how.ask).toBe('To pay, call or text Oak and Stone Builders at (615) 555-0100.')
    expect(how.tel).toBe('6155550100')
    expect(how.payUrl).toBe('')
  })

  it('says to email the company when it has no phone', () => {
    expect(howToPay({ ...company, phone: '' }).ask).toBe('To pay, email Oak and Stone Builders at office@oakandstone.example.')
  })

  it('says the company will send details when it has no way to reach it', () => {
    expect(howToPay({ ...company, phone: '', email: '' }).ask).toBe('Oak and Stone Builders will send payment details.')
    expect(howToPay({}).ask).toBe('The contractor will send payment details.')
  })

  it('leaves the sentence out when a link or the company\'s own details say how', () => {
    expect(howToPay({ ...company, payment_link: 'pay.example.com/oak' })).toMatchObject({ ask: '', payUrl: 'https://pay.example.com/oak' })
    expect(howToPay({ ...company, payment_instructions: ' Zelle to pay@oak.example ' })).toMatchObject({ ask: '', instructions: 'Zelle to pay@oak.example' })
  })

  // An email comes from the company and signs off with its name, so it
  // says us instead of naming the company a second time
  // (first-impression-22 with first-impression-5).
  it('says the same in the company\'s own voice for an email it sends', () => {
    expect(howToPay(company).askFromUs).toBe('To pay, call or text us at (615) 555-0100.')
    expect(howToPay({ ...company, phone: '' }).askFromUs).toBe('To pay, email us at office@oakandstone.example.')
    expect(howToPay({ ...company, phone: '', email: '' }).askFromUs).toBe('We will send payment details.')
    expect(howToPay({ ...company, payment_link: 'pay.example.com/oak' }).askFromUs).toBe('')
    expect(howToPay({ ...company, payment_instructions: 'Zelle to pay@oak.example' }).askFromUs).toBe('')
  })

  it('never puts a dangerous link in an href', () => {
    expect(howToPay({ ...company, payment_link: 'javascript:alert(1)' }).payUrl).toBe('')
  })
})

describe('paidOn', () => {
  const payments = [
    { invoice_id: 'inv-1', paid_on: '2026-11-18' },
    { invoice_id: 'inv-1', paid_on: '2026-11-22' },
    { invoice_id: 'inv-2', paid_on: '2026-11-30' }
  ]
  it('is the latest payment against the invoice', () => {
    expect(paidOn(payments, 'inv-1')).toBe('2026-11-22')
  })
  it('is the latest payment on the job that names no invoice when none names this one', () => {
    expect(paidOn([...payments, { invoice_id: null, paid_on: '2026-11-25' }], 'inv-9')).toBe('2026-11-25')
    expect(paidOn(payments)).toBe('2026-11-30')
  })
  it('never borrows the date of a payment against another invoice', () => {
    expect(paidOn(payments, 'inv-9')).toBeNull()
  })
  it('is null with no dated payment', () => {
    expect(paidOn([], 'inv-1')).toBeNull()
    expect(paidOn([{ invoice_id: 'inv-1', paid_on: null }], 'inv-1')).toBeNull()
  })
})
