import { mergeQuoteFollowUpPreferences } from './quoteFollowUp.ts'
import { quoteDefaultsFromForm } from './quoteDefaults.ts'
import { safePayUrl } from './payLink.ts'

export const SETTINGS_SECTIONS = [
  { id: 'business', label: 'Business', description: 'Company name, logo, services and location.' },
  { id: 'documents', label: 'Documents', description: 'Customer details, branding and proposal design.' },
  { id: 'payments', label: 'Payments', description: 'Payment link and instructions for customers.' },
  { id: 'rates', label: 'Rates', description: 'Trade pricing. Each rate saves independently.' },
  { id: 'preferences', label: 'Preferences', description: 'Quote reminders, calendar, appearance and notifications.' },
  { id: 'account', label: 'Account', description: 'Workspace, sign out and account controls.' },
] as const
export type SettingsSection = typeof SETTINGS_SECTIONS[number]['id']

export const SETTINGS_SECTION_FIELDS = {
  business: ['displayName', 'companyName', 'services'],
  documents: ['companyPhone', 'companyEmail', 'companyWebsite', 'companyAddress', 'licenseNumber', 'insuredText', 'warrantyDefault', 'quoteTermsDefault', 'quoteExpiresDays', 'brandAccentHex', 'estimateTemplate'],
  payments: ['paymentLink', 'paymentInstructions'],
  rates: [],
  preferences: ['quoteFollowUpEnabled', 'quoteFollowUpDays'],
  account: [],
} as const

const SECTION_ALIASES: Record<string, SettingsSection> = {
  services: 'business', location: 'business', 'work-location': 'business',
  templates: 'documents', 'quote-reminders': 'preferences', calendar: 'preferences', appearance: 'preferences',
  notifications: 'preferences', 'sample-data': 'account',
}

export function settingsSectionFor(value: string): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section.id === value)?.id ?? SECTION_ALIASES[value] ?? 'business'
}

/** The legacy hash wins so old template and location links still open their section. */
export function activeSettingsSection(search: string, hash: string): SettingsSection {
  return settingsSectionFor(hash.slice(1) || new URLSearchParams(search).get('section') || 'business')
}

export function settingsSectionDirty(section: SettingsSection, form: Record<string, unknown>, stored: Record<string, unknown>) {
  return SETTINGS_SECTION_FIELDS[section].some((key) => {
    const value = form[key]
    const original = stored[key]
    if (Array.isArray(value) && Array.isArray(original)) return [...value].sort().join('|') !== [...original].sort().join('|')
    if (key === 'brandAccentHex') return String(value ?? '').toLowerCase() !== String(original ?? '').toLowerCase()
    return value !== original
  })
}

const nullIfBlank = (value: unknown) => String(value ?? '').trim() || null

/**
 * A phone number: seven to fifteen keys in the usual marks, with an optional
 * extension. Letters count as their keypad keys, so a number such as
 * (615) 555-PAVE is one, but it starts with a digit and has at least three,
 * so a sentence is not.
 */
function looksLikePhone(value: string) {
  const match = value.match(/^(\+?[\s(]*\d[\da-z\s().-]*?)(?:\s*(?:extension|ext\.?|x)\s*\d{1,6})?$/i)
  if (!match) return false
  const keys = match[1].replace(/[^\da-z]/gi, '').length
  const digits = match[1].replace(/\D/g, '').length
  return digits >= 3 && keys >= 7 && keys <= 15
}

/** A web address: no spaces, a name with a dot and an ending, http(s) optional. */
function looksLikeWebsite(value: string) {
  return /^(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(value)
}

// What is wrong with a value, in words that say how to fix it. A field
// without a check takes any value; an optional field may be left blank.
const FIELD_CHECKS: Record<string, (value: string) => string | null> = {
  // Quotes, invoices and customer links all carry the company name.
  companyName: (value) => value ? null : 'Enter your company name. It shows on quotes and invoices.',
  companyPhone: (value) => !value || looksLikePhone(value) ? null : 'Enter a phone number with at least seven digits, such as (555) 555-0100, or leave it blank.',
  companyEmail: (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : 'Enter a company email such as office@yourcompany.com, or leave it blank.',
  companyWebsite: (value) => !value || looksLikeWebsite(value) ? null : 'Enter a website such as yourcompany.com, or leave it blank.',
  brandAccentHex: (value) => !value || /^#[0-9a-fA-F]{6}$/.test(value) ? null : 'Enter a six digit brand color, such as #C9963A.',
  paymentLink: (value) => !value || safePayUrl(value) ? null : 'Use a payment web address, such as venmo.com/u/yourname.',
  // A quote's default open days, said at the field like the others.
  quoteExpiresDays: (value) => {
    try { quoteDefaultsFromForm({ quoteExpiresDays: value }); return null } catch (e) { return (e as Error).message }
  },
}

/** What is wrong with one field's value, or null when it can be saved. */
export function settingsFieldError(key: string, value: unknown): string | null {
  const check = FIELD_CHECKS[key]
  return check ? check(String(value ?? '').trim()) : null
}

export type SettingsFieldErrors = Partial<Record<string, string>>

/** Every wrong value in a section at once, in the order its fields appear. */
export function settingsSectionErrors(section: SettingsSection, form: Record<string, unknown>): SettingsFieldErrors {
  const errors: SettingsFieldErrors = {}
  for (const key of SETTINGS_SECTION_FIELDS[section]) {
    const message = settingsFieldError(key, form[key])
    if (message) errors[key] = message
  }
  return errors
}

/** Only fields belonging to the chosen section may reach the profile write. */
export function settingsSectionPatch(section: SettingsSection, form: Record<string, unknown>, preferences: unknown): Record<string, unknown> {
  // A wrong value never reaches the profile. The screen marks each one at
  // its field before it gets here; this is the last guard.
  const firstError = Object.values(settingsSectionErrors(section, form))[0]
  if (firstError) throw new Error(firstError)
  switch (section) {
    case 'business': {
      const companyName = String(form.companyName ?? '').trim()
      return { full_name: nullIfBlank(form.displayName), company_name: companyName, services: form.services }
    }
    case 'documents': {
      const accent = nullIfBlank(form.brandAccentHex)
      const email = nullIfBlank(form.companyEmail)
      return {
        company_phone: nullIfBlank(form.companyPhone), company_email: email,
        company_website: nullIfBlank(form.companyWebsite), company_address: nullIfBlank(form.companyAddress),
        license_number: nullIfBlank(form.licenseNumber), insured_text: nullIfBlank(form.insuredText),
        warranty_default: nullIfBlank(form.warrantyDefault), brand_accent_hex: accent?.toLowerCase() ?? null,
        estimate_template: form.estimateTemplate || 'classic',
      }
    }
    case 'payments': {
      const link = safePayUrl(nullIfBlank(form.paymentLink))
      return { payment_link: nullIfBlank(link), payment_instructions: nullIfBlank(form.paymentInstructions) }
    }
    case 'preferences':
      return { preferences: mergeQuoteFollowUpPreferences(preferences, { enabled: Boolean(form.quoteFollowUpEnabled), days: Number(form.quoteFollowUpDays) }) }
    default: return {}
  }
}
