import { describe, it, expect } from 'vitest'
import { aiMapInstructions, buildHeaderMap, mapRows, markFileRepeats, looksLikeCsv, TARGET_FIELDS } from './importMapping.ts'

const HUBSPOT = ['First Name', 'Last Name', 'Email', 'Phone Number', 'Deal Name', 'Amount']
const JOBBER = ['Display Name', 'Title', 'First Name', 'Last Name', 'Company Name', 'Main Phone #s', 'E-mails', 'Billing Street 1']

describe('buildHeaderMap (D04)', () => {
  it('maps first and last name columns instead of calling the first name the name', () => {
    const hm = buildHeaderMap(HUBSPOT, 'hubspot')
    expect(hm.name).toBeUndefined()
    expect(hm.first_name).toBe('First Name')
    expect(hm.last_name).toBe('Last Name')
    expect(hm.job_title).toBe('Deal Name')
    expect(hm.phone).toBe('Phone Number')
  })

  it('takes the name from Display Name in a Jobber export, not Company Name, and ignores the honorific Title', () => {
    const hm = buildHeaderMap(JOBBER, 'jobber')
    expect(hm.name).toBe('Display Name')
    expect(hm.job_title).toBeUndefined()
    expect(hm.phone).toBe('Main Phone #s')
    expect(hm.email).toBe('E-mails')
    expect(hm.address).toBe('Billing Street 1')
  })

  it('never lets a later synonym overwrite a field already mapped', () => {
    const hm = buildHeaderMap(['Name', 'Contact', 'Phone', 'Mobile'], 'generic')
    expect(hm.name).toBe('Name')
    expect(hm.phone).toBe('Phone')
  })

  it('uses the preset: a HubSpot Title column is a job title, a Jobber one is not', () => {
    expect(buildHeaderMap(['Name', 'Title'], 'hubspot').job_title).toBe('Title')
    expect(buildHeaderMap(['Name', 'Title'], 'jobber').job_title).toBeUndefined()
  })

  it('falls back to the company only when there is no person name', () => {
    expect(buildHeaderMap(['Company Name', 'Phone'], 'generic').company).toBe('Company Name')
    expect(buildHeaderMap(['Company Name', 'Phone'], 'generic').name).toBeUndefined()
  })
})

describe('mapRows (D04, D11)', () => {
  it('joins first and last name so different people stay different', () => {
    const hm = buildHeaderMap(HUBSPOT, 'hubspot')
    const { records } = mapRows([
      { 'First Name': 'John', 'Last Name': 'Carter', Email: '', 'Phone Number': '', 'Deal Name': 'Fence', Amount: '1200' },
      { 'First Name': 'John', 'Last Name': 'Baker', Email: '', 'Phone Number': '', 'Deal Name': 'Deck', Amount: '800' },
    ], hm)
    expect(records.map((r) => r.name)).toEqual(['John Carter', 'John Baker'])
    expect(records[0].amount).toBe(1200)
  })

  it('uses the company as the name when no person name is filled in', () => {
    const hm = buildHeaderMap(JOBBER, 'jobber')
    const { records } = mapRows([
      { 'Display Name': '', Title: '', 'First Name': '', 'Last Name': '', 'Company Name': 'Smith Homes', 'Main Phone #s': '615-555-0201', 'E-mails': '', 'Billing Street 1': '' },
    ], hm)
    expect(records[0].name).toBe('Smith Homes')
  })

  it('trims names and counts rows skipped for having no name', () => {
    const hm = buildHeaderMap(['Name', 'Phone'], 'generic')
    const { records, skipped } = mapRows([
      { Name: '  Ada Stone ', Phone: '1' },
      { Name: '', Phone: '2' },
      { Name: '   ', Phone: '3' },
    ], hm)
    expect(records.map((r) => r.name)).toEqual(['Ada Stone'])
    expect(skipped).toBe(2)
  })
})

describe('markFileRepeats (D10)', () => {
  it('flags rows that repeat an earlier row in the same file', () => {
    expect(markFileRepeats([
      { name: 'Ada Stone', phone: '615-555-0111', email: 'ada@stone.com', job_title: 'Driveway' },
      { name: 'Ada Stone', phone: '615-555-0111', email: 'ada@stone.com', job_title: 'Driveway' },
      { name: 'Ada Stone', phone: '(615) 555-0111', email: 'ADA@stone.com', job_title: 'Driveway' },
      { name: 'Ada Stone', phone: '615-555-0111', email: 'ada@stone.com', job_title: 'Patio' },
      { name: 'Ben Ortiz', phone: '615-555-0112', email: 'ben@ortiz.com', job_title: 'Patio' },
    ])).toEqual([false, true, true, false, false])
  })
})

describe('looksLikeCsv (D11)', () => {
  it('accepts csv and plain text files and rejects spreadsheets and images', () => {
    expect(looksLikeCsv({ name: 'clients.csv', type: 'text/csv' })).toBe(true)
    expect(looksLikeCsv({ name: 'CLIENTS.CSV', type: '' })).toBe(true)
    expect(looksLikeCsv({ name: 'export.txt', type: 'text/plain' })).toBe(true)
    expect(looksLikeCsv({ name: 'clients.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBe(false)
    expect(looksLikeCsv({ name: 'logo.png', type: 'image/png' })).toBe(false)
  })
})

// first-impression-9: a contractor's client export brings people in as
// customers with their company and full address; only a row that says it
// is a lead (a job title, an amount, or a lead status) makes a lead too.
describe('a Jobber client export (first-impression-9)', () => {
  const HEADERS = ['J-ID', 'Display Name', 'Title', 'First Name', 'Last Name', 'Company Name', 'Main Phone #s', 'E-mails',
    'Billing Street 1', 'Billing City', 'Billing State', 'Billing Zip code', 'Tags', 'Created Date']
  const row = (over: Record<string, string>) => ({
    'J-ID': '2', 'Display Name': 'Marcus Lee', Title: 'Mr.', 'First Name': 'Marcus', 'Last Name': 'Lee', 'Company Name': 'Lee Rentals LLC',
    'Main Phone #s': '(615) 555-0102', 'E-mails': 'marcus@example.com', 'Billing Street 1': '88 Poplar Ave', 'Billing City': 'Smyrna',
    'Billing State': 'TN', 'Billing Zip code': '37167', Tags: 'rental', 'Created Date': '2024-05-02', ...over
  })

  it('maps the company and every part of the address', () => {
    const hm = buildHeaderMap(HEADERS, 'jobber')
    expect(hm.company).toBe('Company Name')
    expect(hm.address).toBe('Billing Street 1')
    expect(hm.city).toBe('Billing City')
    expect(hm.state).toBe('Billing State')
    expect(hm.zip).toBe('Billing Zip code')
  })

  it('keeps the company and builds the whole address, and the person is a customer, not a lead', () => {
    const { records } = mapRows([row({})], buildHeaderMap(HEADERS, 'jobber'))
    expect(records[0]).toMatchObject({
      name: 'Marcus Lee',
      company: 'Lee Rentals LLC',
      address: '88 Poplar Ave, Smyrna, TN 37167',
      lead: false
    })
  })

  it('leaves out the parts of an address a row does not have', () => {
    const hm = buildHeaderMap(HEADERS, 'jobber')
    const { records } = mapRows([
      row({ 'Billing City': '', 'Billing State': '', 'Billing Zip code': '' }),
      row({ 'Billing Street 1': '', 'Billing Zip code': '' }),
      row({ 'Billing Street 1': '', 'Billing City': '', 'Billing State': '', 'Billing Zip code': '', 'Company Name': '' })
    ], hm)
    expect(records.map((r) => r.address)).toEqual(['88 Poplar Ave', 'Smyrna, TN', null])
    expect(records[2].company).toBeNull()
  })
})

describe('which rows are leads (first-impression-9)', () => {
  it('makes a lead of a row with a job title or an amount', () => {
    const hm = buildHeaderMap(['Name', 'Deal Name', 'Amount'], 'hubspot')
    const { records } = mapRows([
      { Name: 'Ada Stone', 'Deal Name': 'Patio', Amount: '' },
      { Name: 'Ben Ortiz', 'Deal Name': '', Amount: '$4,500.00' },
      { Name: 'Cy Moss', 'Deal Name': '', Amount: '' }
    ], hm)
    expect(records.map((r) => r.lead)).toEqual([true, true, false])
  })

  it('makes a lead of a row whose status says lead, and a customer of the rest', () => {
    const hm = buildHeaderMap(['First Name', 'Last Name', 'Lifecycle Stage'], 'hubspot')
    expect(hm.status).toBe('Lifecycle Stage')
    expect(hm.job_type).toBeUndefined()
    const { records } = mapRows([
      { 'First Name': 'Ada', 'Last Name': 'Stone', 'Lifecycle Stage': 'Lead' },
      { 'First Name': 'Ben', 'Last Name': 'Ortiz', 'Lifecycle Stage': 'Customer' },
      { 'First Name': 'Cy', 'Last Name': 'Moss', 'Lifecycle Stage': 'Sales qualified lead' }
    ], hm)
    expect(records.map((r) => r.lead)).toEqual([true, false, true])
  })

  it('reads a yes or no lead column', () => {
    const hm = buildHeaderMap(['Name', 'Is lead'], 'generic')
    expect(hm.status).toBe('Is lead')
    const { records } = mapRows([{ Name: 'Ada', 'Is lead': 'Yes' }, { Name: 'Ben', 'Is lead': 'No' }], hm)
    expect(records.map((r) => r.lead)).toEqual([true, false])
  })
})

// Smart map with AI: the model only sees the field keys, so it is told
// what the ones that are easy to confuse mean.
describe('aiMapInstructions', () => {
  const text = aiMapInstructions()

  it('names every field the importer reads', () => {
    for (const field of TARGET_FIELDS) expect(text).toContain(field.key)
  })

  it('says address is the street line, with city, state and zip apart', () => {
    expect(text).toMatch(/"address" is the street line/)
    expect(text).toMatch(/"city", "state" and "zip" are separate columns/)
  })

  it('keeps job, invoice and payment status out of the lead status', () => {
    expect(text).toMatch(/"status" is only a column that says whether the person is a lead or a customer/)
    expect(text).toMatch(/never a job, invoice or payment status/)
  })
})
