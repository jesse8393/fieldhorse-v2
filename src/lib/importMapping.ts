// src/lib/importMapping.ts
//
// Turns the columns of an exported CSV into import records. Shared by the
// Importer screen and its tests.
//
// A person's name can come from one full name column, or from first and
// last name columns joined. A company column is used as the name only
// when a row has no person name, and is kept as the customer's company
// either way. The address joins street, city, state and zip. Each field
// takes the first matching column in its synonym order and is never
// overwritten by a later column.
//
// Every row becomes a customer. A row is also a lead when the file says
// so: it has a job title or an amount, or a status column reads lead
// (first-impression-9). A plain client export makes customers only, not
// a pipeline of untitled open leads.

import { parseAmount } from './amount.ts'
import { leadKeys } from './importDedupe.ts'

export type ImportField =
  | 'name' | 'first_name' | 'last_name' | 'company'
  | 'phone' | 'email' | 'address' | 'city' | 'state' | 'zip'
  | 'job_title' | 'job_type' | 'amount' | 'status'

export type HeaderMap = Partial<Record<ImportField, string>>

export type ImportRecord = {
  name: string
  company: string | null
  phone: string | null
  email: string | null
  address: string | null
  job_title: string | null
  job_type: string | null
  amount: number
  /** True when the row is a lead as well as a customer. */
  lead: boolean
}

// Importable target fields, in display order. Used by the mapping review
// and the AI mapper prompt.
export const TARGET_FIELDS: { key: ImportField; label: string; required?: boolean }[] = [
  { key: 'name',       label: 'Name', required: true },
  { key: 'first_name', label: 'First name' },
  { key: 'last_name',  label: 'Last name' },
  { key: 'company',    label: 'Company' },
  { key: 'phone',      label: 'Phone' },
  { key: 'email',      label: 'Email' },
  { key: 'address',    label: 'Street' },
  { key: 'city',       label: 'City' },
  { key: 'state',      label: 'State' },
  { key: 'zip',        label: 'Zip code' },
  { key: 'job_title',  label: 'Job title' },
  { key: 'job_type',   label: 'Job type' },
  { key: 'amount',     label: 'Amount' },
  { key: 'status',     label: 'Lead status' }
]

// The instructions for Smart map with AI in the importer. The model sees
// only the field keys, so the ones that are easy to confuse are spelled
// out: the street line apart from city, state and zip, and a lead status
// apart from any job, invoice or payment status.
export function aiMapInstructions(): string {
  return [
    `You map spreadsheet columns to a fixed set of CRM fields for a contractor's customer import. The target fields are: ${TARGET_FIELDS.map((f) => f.key).join(', ')}.`,
    'Given the CSV headers and a few sample rows, return ONLY a JSON object whose keys are the target field names and whose values are the EXACT matching CSV header string (or null if no column fits).',
    'Map "name" to a column holding the customer\'s full name. When names are split, map "first_name" and "last_name" instead and leave "name" null.',
    'Map "company" to the company or business name column. Map "amount" to the column holding the dollar value of the job or deal.',
    '"address" is the street line only; "city", "state" and "zip" are separate columns. Do not map a whole address column to "address" when city, state or zip have their own columns.',
    '"status" is only a column that says whether the person is a lead or a customer (lifecycle stage, lead status, is lead), never a job, invoice or payment status.',
    'Never invent headers, values must be exact strings from the provided header list or null. Return ONLY the JSON object, no prose.'
  ].join(' ')
}

export const PRESETS: Record<string, { label: string }> = {
  jobber:  { label: 'Jobber' },
  hubspot: { label: 'HubSpot' },
  generic: { label: 'Generic CSV' }
}

// Normalize a column header so "First Name", "first_name" and "firstname" all match.
function norm(s: unknown) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '') }

// Exact synonyms per field, best first. Matching is on normalized headers.
const FIELD_SYNONYMS: Record<ImportField, string[]> = {
  name:       ['name', 'fullname', 'displayname', 'clientname', 'customername', 'contactname', 'contact'],
  first_name: ['firstname', 'first', 'givenname'],
  last_name:  ['lastname', 'last', 'surname', 'familyname'],
  company:    ['company', 'companyname', 'businessname', 'organization', 'organisation'],
  phone:      ['phone', 'phonenumber', 'mobile', 'mobilephone', 'primaryphone', 'mainphone', 'mainphones', 'cell', 'cellphone', 'workphone', 'telephone', 'tel'],
  email:      ['email', 'emails', 'emailaddress', 'primaryemail', 'workemail', 'contactemail', 'mail'],
  address:    ['address', 'street', 'streetaddress', 'street1', 'addressline1', 'propertyaddress', 'serviceaddress', 'billingstreet1', 'propertystreet1', 'location', 'address1'],
  city:       ['city', 'billingcity', 'propertycity', 'servicecity', 'town'],
  state:      ['state', 'billingstate', 'propertystate', 'servicestate', 'province', 'stateprovince', 'region'],
  zip:        ['zip', 'zipcode', 'postalcode', 'postcode', 'billingzipcode', 'billingzip', 'billingpostalcode', 'propertyzipcode', 'propertyzip', 'propertypostalcode'],
  job_title:  ['jobname', 'jobtitle', 'title', 'dealname', 'opportunity', 'opportunityname', 'project', 'projectname'],
  job_type:   ['service', 'category', 'servicetype', 'jobtype', 'dealstage', 'stage', 'type', 'trade'],
  amount:     ['total', 'amount', 'quotetotal', 'dealamount', 'value', 'price', 'revenue', 'estimate', 'bidamount'],
  // Whether the person is a lead: matched exactly only, so a "Job status"
  // column is never read as one.
  status:     ['lifecyclestage', 'leadstatus', 'islead', 'lead', 'status', 'clientstatus', 'customerstatus', 'contacttype']
}

// Headers that are a yes or no answer to "is this a lead".
const LEAD_FLAG_HEADERS = new Set(['islead', 'lead'])

// Synonyms a preset does not accept. Jobber's Title column is an
// honorific (Mr., Mrs.), not a job title.
const PRESET_EXCLUDE: Record<string, Partial<Record<ImportField, string[]>>> = {
  jobber: { job_title: ['title'] }
}

// Loose (contains) matching is a fallback for odd headers. Name parts and
// company are never matched loosely: "Last Name" and "Company Name" both
// contain "name".
const LOOSE_FIELDS: ImportField[] = ['phone', 'email', 'address', 'job_title', 'job_type', 'amount']

/** For each field, the CSV column that feeds it. */
export function buildHeaderMap(headers: string[], preset = 'generic'): HeaderMap {
  const out: HeaderMap = {}
  const used = new Set<string>()
  const normed = headers.map((h) => ({ h, n: norm(h) }))
  const exclude = PRESET_EXCLUDE[preset] || {}
  for (const field of Object.keys(FIELD_SYNONYMS) as ImportField[]) {
    const skip = exclude[field] || []
    for (const syn of FIELD_SYNONYMS[field]) {
      if (skip.includes(syn)) continue
      const hit = normed.find((c) => c.n === syn && !used.has(c.h))
      if (hit) { out[field] = hit.h; used.add(hit.h); break }
    }
  }
  for (const field of LOOSE_FIELDS) {
    if (out[field]) continue
    const skip = exclude[field] || []
    const syns = FIELD_SYNONYMS[field].filter((s) => !skip.includes(s) && s.length > 3)
    const hit = normed.find((c) => !used.has(c.h) && syns.some((s) => c.n.includes(s)))
    if (hit) { out[field] = hit.h; used.add(hit.h) }
  }
  return out
}

function pick(row: Record<string, unknown>, header: string | undefined): string | null {
  if (!header) return null
  const v = String(row[header] ?? '').trim()
  return v ? v : null
}

/** Whether the map gives every row a way to have a name. */
export function hasNameSource(hm: HeaderMap): boolean {
  return Boolean(hm.name || hm.first_name || hm.last_name || hm.company)
}

/** "88 Poplar Ave, Smyrna, TN 37167", from whichever parts the row has. */
export function joinAddress(street: string | null, city: string | null, state: string | null, zip: string | null): string | null {
  const region = [state, zip].filter(Boolean).join(' ')
  const out = [street, city, region].filter(Boolean).join(', ')
  return out ? out.replace(/\s+/g, ' ') : null
}

/** Whether a status value marks the row as a lead. */
function saysLead(value: string | null, header: string | undefined): boolean {
  if (!value) return false
  if (/\b(lead|prospect|opportunity)\b/i.test(value)) return true
  return LEAD_FLAG_HEADERS.has(norm(header)) && /^(yes|y|true|1)$/i.test(value.trim())
}

/** Records ready to import, and how many rows had no name and were left out. */
export function mapRows(data: Record<string, unknown>[], hm: HeaderMap): { records: ImportRecord[]; skipped: number } {
  const records: ImportRecord[] = []
  let skipped = 0
  for (const r of data) {
    const joined = [pick(r, hm.first_name), pick(r, hm.last_name)].filter(Boolean).join(' ')
    const company = pick(r, hm.company)
    const name = pick(r, hm.name) || joined || company
    if (!name) { skipped += 1; continue }
    const jobTitle = pick(r, hm.job_title)
    // Exports format totals as "$4,500.00"; parseAmount reads that.
    const amount = parseAmount(pick(r, hm.amount)) ?? 0
    records.push({
      name: name.replace(/\s+/g, ' '),
      company: company ? company.replace(/\s+/g, ' ') : null,
      phone: pick(r, hm.phone),
      email: pick(r, hm.email),
      address: joinAddress(pick(r, hm.address), pick(r, hm.city), pick(r, hm.state), pick(r, hm.zip)),
      job_title: jobTitle,
      job_type: pick(r, hm.job_type),
      amount,
      lead: Boolean(jobTitle) || amount > 0 || saysLead(pick(r, hm.status), hm.status)
    })
  }
  return { records, skipped }
}

/** For each row, whether an earlier row in the same file is the same lead. */
export function markFileRepeats(rows: Parameters<typeof leadKeys>[0][]): boolean[] {
  const seen = new Set<string>()
  return rows.map((r) => {
    const keys = leadKeys(r)
    const repeat = keys.some((k) => seen.has(k))
    for (const k of keys) seen.add(k)
    return repeat
  })
}

/** Whether a picked or dropped file is plain text we can read as CSV. */
export function looksLikeCsv(file: { name: string; type: string }): boolean {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.txt')) return true
  return /^text\/(csv|plain)$/.test(file.type)
}
