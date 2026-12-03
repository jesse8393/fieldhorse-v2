import { describe, expect, it } from 'vitest'
import { activeSettingsSection, settingsFieldError, settingsSectionDirty, settingsSectionErrors, settingsSectionPatch } from './settingsSections.ts'

const form = {
  displayName: ' Jesse ', companyName: ' Parker ', services: ['Concrete'],
  companyPhone: ' (615) 555-0100 ', companyEmail: 'office@example.com', companyWebsite: '',
  companyAddress: '', licenseNumber: '', insuredText: '', warrantyDefault: '',
  brandAccentHex: '#C9963A', estimateTemplate: 'mint', paymentLink: 'venmo.com/u/parker',
  paymentInstructions: ' Pay by check ', quoteFollowUpEnabled: true, quoteFollowUpDays: 7,
}

describe('independent settings sections', () => {
  it('saves only business fields and does not validate another section draft', () => {
    expect(settingsSectionPatch('business', { ...form, brandAccentHex: 'unfinished', paymentLink: 'javascript:no' }, {})).toEqual({ full_name: 'Jesse', company_name: 'Parker', services: ['Concrete'] })
  })
  it('validates only the saved document or payment section', () => {
    expect(() => settingsSectionPatch('documents', { ...form, brandAccentHex: 'bad' }, {})).toThrow('brand color')
    expect(() => settingsSectionPatch('payments', { ...form, paymentLink: 'javascript:bad' }, {})).toThrow('web address')
    expect(() => settingsSectionPatch('payments', { ...form, paymentLink: 'not a link' }, {})).toThrow('web address')
    expect(settingsSectionPatch('payments', form, {})).toEqual({ payment_link: 'https://venmo.com/u/parker', payment_instructions: 'Pay by check' })
  })
  it('refuses a blank company name and a company email that is not an email (D21)', () => {
    expect(() => settingsSectionPatch('business', { ...form, companyName: '   ' }, {})).toThrow('company name')
    expect(() => settingsSectionPatch('documents', { ...form, companyEmail: 'office at example' }, {})).toThrow('email')
    expect(settingsSectionPatch('documents', { ...form, companyEmail: '' }, {})).toMatchObject({ company_email: null })
  })
  // forms-13 and a11y-m4: every wrong value in the section at once, keyed
  // by field in the order the fields appear, so each is marked at its field.
  it('lists every wrong value in a section at once, in field order', () => {
    expect(settingsSectionErrors('documents', { ...form, companyPhone: 'abc', companyEmail: 'not an email', companyWebsite: 'my site', brandAccentHex: 'bad' })).toEqual({
      companyPhone: 'Enter a phone number with at least seven digits, such as (555) 555-0100, or leave it blank.',
      companyEmail: 'Enter a company email such as office@yourcompany.com, or leave it blank.',
      companyWebsite: 'Enter a website such as yourcompany.com, or leave it blank.',
      brandAccentHex: 'Enter a six digit brand color, such as #C9963A.',
    })
    expect(Object.keys(settingsSectionErrors('documents', { ...form, brandAccentHex: 'bad', companyEmail: 'x' }))).toEqual(['companyEmail', 'brandAccentHex'])
    expect(settingsSectionErrors('business', { ...form, companyName: '  ' })).toEqual({ companyName: 'Enter your company name. It shows on quotes and invoices.' })
    expect(settingsSectionErrors('payments', { ...form, paymentLink: 'not a link' })).toEqual({ paymentLink: 'Use a payment web address, such as venmo.com/u/yourname.' })
    expect(settingsSectionErrors('documents', form)).toEqual({})
    expect(settingsSectionErrors('business', { ...form, brandAccentHex: 'bad' })).toEqual({})
  })
  // forms-m4: a phone or a website that is not one never reaches documents.
  it('checks that a company phone and website look like one, and lets them be blank', () => {
    for (const phone of ['abc', '555', '12-34', 'call me', 'not a phone number', 'my office line', '555 555 0100 555 555 0100']) {
      expect(settingsFieldError('companyPhone', phone), phone).toMatch(/phone number/)
    }
    for (const phone of ['', '  ', '(615) 555-0100', '615.555.0100', '615-555-0100', '+1 615 555 0100', '6155550100', '555-0100', '(615) 555-0100 ext 12', '615 555 0100 x3', '(615) 555-PAVE', '1-800-FLOWERS', '615 555 0100 extension 12']) {
      expect(settingsFieldError('companyPhone', phone), phone).toBeNull()
    }
    for (const site of ['my site', 'mysite', 'http://', 'www.', '.com', 'parker .co', 'https://parker']) {
      expect(settingsFieldError('companyWebsite', site), site).toMatch(/website/)
    }
    for (const site of ['', 'parker.co', 'www.redclay.example', 'https://www.parker.co/about', 'http://parker-concrete.com', 'parker.co/quote?x=1']) {
      expect(settingsFieldError('companyWebsite', site), site).toBeNull()
    }
    expect(() => settingsSectionPatch('documents', { ...form, companyPhone: 'abc' }, {})).toThrow('phone number')
    expect(() => settingsSectionPatch('documents', { ...form, companyWebsite: 'my site' }, {})).toThrow('website')
    expect(settingsSectionPatch('documents', form, {})).toMatchObject({ company_phone: '(615) 555-0100', company_website: null })
  })
  it('checks the quote expiry days with the documents section and leaves the write to the screen', () => {
    expect(() => settingsSectionPatch('documents', { ...form, quoteExpiresDays: 'soon' }, {})).toThrow('how many days a quote stays open')
    expect(settingsSectionPatch('documents', { ...form, quoteTermsDefault: 'Net 15.', quoteExpiresDays: '30' }, { theme: 'dark' })).not.toHaveProperty('preferences')
    expect(settingsSectionDirty('documents', { ...form, quoteTermsDefault: 'Net 15.', quoteExpiresDays: '' }, { ...form, quoteTermsDefault: '', quoteExpiresDays: '' })).toBe(true)
    // Another section never trips over a half typed days field.
    expect(() => settingsSectionPatch('business', { ...form, quoteExpiresDays: 'soon' }, {})).not.toThrow()
  })
  it('preserves unrelated preferences when saving quote reminders', () => {
    const patch = settingsSectionPatch('preferences', form, { theme: 'dark', example: true })
    expect(patch).toEqual({ preferences: { theme: 'dark', example: true, quote_follow_up: { enabled: true, days: 7 } } })
  })
  it('tracks drafts by section independently', () => {
    const edited = { ...form, companyName: 'New name', paymentInstructions: 'New payment' }
    expect(settingsSectionDirty('business', edited, form)).toBe(true)
    expect(settingsSectionDirty('payments', edited, form)).toBe(true)
    expect(settingsSectionDirty('documents', edited, form)).toBe(false)
    expect(settingsSectionDirty('rates', edited, form)).toBe(false)
  })
  it('ignores service order and brand hex letter case', () => {
    expect(settingsSectionDirty('business', { ...form, services: ['Paint', 'Concrete'] }, { ...form, services: ['Concrete', 'Paint'] })).toBe(false)
    expect(settingsSectionDirty('documents', { ...form, brandAccentHex: '#c9963a' }, form)).toBe(false)
  })
  it('supports separate URL views and existing deep links', () => {
    expect(activeSettingsSection('?section=payments', '')).toBe('payments')
    expect(activeSettingsSection('?section=payments', '#templates')).toBe('documents')
    expect(activeSettingsSection('', '#location')).toBe('business')
    expect(activeSettingsSection('', '#rates')).toBe('rates')
    expect(activeSettingsSection('?section=invalid', '')).toBe('business')
  })
})
