import { cloneElement, createContext, lazy, Suspense, useContext, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { MapPin, Trash2, LogOut, Upload as UploadIcon, Bell, CalendarClock, ChevronLeft, CircleAlert } from 'lucide-react'
import BrandLogoPicker from '../components/BrandLogoPicker.tsx'
import OrgSwitcher from '../components/OrgSwitcher.tsx'
import RateCardEditor from '../components/settings/RateCardEditor.tsx'
import GoogleCalendarConnect, { CalendarSettingsGate } from '../components/settings/GoogleCalendarConnect.tsx'
import '../styles/settings.css'
const SnowSettingsBuild = lazy(() => import('../components/desktop/SnowSettingsBuild.tsx'))
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { isEnterToSave, useKeyboardInset } from '../lib/useKeyboardOpen.ts'
import { supabase } from '../lib/supabase.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { reverseGeocode } from '../lib/weather.ts'
import ThemeModeControl from '../components/fh/ThemeModeControl.tsx'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { isNativeShell } from '../lib/nativeShell.ts'
import { pushSupport, pushEnabled, enablePush, disablePush } from '../lib/push.ts'
import DeleteAccountRow from '../components/DeleteAccount.tsx'
import { hapticError, hapticMedium, hapticSuccess, hapticTap } from '../lib/haptics.ts'
import { useFhMotion } from '../lib/motion.ts'
import { countNoun } from '../lib/format.ts'
import { removeDemoData } from '../lib/demoSeed.ts'
import { Switch } from '@/components/ui/switch'
import { Eyebrow } from '../components/v3'
import { cx } from '../components/fh/cx.ts'
import IconButton from '../components/fh/IconButton.tsx'
import Icon from '../components/fh/Icon.tsx'
import { keyboardHints, phoneAtRest } from '../components/fh/fieldInput.ts'
import {
  QUOTE_FOLLOW_UP_DAY_OPTIONS,
  readQuoteFollowUpPreferences,
} from '../lib/quoteFollowUp.ts'

import { preferenceObject, updateProfilePreferences } from '../lib/profilePreferences.ts'
import { mergeQuoteDefaults, quoteDefaultsFromForm, readQuoteDefaults } from '../lib/quoteDefaults.ts'
import { activeSettingsSection, SETTINGS_SECTIONS, SETTINGS_SECTION_FIELDS, settingsFieldError, settingsSectionDirty, settingsSectionErrors, settingsSectionFor, settingsSectionPatch, type SettingsFieldErrors, type SettingsSection } from '../lib/settingsSections.ts'
import { plainError } from '../lib/serviceErrors.ts'

const SettingsSectionContext = createContext<SettingsSection>('business')

const SERVICES = ['General contracting', 'Remodeling', 'Handyman', 'Concrete', 'Framing', 'Roofing', 'Electrical', 'Plumbing', 'HVAC', 'Drywall', 'Paint', 'Tile', 'Landscaping', 'Excavation', 'Insulation', 'Other']

function canonicalServices(services: unknown): string[] {
  const canonical = new Set(SERVICES)
  const list = Array.isArray(services) ? services : []
  return Array.from(new Set(
    list.map((s) => String(s || '').trim()).filter((s) => s && canonical.has(s))
  ))
}

// The editable fields as seeded from a profile row.
function formFromProfile(profile: any) {
  const quoteFollowUp = readQuoteFollowUpPreferences(profile?.preferences)
  const quoteDefaults = readQuoteDefaults(profile?.preferences)
  return {
    displayName: profile?.full_name || '',
    companyName: profile?.company_name || '',
    companyPhone: profile?.company_phone || '',
    companyEmail: profile?.company_email || '',
    companyWebsite: profile?.company_website || '',
    companyAddress: profile?.company_address || '',
    licenseNumber: profile?.license_number || '',
    insuredText: profile?.insured_text || '',
    warrantyDefault: profile?.warranty_default || '',
    quoteTermsDefault: quoteDefaults.paymentTerms,
    quoteExpiresDays: quoteDefaults.expiresDays ? String(quoteDefaults.expiresDays) : '',
    paymentLink: profile?.payment_link || '',
    paymentInstructions: profile?.payment_instructions || '',
    brandAccentHex: profile?.brand_accent_hex || '',
    estimateTemplate: profile?.estimate_template || 'classic',
    quoteFollowUpEnabled: quoteFollowUp.enabled,
    quoteFollowUpDays: quoteFollowUp.days,
    services: canonicalServices(profile?.services)
  }
}

type SettingsForm = ReturnType<typeof formFromProfile>

function sameFormValue(a: unknown, b: unknown) {
  if (Array.isArray(a) && Array.isArray(b)) return [...a].sort().join('|') === [...b].sort().join('|')
  return a === b
}

export default function Settings() {
  const { user, signOut } = useAuth()
  const { profile, upsertProfile, refresh } = useProfile()
  const navigate = useNavigate()
  // Every route change, a same page hash link included (see the hash jump).
  const { key: routeKey, search, hash } = useLocation()
  const activeSection = activeSettingsSection(search, hash)
  const sectionDetails = SETTINGS_SECTIONS.find((section) => section.id === activeSection)!
  const [savedSection, setSavedSection] = useState<SettingsSection | null>(null)
  const [displayName, setDisplayName] = useState(profile?.full_name || '')
  const [companyName, setCompanyName] = useState(profile?.company_name || '')
  // Customer facing branding fields (migration 015). Empty strings save
  // as null at submit time so downstream PDF code can use `is null`
  // checks without trim/null-trim ambiguity.
  const [companyPhone, setCompanyPhone] = useState(profile?.company_phone || '')
  const [companyEmail, setCompanyEmail] = useState(profile?.company_email || '')
  const [companyWebsite, setCompanyWebsite] = useState(profile?.company_website || '')
  const [companyAddress, setCompanyAddress] = useState(profile?.company_address || '')
  const [licenseNumber, setLicenseNumber] = useState(profile?.license_number || '')
  const [insuredText, setInsuredText] = useState(profile?.insured_text || '')
  const [warrantyDefault, setWarrantyDefault] = useState(profile?.warranty_default || '')
  // What every new quote starts with (lib/quoteDefaults.ts), kept in preferences.
  const [quoteTermsDefault, setQuoteTermsDefault] = useState(() => formFromProfile(profile).quoteTermsDefault)
  const [quoteExpiresDays, setQuoteExpiresDays] = useState(() => formFromProfile(profile).quoteExpiresDays)
  // Bring-your-own pay link (Venmo / Zelle / Square / a Stripe Payment
  // Link the contractor created themselves), renders as a "Pay now"
  // button on invoices, statements, and the customer facing pages.
  const [paymentLink, setPaymentLink] = useState((profile as any)?.payment_link || '')
  const [paymentInstructions, setPaymentInstructions] = useState((profile as any)?.payment_instructions || '')
  // Brand accent hex (validated #RRGGBB by migration 015's CHECK
  // constraint). Drives every gold accent on the customer-visible
  // surfaces, top rule on each PDF, status pills, eyebrows, hero
  // money numbers. Empty → save as null → downstream pdf.js +
  // template tokens fall back to the system default (#C9963A).
  const [brandAccentHex, setBrandAccentHex] = useState(profile?.brand_accent_hex || '')
  // Estimate/proposal design (migration 031). One default per company;
  // drives the HTML preview, the public client page, and the PDF export.
  const [estimateTemplate, setEstimateTemplate] = useState((profile as any)?.estimate_template || 'classic')
  const [quoteFollowUpEnabled, setQuoteFollowUpEnabled] = useState(
    () => readQuoteFollowUpPreferences(profile?.preferences).enabled,
  )
  const [quoteFollowUpDays, setQuoteFollowUpDays] = useState(
    () => readQuoteFollowUpPreferences(profile?.preferences).days,
  )
  // Dedupe + canonicalize on read. Older onboarding flows wrote both
  // duplicates AND ghost entries (typos, deprecated names like
  // "Painters" / "Drywaller") into profile.services. The chip
  // renderer iterates the canonical SERVICES list so ghost entries
  // never render as chips, but the counter used to read the raw
  // length, producing the audit's "24 picked but only 12 chips"
  // discrepancy. We now also intersect with SERVICES so the count
  // matches what the user can actually see. Persists on next save.
  const [services, setServices] = useState(() => {
    const arr = profile?.services || []
    const canonical = new Set(SERVICES)
    return Array.from(new Set(
      arr.map((s) => String(s || '').trim()).filter((s) => s && canonical.has(s))
    ))
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const reminderSwitchId = useId()
  // Fields a refused save marked. Each shows its message under it, worked
  // out from the value as it is now, so the mark goes as soon as the value
  // is right (forms-13). A failed write says so in the page: beside the
  // status line on a desktop, above the floating Save on a phone.
  const [flagged, setFlagged] = useState<string[]>([])
  const [refusedSave, setRefusedSave] = useState(0)
  const [saveError, setSaveError] = useState<{ section: SettingsSection; message: string } | null>(null)
  const [wiping, setWiping] = useState(false)
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [wipeResult, setWipeResult] = useState('')

  // Available to everyone (onboarding promises "wipe anytime"). Scoped to
  // demo-seeded rows only (source = 'demo'), so it can never touch real
  // work, safe to expose without the old dev-only gate.
  const canWipe = true

  async function wipeTestData() {
    if (!user) return
    setWiping(true)
    setWipeResult('')
    try {
      const total = await removeDemoData(supabase, user.id)

      setWipeResult(total > 0 ? `Removed ${total} sample ${countNoun(total, 'row')}.` : 'No sample data to remove.')
      toastSuccess('Sample data removed', total > 0 ? `${total} demo ${countNoun(total, 'row')} cleared` : 'Nothing to remove')
      setConfirmWipe(false)
    } catch (e: any) {
      setWipeResult(plainError(e, "Couldn't remove sample data. Try again."))
    } finally {
      setWiping(false)
      setTimeout(() => setWipeResult(''), 4000)
    }
  }

  // What the form was last seeded with, and for which user.
  const seededRef = useRef<{ userId: string | null; form: SettingsForm } | null>(null)

  // Copy profile values into the form. Every profile write hands back a
  // new profile object (a logo upload, saving another settings section,
  // pinning the location, a refetch), and reseeding every field on each
  // one threw away whatever the operator had typed but not saved yet. A
  // edited field keeps its draft through unrelated profile writes and refreshes.
  // A confirmed section save normalizes only values that still match the
  // submitted snapshot, preserving anything typed while the save was in flight.
  const seedForm = useCallback((source: any, saved?: { section: SettingsSection; form: SettingsForm }) => {
    const next = formFromProfile(source)
    const prev = seededRef.current
    const sourceUserId: string | null = source?.user_id ?? null
    const reseedAll = !prev || prev.userId !== sourceUserId
    const pick = <K extends keyof SettingsForm>(key: K) => (current: SettingsForm[K]): SettingsForm[K] => {
      if (reseedAll || !prev) return next[key]
      const edited = !sameFormValue(current, prev.form[key])
      const savedField = saved && (SETTINGS_SECTION_FIELDS[saved.section] as readonly string[]).includes(key)
      if (savedField && sameFormValue(current, saved.form[key])) return next[key]
      return edited ? current : next[key]
    }
    setDisplayName(pick('displayName'))
    setCompanyName(pick('companyName'))
    setCompanyPhone(pick('companyPhone'))
    setCompanyEmail(pick('companyEmail'))
    setCompanyWebsite(pick('companyWebsite'))
    setCompanyAddress(pick('companyAddress'))
    setLicenseNumber(pick('licenseNumber'))
    setInsuredText(pick('insuredText'))
    setWarrantyDefault(pick('warrantyDefault'))
    setQuoteTermsDefault(pick('quoteTermsDefault'))
    setQuoteExpiresDays(pick('quoteExpiresDays'))
    setPaymentLink(pick('paymentLink'))
    setPaymentInstructions(pick('paymentInstructions'))
    setBrandAccentHex(pick('brandAccentHex'))
    setEstimateTemplate(pick('estimateTemplate'))
    setQuoteFollowUpEnabled(pick('quoteFollowUpEnabled'))
    setQuoteFollowUpDays(pick('quoteFollowUpDays'))
    setServices(pick('services'))
    seededRef.current = { userId: sourceUserId, form: next }
  }, [])

  useEffect(() => { seedForm(profile) }, [profile, seedForm])

  // Unsaved section edits live in sessionStorage too (D21), so leaving
  // Settings from the header and coming back keeps them. They come back
  // once the profile has seeded the form, and only then are they written.
  const draftKey = user?.id ? `fh:settings-draft:v1:${user.id}` : null
  const [draftReady, setDraftReady] = useState(false)
  useEffect(() => {
    if (draftReady || !profile || !draftKey) return
    const setters: Record<string, (value: any) => void> = {
      displayName: setDisplayName, companyName: setCompanyName, companyPhone: setCompanyPhone,
      companyEmail: setCompanyEmail, companyWebsite: setCompanyWebsite, companyAddress: setCompanyAddress,
      licenseNumber: setLicenseNumber, insuredText: setInsuredText, warrantyDefault: setWarrantyDefault,
      quoteTermsDefault: setQuoteTermsDefault, quoteExpiresDays: setQuoteExpiresDays,
      paymentLink: setPaymentLink, paymentInstructions: setPaymentInstructions, brandAccentHex: setBrandAccentHex,
      estimateTemplate: setEstimateTemplate, quoteFollowUpEnabled: setQuoteFollowUpEnabled,
      quoteFollowUpDays: setQuoteFollowUpDays, services: setServices,
    }
    try {
      const draft: unknown = JSON.parse(sessionStorage.getItem(draftKey) || 'null')
      if (draft && typeof draft === 'object' && !Array.isArray(draft)) {
        const seeded = formFromProfile(profile) as Record<string, unknown>
        for (const [key, value] of Object.entries(draft)) {
          // Only a value of the same kind as the field's own goes back in.
          const same = Array.isArray(seeded[key]) ? Array.isArray(value) : typeof value === typeof seeded[key]
          if (setters[key] && same) setters[key](value)
        }
      }
    } catch { /* Storage can be disabled; the form still works. */ }
    setDraftReady(true)
  }, [draftReady, profile, draftKey])

  const currentForm = {
    displayName, companyName, companyPhone, companyEmail, companyWebsite, companyAddress,
    licenseNumber, insuredText, warrantyDefault, paymentLink, paymentInstructions,
    brandAccentHex, estimateTemplate, quoteFollowUpEnabled, quoteFollowUpDays, services,
    quoteTermsDefault, quoteExpiresDays,
  }
  const storedForm = formFromProfile(profile)
  const dirtySections = SETTINGS_SECTIONS.filter((section) => Boolean(profile) && settingsSectionDirty(section.id, currentForm, storedForm))
  const hasUnsavedChanges = dirtySections.length > 0
  const sectionHasChanges = dirtySections.some((section) => section.id === activeSection)
  const sectionHasProfileFields = !['rates', 'account'].includes(activeSection)
  // A refusal holds while the changes it refused are still waiting; with
  // the section put back as saved there is nothing left to say it about.
  const sectionSaveError = saveError?.section === activeSection && sectionHasChanges ? saveError.message : ''
  const fieldErrors: SettingsFieldErrors = {}
  for (const key of flagged) {
    const message = settingsFieldError(key, (currentForm as Record<string, unknown>)[key])
    if (message) fieldErrors[key] = message
  }

  // After a refused save, the first marked field takes focus, in view. On a
  // phone its label goes to the top, under the header, so the marks after it
  // show too instead of sliding under the floating Save.
  useLayoutEffect(() => {
    if (!refusedSave) return
    const target = document.querySelector<HTMLElement>('.fh-settings-section:not([hidden]) [aria-invalid="true"]')
    if (!target) return
    target.focus({ preventScroll: true })
    if (window.matchMedia('(min-width: 900px)').matches) target.scrollIntoView({ block: 'center', behavior: 'instant' })
    else (target.closest<HTMLElement>('.fhc-field') ?? target).scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [refusedSave])

  const draftJson = JSON.stringify(Object.fromEntries(
    Object.entries(currentForm).filter(([key, value]) => !sameFormValue(value, (storedForm as Record<string, unknown>)[key]))
  ))
  useEffect(() => {
    if (!draftReady || !draftKey || !profile) return
    try {
      if (draftJson === '{}') sessionStorage.removeItem(draftKey)
      else sessionStorage.setItem(draftKey, draftJson)
    } catch { /* Optional: the draft just will not survive leaving. */ }
  }, [draftReady, draftKey, profile, draftJson])

  useEffect(() => {
    if (!hasUnsavedChanges) return
    const protectDraft = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', protectDraft)
    return () => window.removeEventListener('beforeunload', protectDraft)
  }, [hasUnsavedChanges])

  function toggleService(s: any) {
    setServices((arr) => arr.includes(s) ? arr.filter((x) => x !== s) : [...arr, s])
  }

  async function save() {
    if (saving || !sectionHasChanges) return
    const section = activeSection
    const sectionFields = SETTINGS_SECTION_FIELDS[section] as readonly string[]
    // Every wrong value is marked at its own field at once; nothing is
    // saved or called saved until they are right.
    const wrong = Object.keys(settingsSectionErrors(section, currentForm))
    setFlagged((keys) => [...keys.filter((key) => !sectionFields.includes(key)), ...wrong])
    setSaveError(null)
    if (wrong.length) {
      hapticError()
      setSaved(false)
      setRefusedSave((n) => n + 1)
      return
    }
    setSaving(true)
    setSaved(false)
    try {
      if (section === 'preferences') {
        if (!user) throw new Error('Sign in again to save preferences.')
        await updateProfilePreferences(user.id, (current) => preferenceObject(settingsSectionPatch(section, currentForm, current).preferences))
      } else {
        const patch = settingsSectionPatch(section, currentForm, profile?.preferences)
        // The quote defaults live in preferences, beside the quote reminders,
        // and are merged into what is stored now, not what this screen read.
        if (section === 'documents' && user && (quoteTermsDefault !== storedForm.quoteTermsDefault || quoteExpiresDays !== storedForm.quoteExpiresDays)) {
          await updateProfilePreferences(user.id, (current) => preferenceObject(mergeQuoteDefaults(current, quoteDefaultsFromForm(currentForm))))
        }
        const { data: savedProfile, error } = await upsertProfile(patch)
        if (error) throw error
        // Preserve drafts in other sections while normalizing saved fields.
        if (savedProfile) seedForm(savedProfile, { section, form: currentForm })
      }
      await refresh()
      setSavedSection(section)
      setSaved(true)
      hapticSuccess()
      toastSuccess(`${sectionDetails.label} saved`, 'Your changes are saved')
    } catch (error: any) {
      setSaveError({ section, message: `Couldn't save ${sectionDetails.label.toLowerCase()}. ${plainError(error, 'Try again in a moment.')}` })
    } finally {
      setSaving(false)
    }
  }

  async function handleSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  async function pinLocation() {
    if (!('geolocation' in navigator)) {
      toastError("Couldn't get your location", 'This browser does not share a location.')
      return
    }
    navigator.geolocation.getCurrentPosition(async (pos) => {
      await upsertProfile({ location_lat: pos.coords.latitude, location_lon: pos.coords.longitude })
      refresh()
    }, (err) => {
      // A refusal or a timeout used to do nothing at all.
      toastError("Couldn't get your location", err.code === 1
        ? (isNativeShell() ? "Allow location for Fieldhorse in your phone's Settings, then try again." : 'Allow location for this site in your browser settings, then tap Pin location again.')
        : 'Try again outside, or in a moment.')
    }, { timeout: 15_000 })
  }

  // Reverse-geocode the saved coords so the Settings location card
  // surfaces "Murfreesboro, TN" instead of the raw 35.838 / -86.470
  // figures the 5/13 audit flagged. Helper lives in lib/weather.ts
  // (used by Forecast page already) with a per-coord cache so the
  // fetch only fires once per coord pair per session.
  const [locationLabel, setLocationLabel] = useState('')
  useEffect(() => {
    let cancelled = false
    const lat = profile?.location_lat
    const lon = profile?.location_lon
    if (lat == null || lon == null) { setLocationLabel(''); return }
    reverseGeocode(lat, lon).then((label) => {
      if (!cancelled && label) setLocationLabel(label)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [profile?.location_lat, profile?.location_lon])

  const { stagger, item } = useFhMotion()
  const isDesktop = useIsDesktop()
  // With a phone keyboard up, Save rides above it instead of staying at
  // the dock's height under it.
  const keyboardInset = useKeyboardInset()

  // Sidebar "Templates" item routes to /settings#templates and the
  // anchor lives on the Estimate-template picker further down the
  // page. Honor the hash on first paint + on later hash changes.
  //
  // Audit M1 (Jun 10): the single 50ms timeout missed because the
  // template list above the anchor loads async, at 50ms the element
  // exists, scrollIntoView lands, but more layout shifts in below
  // and the user ends up back at top. Retry at 50/250/600/1200ms
  // and treat the page as scrolled once scrollY > 0, so settling
  // layout doesn't undo the jump. Also listen for popstate since
  // React Router's programmatic navigate uses pushState (which does
  // NOT fire hashchange), the prior code only re-fired the jump on
  // a real <a> click between hash routes.
  //
  // Neither event fires for a router link to a hash on this same page,
  // such as the topbar's "Set location" (/settings#location) while
  // Settings is open (Phase 8, Task 15): the route's key changes, so the
  // jump runs again on every route change.
  useEffect(() => {
    if (typeof window === 'undefined') return
    let cancelled = false
    let timer: number | undefined
    // Verify-and-retry until the anchor exists AND the jump actually
    // landed. Fixed-schedule timers (50/250/600/1200ms) missed on cold
    // loads because the desktop body is a lazy chunk
    // (SnowSettingsBuild) + a profile fetch, the #templates anchor
    // wasn't in the DOM until after the last retry (Jun 10 spot-check:
    // scrollY pinned at 0 with the anchor at 1944px). behavior:'auto'
    // (instant) so the landing check isn't racing a smooth animation.
    function attemptScroll(deadline: number) {
      if (cancelled) return
      const hash = window.location.hash
      if (!hash && !search) return
      const el = hash ? document.getElementById(hash.slice(1)) : document.querySelector<HTMLElement>('.fh-settings-section:not([hidden])')
      if (el) {
        // A delayed anchor retry must not pull focus or scroll away from
        // a field someone has already started using.
        if (timer !== undefined && document.activeElement !== el && el.contains(document.activeElement)) return
        // A section opened from its tab that already starts on screen stays
        // put, so the row of tabs stays in view for the next one.
        const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
        const start = el.getBoundingClientRect().top
        const onScreen = !hash && start >= margin - 8 && start <= window.innerHeight - 120
        if (!onScreen) el.scrollIntoView({ behavior: 'auto', block: 'start' })
        if (el.classList.contains('fh-settings-section') && (search || hash)) el.focus({ preventScroll: true })
        const top = el.getBoundingClientRect().top
        if (onScreen || (top >= -8 && top < 240)) return // landed, stop retrying
      }
      if (Date.now() < deadline) {
        timer = window.setTimeout(() => attemptScroll(deadline), 250)
      }
    }
    function jumpToHash() {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = undefined
      attemptScroll(Date.now() + 8000)
    }
    jumpToHash()
    window.addEventListener('hashchange', jumpToHash)
    window.addEventListener('popstate', jumpToHash)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
      window.removeEventListener('hashchange', jumpToHash)
      window.removeEventListener('popstate', jumpToHash)
    }
  }, [routeKey, search, hash])

  // Optional details are suggestions, never prerequisites for a ready profile.
  const profileChecks = [
    { key: 'companyName', filled: !!(companyName && companyName.trim()), label: 'Company name' },
    { key: 'companyPhone', filled: !!(companyPhone && companyPhone.trim()), label: 'Company phone' },
    { key: 'companyEmail', filled: !!(companyEmail && companyEmail.trim()), label: 'Company email' },
    { key: 'companyAddress', filled: !!(companyAddress && companyAddress.trim()), label: 'Company address' },
    { key: 'licenseNumber', filled: !!(licenseNumber && licenseNumber.trim()), label: 'License number' },
    { key: 'logo', filled: !!profile?.logo_url, label: 'Brand logo' },
    { key: 'services', filled: services.length > 0, label: 'Services configured' },
    { key: 'location', filled: !!(profile?.location_lat && profile?.location_lon), label: 'Pin business location' },
  ]
  const companyReady = profileChecks[0].filled
  const optionalItems = profileChecks.filter((c) => c.key !== 'companyName' && !c.filled).map((c) => c.label)
  const brandReady = !!profile?.logo_url || !!(brandAccentHex && brandAccentHex.trim())
  const hasLogo = !!profile?.logo_url
  const hasLocation = !!(profile?.location_lat && profile?.location_lon)

  // Back leaves Settings for the screen before it. Workspace opens Settings
  // in its own place in history, so that is the screen the menu was opened
  // on; with no history it is Workspace, where Settings is listed.
  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/workspace', { replace: true })
  }

  // The section tabs stay on one line. When they do not fit, the row
  // scrolls sideways, the open section's tab is kept in view, and the side
  // with more tabs fades.
  const navRef = useRef<HTMLElement>(null)
  const [navMore, setNavMore] = useState<'' | 'start' | 'end' | 'both'>('')
  const measureNav = useCallback(() => {
    const nav = navRef.current
    if (!nav) return
    const start = nav.scrollLeft > 1
    const end = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1
    setNavMore(start && end ? 'both' : start ? 'start' : end ? 'end' : '')
  }, [])
  useEffect(() => {
    const nav = navRef.current
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (nav && tab) {
      const row = nav.getBoundingClientRect()
      const box = tab.getBoundingClientRect()
      if (box.left < row.left || box.right > row.right) nav.scrollLeft += box.left - row.left - (row.width - box.width) / 2
    }
    measureNav()
    window.addEventListener('resize', measureNav)
    return () => window.removeEventListener('resize', measureNav)
  }, [activeSection, isDesktop, measureNav])

  // A refused write is said once per layout. On a phone the status line
  // scrolls away with the top of the page, so it is said by Save, where the
  // thumb is.
  const saveErrorNote = sectionSaveError ? (
    <p className="fh-settings-save-error" role="alert"><Icon icon={CircleAlert} size={18} /><span>{sectionSaveError}</span></p>
  ) : null
  const saveAction = (
      <div className="fh-settings-save-bar" style={keyboardInset ? { bottom: keyboardInset + 16 } : undefined}>
        {!isDesktop && saveErrorNote}
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={save} className="fh-press-instant"
          disabled={saving || !sectionHasChanges}
          style={{
            pointerEvents: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            height: 44,
            minHeight: 44,
            padding: '0 16px',
            borderRadius: 10,
            background: saving || !sectionHasChanges ? 'var(--fh-tray)' : 'var(--fh-gold)',
            color: saving || !sectionHasChanges ? 'var(--fh-ink-2)' : 'var(--fh-on-gold)',
            fontFamily: 'var(--font-body)',
            fontSize: 14,
            letterSpacing: 0,
            border: 'none',
            cursor: saving || !sectionHasChanges ? 'default' : 'pointer',
            boxShadow: 'none'
          }}
        >
          <UploadIcon size={16} aria-hidden="true" />
          {saving ? 'Saving...' : 'Save changes'}
        </motion.button>
      </div>
  )

  const sections = (
    <SettingsSectionContext.Provider value={activeSection}>
      <div className="fh-settings-tools">
        <nav className="fh-settings-nav" aria-label="Settings sections" ref={navRef} data-more={navMore || undefined} onScroll={measureNav}>
          {SETTINGS_SECTIONS.map((section) => {
            const dirty = dirtySections.some((item) => item.id === section.id)
            // A section is a view of this one screen, not a step: it replaces
            // the entry, so Back leaves Settings in one tap.
            return <Link key={section.id} to={`/settings?section=${section.id}`} replace aria-current={activeSection === section.id ? 'page' : undefined}>
              {section.label}{dirty && <span className="fh-settings-draft-dot" aria-label="Unsaved changes" />}
            </Link>
          })}
        </nav>
        <div className="fh-settings-tools__save">
          <div>
            <p className="fh-settings-section-description">{sectionDetails.description}</p>
            <p role="status">{saving ? 'Saving your changes' : sectionHasChanges ? `Unsaved ${sectionDetails.label.toLowerCase()} changes` : saved && savedSection === activeSection ? 'Your changes are saved' : sectionHasProfileFields ? 'No unsaved changes in this section' : 'Changes save with each action'}</p>
            {isDesktop && saveErrorNote}
            {dirtySections.some((section) => section.id !== activeSection) && <p className="fh-settings-retained-drafts">Drafts kept in {dirtySections.filter((section) => section.id !== activeSection).map((section) => section.label).join(', ')}.</p>}
          </div>
          {isDesktop && sectionHasProfileFields && saveAction}
        </div>
      </div>

      {/* BRAND */}
      <Section id="business" variants={item} title={<>Your <em>brand.</em></>} sub="Make Fieldhorse feel like your app.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <BrandField label="Display name" hint="Shown on the greeting and avatar initials.">
            <input
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="First name or full name"
            />
          </BrandField>

          <BrandField label="Company name" required error={fieldErrors.companyName}>
            <input
              type="text"
              autoComplete="organization"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Your company"
            />
          </BrandField>

          <BrandLogoPicker
            logoUrl={profile?.logo_url}
            companyName={profile?.company_name}
            fullName={profile?.full_name}
            // Throw on a failed write so the picker reports it instead of
            // toasting "Logo saved".
            onSaved={async (url: any) => {
              const { error } = await upsertProfile({ logo_url: url, logo_uploaded_at: new Date().toISOString() })
              if (error) throw error
              refresh()
            }}
            onRemoved={async () => {
              const { error } = await upsertProfile({ logo_url: null, logo_uploaded_at: null })
              if (error) throw error
              refresh()
            }}
          />
        </div>
      </Section>

      {/* CUSTOMER-FACING DETAILS, Phase 4D-2A. Branding data the
          contractor's clients see on quotes, invoices, and approval
          certificates. Saved together via the bottom Save Changes bar. */}
      <Section
        id="documents"
        variants={item}
        title={<>Customer facing <em>details.</em></>}
        sub="These details appear on your quotes, invoices and approvals. Only the company name is needed to get started. Everything else is optional and can be added anytime."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <BrandField label="Company phone" error={fieldErrors.companyPhone}>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={companyPhone}
              onChange={(e) => setCompanyPhone(e.target.value)}
              placeholder="(555) 555-0100"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Company email" error={fieldErrors.companyEmail}>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={companyEmail}
              onChange={(e) => setCompanyEmail(e.target.value)}
              placeholder="hello@yourcompany.com"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Company website" error={fieldErrors.companyWebsite}>
            <input
              type="url"
              inputMode="url"
              autoComplete="url"
              value={companyWebsite}
              onChange={(e) => setCompanyWebsite(e.target.value)}
              placeholder="yourcompany.com"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Company address" hint="One line or several. Shown on cover pages.">
            <textarea
              rows={2}
              autoComplete="street-address"
              value={companyAddress}
              onChange={(e) => setCompanyAddress(e.target.value)}
              placeholder="123 Main St, Your town, ST 00000"
              style={{ ...brandInputStyle, resize: 'vertical', lineHeight: 1.45 }}
            />
          </BrandField>

          <BrandField label="License number">
            <input
              type="text"
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="GC-12345"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Insurance / insured text" hint="Short line shown in quote trust block.">
            <input
              type="text"
              value={insuredText}
              onChange={(e) => setInsuredText(e.target.value)}
              placeholder="Insured, $2M general liability"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Default warranty text" hint="Default workmanship warranty paragraph for new quotes.">
            <textarea
              rows={3}
              value={warrantyDefault}
              onChange={(e) => setWarrantyDefault(e.target.value)}
              placeholder="One year workmanship warranty on all installed labor. Manufacturer warranties pass through to the customer."
              style={{ ...brandInputStyle, resize: 'vertical', lineHeight: 1.45 }}
            />
          </BrandField>

          <BrandField label="Default payment terms" hint="Your new quotes start with these, and you can still change them on any quote. Left blank, a quote prints the standard schedule: 50% deposit, 40% at delivery or midpoint, 10% at completion.">
            <textarea
              rows={3}
              value={quoteTermsDefault}
              onChange={(e) => setQuoteTermsDefault(e.target.value)}
              placeholder="30% deposit, balance due on completion."
              style={{ ...brandInputStyle, resize: 'vertical', lineHeight: 1.45 }}
            />
          </BrandField>

          <BrandField label="Quotes expire after (days)" error={fieldErrors.quoteExpiresDays} hint="Your new quotes get an expiry date this many days out. Left blank, a quote has no expiry until you set one.">
            <input
              type="text"
              inputMode="numeric"
              value={quoteExpiresDays}
              onChange={(e) => setQuoteExpiresDays(e.target.value)}
              placeholder="30"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField
            label="Brand accent color"
            hint="The accent color on your customer documents: quotes, invoices and statements. Leave blank to use the default."
          >
            <BrandColorEditor
              error={fieldErrors.brandAccentHex}
              value={brandAccentHex}
              onChange={setBrandAccentHex}
              companyName={companyName}
            />
          </BrandField>

          <div id="templates" style={{ scrollMarginTop: 96 }}>
            <BrandField
              label="Quote template"
              hint="The design used for every quote you preview, share, or send. Your logo and details fill in automatically."
            >
              <EstimateTemplatePicker value={estimateTemplate} onChange={setEstimateTemplate} />
            </BrandField>
          </div>
        </div>
      </Section>

      <Section id="quote-reminders" variants={item} title={<>Quote <em>follow ups.</em></>}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* The whole row is the switch's label, so a tap on its words
              turns it on or off; the switch stays the one tab stop. */}
          <label htmlFor={reminderSwitchId} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
            padding: '12px 12px', borderRadius: 10,
            background: 'var(--surface-2)', border: '1px solid var(--rule)', cursor: 'pointer'
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <span aria-hidden="true" style={{
                flexShrink: 0, width: 34, height: 34, borderRadius: 10,
                display: 'grid', placeItems: 'center',
                background: quoteFollowUpEnabled ? 'var(--v3-primary-soft)' : 'var(--v3-surface-2)',
                border: '1px solid var(--v3-border-strong)',
                color: quoteFollowUpEnabled ? 'var(--v3-primary-text)' : 'var(--v3-text-muted)'
              }}>
                <CalendarClock size={16} />
              </span>
              <span style={{ display: 'block', minWidth: 0 }}>
                <span style={{ display: 'block', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, color: 'var(--ink-strong)' }}>
                  Set reminder when quote is sent
                </span>
                <span style={{ display: 'block', fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--fh-ink-2)', marginTop: 2 }}>
                  {quoteFollowUpEnabled ? `${quoteFollowUpDays} ${quoteFollowUpDays === 1 ? 'day' : 'days'} after sending` : 'Off'}
                </span>
              </span>
            </span>
            <Switch
              id={reminderSwitchId}
              checked={quoteFollowUpEnabled}
              onCheckedChange={(on: boolean) => { hapticMedium(); setQuoteFollowUpEnabled(on) }}
              aria-label="Set a reminder when a quote is sent"
            />
          </label>

          {quoteFollowUpEnabled && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Eyebrow style={{ color: 'var(--fh-ink-2)', fontSize: 14 }}>Reminder delay</Eyebrow>
              <select
                value={quoteFollowUpDays}
                onChange={(event) => setQuoteFollowUpDays(Number(event.target.value))}
                aria-label="Quote reminder delay"
                className="fhc-field__control"
                style={{ width: 'auto', minWidth: 112 }}
              >
                {QUOTE_FOLLOW_UP_DAY_OPTIONS.map((days) => (
                  <option key={days} value={days}>{days} {days === 1 ? 'day' : 'days'}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </Section>

      {/* GETTING PAID, bring-your-own pay link. We don't integrate with
          any processor; the contractor pastes a link they already have
          (Venmo / Zelle / Square / PayPal / their own Stripe Payment
          Link) and it becomes a "Pay now" button everywhere money goes
          out. Saved with the bottom Save Changes bar. */}
      <Section
        id="payments"
        variants={item}
        title={<>Getting <em>paid.</em></>}
        sub="Paste a payment link you already use, such as Venmo, Zelle, Square, PayPal or a Stripe Payment Link. It becomes a “Pay now” button on every invoice and statement you send. Leave blank to keep collecting the way you do now."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <BrandField label="Payment link" error={fieldErrors.paymentLink} hint="The page customers land on to pay you. We don't touch the money. It goes straight to your account.">
            <input
              type="url"
              inputMode="url"
              autoComplete="off"
              value={paymentLink}
              onChange={(e) => setPaymentLink(e.target.value)}
              placeholder="venmo.com/u/yourname"
              style={brandInputStyle}
            />
          </BrandField>

          <BrandField label="Payment instructions" hint="Shown under the button: who checks are payable to, a mailing address, or a Zelle email or phone.">
            <textarea
              rows={3}
              value={paymentInstructions}
              onChange={(e) => setPaymentInstructions(e.target.value)}
              placeholder="Checks payable to your business name, or Zelle to name@example.com"
              style={{ ...brandInputStyle, resize: 'vertical', lineHeight: 1.45 }}
            />
          </BrandField>
        </div>
      </Section>

      {/* SERVICES */}
      <Section id="services" variants={item} title={<>What you <em>do.</em></>} meta={`${services.length} picked`}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {SERVICES.map((s) => {
            const isOn = services.includes(s)
            return (
              <button
                key={s}
                type="button"
                onClick={() => toggleService(s)}
                aria-pressed={isOn}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: isOn ? '1px solid rgba(201,150,58,0.4)' : '1px solid var(--rule)',
                  background: isOn ? 'rgba(201,150,58,0.14)' : 'var(--surface-2)',
                  color: isOn ? 'var(--v3-primary-text)' : 'var(--ink-muted)',
                  fontFamily: 'var(--font-body)',
                  fontSize: 14,
                  minHeight: 44,
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 160ms ease'
                }}
              >
                {s}
              </button>
            )
          })}
        </div>
      </Section>

      {/* RATE CARD, per-tenant overrides for the AI bid engine. Edits
          persist to fh_rate_cards (migration 026); Bid.jsx loads the
          merged view on mount via loadUserRateCard(). */}
      <Section id="rates" variants={item} title={<>Your <em>rates.</em></>} sub="Override the AI quote defaults or add trades you bid often.">
        <RateCardEditor />
      </Section>

      {/* MARKET PIN, 5/17 audit fix: surface the city name reverse-geocoded
          from the saved coords ("Murfreesboro, TN") instead of the raw
          LAT/LON pair the audit called out as unfriendly. Raw coords stay
          available as muted secondary text so the operator can still
          eyeball precision when needed. */}
      <Section id="work-location" variants={item} title={<>Where you <em>work.</em></>}>
        {/* /settings#location lands here: the weather slots link to it
            when the company has no pinned spot. */}
        <div id="location" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', scrollMarginTop: 96 }}>
          <div style={{
            flex: 1,
            minWidth: 180,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            padding: '12px 12px',
            borderRadius: 10,
            background: 'var(--surface-2)',
            border: '1px solid var(--rule)'
          }}>
            <Eyebrow style={{ color: 'var(--fh-ink-2)', fontSize: 14 }}>
              Service area
            </Eyebrow>
            <span style={{
              fontFamily: 'var(--font-body)',
              fontSize: 14,
              fontWeight: 600,
              color: 'var(--ink-strong)',
              lineHeight: 1.2
            }}>
              {profile?.location_lat
                ? (locationLabel || 'Locating…')
                : 'Not pinned'}
            </span>
            {profile?.location_lat && (
              <span style={{
                fontFamily: 'var(--font-body)',
                fontSize: 14,
                color: 'var(--ink-faint)',
                fontVariantNumeric: 'tabular-nums',
                letterSpacing: 0
              }}>
                {profile.location_lat.toFixed(3)}, {profile.location_lon?.toFixed(3) || '\u2003'}
              </span>
            )}
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={pinLocation}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 12px', borderRadius: 10, background: 'rgba(201,150,58,0.08)', border: '1px solid rgba(201,150,58,0.25)', color: 'var(--v3-primary-text)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
          >
            <MapPin size={16} />
            {profile?.location_lat ? 'Repin' : 'Pin location'}
          </motion.button>
        </div>
      </Section>

      {/* GOOGLE CALENDAR: booked calls and visits go to the company's
          calendar and its busy times close booking slots (plan Task 7).
          Only where the agents are on, for owners and admins
          (CalendarSettingsGate). The Google callback returns to #calendar. */}
      <CalendarSettingsGate>
        <Section id="calendar" variants={item} title={<>Your <em>calendar.</em></>}>
          <GoogleCalendarConnect />
        </Section>
      </CalendarSettingsGate>

      {/* APPEARANCE: Auto, Day and Night (spec section 10). Auto turns to
          Night at sunset where the company works. */}
      <Section
        id="appearance"
        variants={item}
        title={<>Built for <em>daylight.</em></>}
        sub="Day reads in direct sun. Night is easy on the eyes after dark. Auto switches at sunset."
      >
        <ThemeModeControl label="Day and Night" />
      </Section>

      {/* ACCOUNT */}
      <Section
        id="notifications"
        variants={item}
        title={<>On your <em>lock screen.</em></>}
        sub="Get pinged the moment a quote is approved or a new lead lands."
      >
        <PushRow userId={user?.id} />
      </Section>

      <Section id="account" variants={item} title={<>Your <em>session.</em></>}>
        {/* Workspace picker; renders nothing for a single company. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <OrgSwitcher />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, color: 'var(--ink-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {user?.email}
              </div>
              <div style={{ fontSize: 14, color: 'var(--fh-ink-2)', marginTop: 2 }}>Signed in</div>
            </div>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={handleSignOut} className="fh-press-instant"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 10, background: 'rgba(192,57,43,0.12)', border: '1px solid rgba(192,57,43,0.35)', color: 'var(--v3-danger-text)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
            >
              <LogOut size={14} />
              Sign out
            </motion.button>
          </div>
        </div>
        <DeleteAccountRow onDone={handleSignOut} />
      </Section>

      {/* DEV · CLEANUP */}
      {canWipe && (
        <Section
          id="sample-data"
          variants={item}
          title={<>Remove <em>sample data.</em></>}
          meta="Demo"
          metaTone="red"
        >
          <p style={{ margin: 0, color: 'var(--ink-muted)', fontFamily: 'var(--font-body)', fontSize: 14 }}>
            Clears the example customers, jobs, and activity that were loaded to show you around. It removes only sample data. Your own customers and jobs are never touched.
          </p>
          <div style={{ marginTop: 10 }}>
            {!confirmWipe ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => setConfirmWipe(true)} className="fh-press-instant"
                disabled={wiping}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 12px', borderRadius: 10, background: 'rgba(192,57,43,0.12)', border: '1px solid rgba(192,57,43,0.35)', color: 'var(--v3-danger-text)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
              >
                <Trash2 size={14} />
                Remove sample data
              </motion.button>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setConfirmWipe(false)}
                  disabled={wiping}
                  style={{ padding: '12px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={wipeTestData}
                  disabled={wiping}
                  style={{ padding: '12px 12px', borderRadius: 10, background: 'var(--fh-danger)', border: 'none', color: 'var(--raw-linen)', fontFamily: 'var(--font-display)', fontSize: 14, letterSpacing: 0, cursor: 'pointer', boxShadow: '0 6px 16px rgba(192,57,43,0.4)' }}
                >
                  {wiping ? 'Removing…' : 'Remove sample data'}
                </motion.button>
              </div>
            )}
            {wipeResult && (
              <p style={{ margin: '10px 0 0', color: wipeResult.startsWith("Couldn't") ? 'var(--v3-danger-text)' : 'var(--v3-success-text)', fontSize: 14, fontFamily: 'var(--font-body)' }}>
                {wipeResult}
              </p>
            )}
          </div>
        </Section>
      )}

      {!isDesktop && sectionHasProfileFields && (sectionHasChanges || saving || (saved && savedSection === activeSection)) && saveAction}
    </SettingsSectionContext.Provider>
  )

  if (isDesktop) {
    return (
      <Suspense fallback={null}><SnowSettingsBuild
        userEmail={user?.email}
        companyName={companyName}
        companyReady={companyReady}
        brandReady={brandReady}
        servicesCount={services.length}
        hasLogo={hasLogo}
        hasLocation={hasLocation}
        optionalItems={optionalItems}
        onSignOut={async () => { await signOut(); navigate('/login', { replace: true }) }}
      >
        {sections}
      </SnowSettingsBuild></Suspense>
    )
  }

  return (
    <motion.div
      className="fh-screen fh-settings" variants={stagger} initial="hidden" animate="show" style={{ paddingBottom: sectionSaveError ? 136 : hasUnsavedChanges || saving || saved ? 56 : 0, position: 'relative' }}
      onKeyDown={(event) => {
        // Enter in a field saves the section, so the keyboard can stay up.
        if (!isEnterToSave(event) || !sectionHasProfileFields || !sectionHasChanges || saving) return
        event.preventDefault()
        void save()
      }}
    >
      {/* HEADER */}
      <motion.div variants={item} style={{ padding: '4px 24px 12px' }}>
        <div className="fh-settings-head">
          <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
          <Eyebrow>
            Account
          </Eyebrow>
        </div>
        <h1 style={{ margin: '4px 0 0', fontSize: 'var(--fh-type-page)', lineHeight: 1.1, letterSpacing: 0, fontWeight: 600, color: 'var(--ink-strong)' }}>
          Settings
        </h1>
      </motion.div>
      {sections}
    </motion.div>
  )
}

/* Push notifications row. Three device states:
   - ready          → Enable / Enabled toggle
   - needs-install  → iOS Safari tab: push only works once the app is
                      added to the Home Screen, so say exactly that
   - unsupported    → hide the noise, show a quiet dash */
function PushRow({ userId }: { userId?: string }) {
  const support = pushSupport()
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => { pushEnabled().then(setEnabled) }, [])

  async function toggle() {
    if (busy || !userId) return
    setBusy(true)
    try {
      if (enabled) {
        await disablePush()
        setEnabled(false)
        toastSuccess('Push off', 'This device will stay quiet')
      } else {
        const r = await enablePush(userId)
        if (r === 'enabled') {
          setEnabled(true)
          toastSuccess('Push on', "You'll get pinged on this device")
        } else if (r === 'denied') {
          toastError('Notifications blocked', 'Allow notifications for Fieldhorse in system settings')
        } else {
          toastError("Couldn't enable push", 'Try again in a minute')
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const rowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)' } as const

  if (support === 'needs-install') {
    return (
      <div style={rowStyle}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, color: 'var(--ink-strong)' }}>
            Add to Home Screen first
          </div>
          <div style={{ fontSize: 14, color: 'var(--fh-ink-2)', marginTop: 2 }}>
            iPhone: Share → Add to Home Screen, then open Fieldhorse from the icon and flip this on.
          </div>
        </div>
      </div>
    )
  }

  if (support === 'unsupported') {
    return (
      <div style={rowStyle}>
        <div style={{ fontSize: 14, color: 'var(--fh-ink-2)', fontFamily: 'var(--font-body)' }}>
          This browser doesn't support push notifications.
        </div>
      </div>
    )
  }

  return (
    <div style={rowStyle}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, color: 'var(--ink-strong)' }}>
          Push notifications
        </div>
        <div style={{ fontSize: 14, color: 'var(--fh-ink-2)', marginTop: 2 }}>
          {enabled ? 'On for this device' : 'Off. Approvals and new leads stay silent'}
        </div>
      </div>
      <motion.button
        type="button"
        whileTap={{ scale: 0.97 }}
        onClick={toggle} className="fh-press-instant"
        disabled={busy || !userId}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 10,
          background: enabled ? 'var(--v3-surface-2)' : 'var(--v3-primary-soft)',
          border: enabled ? '1px solid var(--v3-border-strong)' : '1px solid color-mix(in srgb, var(--v3-primary) 40%, transparent)',
          color: enabled ? 'var(--v3-text-muted)' : 'var(--v3-primary-text)',
          fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer',
          opacity: busy ? 0.6 : 1
        }}
      >
        <Bell size={14} />
        {busy ? 'Working…' : enabled ? 'Turn off' : 'Enable'}
      </motion.button>
    </div>
  )
}

function Section({ id, variants, title, sub, meta, metaTone, children }: any) {
  const headingId = useId()
  const activeSection = useContext(SettingsSectionContext)
  const hidden = settingsSectionFor(id || 'account') !== activeSection
  const metaBg = metaTone === 'red'
    ? { background: 'var(--v3-danger-soft)', border: '1px solid color-mix(in srgb, var(--v3-danger) 40%, transparent)', color: 'var(--v3-danger-text)' }
    : { background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border-strong)', color: 'var(--v3-text-muted)' }
  return (
    <motion.section
      variants={variants}
      className="v3-section fh-settings-section"
      id={id}
      aria-labelledby={headingId}
      hidden={hidden}
      tabIndex={-1}
      style={{ margin: '0 var(--v3-gutter) 14px', display: hidden ? 'none' : undefined }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: sub ? 4 : 10, gap: 12 }}>
        <h2
          id={headingId}
          style={{ margin: 0, fontSize: 20, lineHeight: 1.15, letterSpacing: 0, fontWeight: 600, color: 'var(--v3-text)' }}
        >
          {renderSectionTitle(title)}
        </h2>
        {meta && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '4px 8px',
              borderRadius: 10,
              fontFamily: 'var(--font-body)',
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: 0,
              ...metaBg
            }}
          >
            {meta}
          </span>
        )}
      </div>
      {sub && (
        <p style={{ margin: '0 0 12px', fontSize: 14, color: 'var(--fh-ink-2)', fontFamily: 'var(--font-body)', lineHeight: 1.5 }}>
          {sub}
        </p>
      )}
      {children}
    </motion.section>
  )
}

function renderSectionTitle(node: any) {
  // node is a React fragment with <em> around the accent word.
  // Wrap the <em> in a span with the italic gradient class so the rendered word is gold-italic.
  if (node && node.props && Array.isArray(node.props.children)) {
    return node.props.children.map((child: any, i: any) => {
      if (child && child.type === 'em') {
        return <span key={i}>{child.props.children}</span>
      }
      return child
    })
  }
  return node
}

function Meta({ label, value }: any) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', minWidth: 80 }}>
      <Eyebrow style={{ color: 'var(--fh-ink-2)', fontSize: 14 }}>{label}</Eyebrow>
      <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, letterSpacing: 0, color: 'var(--ink-strong)' }}>{value}</span>
    </div>
  )
}

// One Settings field in the design system Field's look (components/fh/Field):
// the label above, a paper field with the strong edge, the help below. A
// single input, textarea or select child becomes the labelled control and
// takes the field class, so a field added here needs no styles of its own.
//
// The Field's rules hold here too. A field the profile cannot save without
// (required) says Required at the right of its label and nothing marks an
// optional one (forms-16). The keyboard capitalises each word of a name or
// an address and offers the email, phone or web keys, from the label and
// type (forms-21). A phone reads (615) 555-0142 when it is not being typed
// in (forms-15); Settings' own check, which takes a number in letters,
// says when one is wrong.
function BrandField({ label, hint, required, error, children }: any) {
  const autoId = useId()
  const [typing, setTyping] = useState(false)
  const isDirectField = ['input', 'textarea', 'select'].includes(children?.type)
  const labelId = `${autoId}label`
  const controlId = children?.props?.id ?? `${autoId}field`
  const messageId = `${autoId}message`
  const hasError = Boolean(error) && isDirectField
  const labelText = <span>{label}</span>
  const mark = required ? <span className="fhc-field__required" aria-hidden="true">Required</span> : null
  // An error replaces the help, as in the design system Field, and is read
  // out politely when it appears after a save.
  const message = (
    <div className="fhc-field__message" aria-live="polite">
      {hasError ? (
        <p id={messageId} className="fhc-field__error"><Icon icon={CircleAlert} size={18} /><span>{error}</span></p>
      ) : hint ? <p id={messageId} className="fhc-field__helper">{hint}</p> : null}
    </div>
  )
  if (!isDirectField) {
    return (
      <div role="group" aria-labelledby={labelId} className="fhc-field">
        {mark ? <div className="fhc-field__head"><span id={labelId} className="fhc-field__label">{labelText}</span>{mark}</div>
          : <span id={labelId} className="fhc-field__label">{labelText}</span>}
        {children}
        {message}
      </div>
    )
  }
  const own = children.props
  const hints = children.type === 'select' ? {} : keyboardHints(own.type, label) as Record<string, unknown>
  const tel = children.type === 'input' && own.type === 'tel'
  const control = cloneElement(children, {
    ...Object.fromEntries(Object.entries(hints).filter(([key]) => own[key] === undefined)),
    ...(tel ? {
      value: typing ? own.value : phoneAtRest(own.value),
      onFocus: (e: any) => { setTyping(true); own.onFocus?.(e) },
      onBlur: (e: any) => { setTyping(false); own.onBlur?.(e) }
    } : null),
    id: controlId,
    className: cx('fhc-field__control', children.type === 'textarea' && 'fhc-field__control--multiline', own.className),
    'aria-required': required ? true : undefined,
    'aria-invalid': hasError || undefined,
    'aria-describedby': cx(own['aria-describedby'], hint || hasError ? messageId : undefined) || undefined,
  })
  const labelEl = <label className="fhc-field__label" htmlFor={controlId}>{labelText}</label>
  return (
    <div className={cx('fhc-field', hasError && 'is-invalid')}>
      {mark ? <div className="fhc-field__head">{labelEl}{mark}</div> : labelEl}
      {control}
      {message}
    </div>
  )
}

// The field look comes from the fhc-field__control class; this only keeps a
// control from overflowing its row.
const brandInputStyle: import('react').CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box'
}

/**
 * Brand color editor, native color picker + hex input + live preview
 * strip showing how the chosen color will render on customer facing
 * surfaces (top rule, status pill, eyebrow, hero money number).
 *
 * Validation is deferred to save() so the editor stays permissive
 * while the operator's typing, the picker + preset palette can only
 * emit valid hex, but the manual hex input could be mid-type.
 */
const COLOR_PRESETS = [
  { hex: '#C9963A', name: 'FieldGold (default)' },
  { hex: '#5C5C5C', name: 'Slate' },
  { hex: '#2D7A4F', name: 'Forest' },
  { hex: '#C0392B', name: 'Brick' },
  { hex: '#141414', name: 'Onyx' }
]

// The database check on profiles.estimate_template (migration 031) only allows
// the first four keys, so saving 'fieldhorse' would fail the whole Settings
// save. The Fieldhorse choice stays hidden until a migration adds the key,
// then this flag turns to true (D22 in the redesign spec).
const FIELDHORSE_TEMPLATE_SAVES = false

const ESTIMATE_TEMPLATES = [
  { key: 'classic',   name: 'Classic',   blurb: 'Editorial dark accent layout grouped by trade.', swatch: ['#141414', '#C9963A', '#F2EDE4'] },
  { key: 'slate',     name: 'Slate',     blurb: 'Gray header bar, From/For blocks, itemized rows.', swatch: ['#5C5C5C', '#F2EDE4', '#F2EDE4'] },
  { key: 'mint',      name: 'Mint',      blurb: 'Large green QUOTE wordmark, itemized rows.', swatch: ['#2D7A4F', '#F2EDE4', '#F2EDE4'] },
  { key: 'editorial', name: 'Editorial', blurb: 'Sand and serif, with scope of work and cost breakdown sections.', swatch: ['#F2EDE4', '#C9963A', '#141414'] },
  { key: 'fieldhorse', name: 'Fieldhorse', blurb: 'Phone first quote page with your job photo, a total, three steps and an Approve button. Customers see it on their quote link.', swatch: ['#16140F', '#C9963A', '#F2EDE4'] }
]

function EstimateTemplatePicker({ value, onChange }: any) {
  const selected = value || 'classic'
  const choices = ESTIMATE_TEMPLATES.filter((t) => t.key !== 'fieldhorse' || FIELDHORSE_TEMPLATE_SAVES || selected === 'fieldhorse')
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 }}>
      {choices.map((t) => {
        const on = selected === t.key
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onChange(t.key)}
            aria-pressed={on}
            style={{
              textAlign: 'left',
              padding: 12,
              borderRadius: 10,
              cursor: 'pointer',
              background: on ? 'var(--v3-primary-soft, rgba(201, 150, 58,0.12))' : 'var(--surface, transparent)',
              border: on ? '2px solid var(--v3-primary, #C9963A)' : '1px solid var(--rule)',
              display: 'flex', flexDirection: 'column', gap: 8
            }}
          >
            <div style={{ display: 'flex', gap: 4 }}>
              {t.swatch.map((c, i) => (
                <span key={i} style={{ width: 22, height: 22, borderRadius: 10, background: c, border: '1px solid rgba(20, 20, 20,0.08)' }} />
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>{t.name}</span>
              {on && <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: 0, color: 'var(--v3-primary-text)' }}>Selected</span>}
            </div>
            <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.4, color: 'var(--fh-ink-2)' }}>{t.blurb}</span>
          </button>
        )
      })}
    </div>
  )
}

function BrandColorEditor({ value, onChange, companyName, error }: any) {
  const errorId = useId()
  const v = (value || '').trim()
  const isHex = /^#[0-9a-fA-F]{6}$/.test(v)
  const previewColor = isHex ? v : '#C9963A'
  const usingDefault = !isHex

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Input row: color picker swatch + hex text input + reset */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <label
          aria-label="Pick brand color"
          style={{
            position: 'relative',
            width: 44, height: 44, borderRadius: 10,
            background: previewColor,
            border: '1px solid var(--rule)',
            cursor: 'pointer',
            flexShrink: 0,
            boxShadow: 'inset 0 1px 0 var(--v3-border-mid)'
          }}
        >
          <input
            type="color"
            aria-label="Pick brand color"
            value={isHex ? v : '#C9963A'}
            onChange={(e) => onChange(e.target.value)}
            style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
          />
        </label>
        <input
          type="text"
          value={v}
          aria-label="Brand color hex code"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#C9963A"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="fhc-field__control"
          style={{
            ...brandInputStyle,
            flex: 1,
            fontFamily: 'var(--font-mono, var(--font-body))',
            fontVariantNumeric: 'tabular-nums',
            textTransform: 'lowercase',
            ...(error ? { borderColor: 'var(--fh-danger)' } : null)
          }}
        />
        {v && (
          <button
            type="button"
            onClick={() => onChange('')}
            style={{
              padding: '8px 12px', borderRadius: 10,
              background: 'transparent', border: '1px solid var(--rule)',
              color: 'var(--ink-muted)', fontFamily: 'var(--font-body)',
              fontSize: 14, fontWeight: 600, cursor: 'pointer'
            }}
          >
            Reset
          </button>
        )}
      </div>

      {error && (
        <p id={errorId} className="fhc-field__error"><Icon icon={CircleAlert} size={18} /><span>{error}</span></p>
      )}

      {/* Preset palette, common contractor brand colors */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {COLOR_PRESETS.map((p) => {
          const isOn = isHex && v.toLowerCase() === p.hex.toLowerCase()
          return (
            <button
              key={p.hex}
              type="button"
              onClick={() => onChange(p.hex)}
              aria-label={`Use ${p.name}`}
              aria-pressed={isOn}
              title={p.name}
              style={{
                width: 44, height: 44, borderRadius: 10,
                background: p.hex,
                border: isOn ? '2px solid var(--ink-strong)' : '1px solid var(--rule)',
                cursor: 'pointer',
                padding: 0
              }}
            />
          )
        })}
      </div>

      {/* Live preview, shows how the chosen color renders on the
          three most identity-loaded customer-visible surfaces. */}
      <div style={{
        marginTop: 4,
        padding: '12px 16px',
        background: '#F2EDE4',
        border: '1px solid #F2EDE4',
        borderRadius: 10,
        display: 'flex', flexDirection: 'column', gap: 12
      }}>
        {/* Top rule */}
        <div style={{ height: 3, background: previewColor, borderRadius: 10 }} />
        {/* Eyebrow + hero number row */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <Eyebrow as="div" style={{ color: previewColor }}>
              Invoice
            </Eyebrow>
            <div style={{
              fontFamily: 'var(--font-display)',
              fontSize: 20, fontWeight: 600,
              letterSpacing: 0,
              color: '#141414', marginTop: 2
            }}>
              {companyName || 'My company'}
            </div>
          </div>
          {/* Status pill */}
          <Eyebrow style={{ padding: '4px 8px', borderRadius: 10, background: `color-mix(in srgb, ${previewColor} 16%, white)`, border: `1px solid ${previewColor}`, color: previewColor }}>
            Sample
          </Eyebrow>
        </div>
        {/* Hero money */}
        <div style={{
          fontFamily: 'var(--font-serif, Georgia, serif)',
          fontSize: 24, fontWeight: 600, letterSpacing: 0,
          color: previewColor, lineHeight: 1
        }}>
          $24,400
        </div>
      </div>

      {usingDefault && (
        <span style={{
          fontFamily: 'var(--font-body)', fontSize: 14,
          color: 'var(--ink-faint, var(--ink-muted))'
        }}>
          Using the Fieldhorse default. Pick a preset, paste a hex (e.g. <code>#5C5C5C</code>), or tap the swatch to choose your own.
        </span>
      )}
    </div>
  )
}
