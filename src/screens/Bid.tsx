import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Copy, Check, FileText, Briefcase, BookmarkPlus, Star, Trash2, X } from 'lucide-react'
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import BuildTopbar from '../components/desktop/BuildTopbar.tsx'
import { RATE_CARD, TRADE_LABELS, loadUserRateCard } from '../lib/rateCard.ts'
import { claudeMessage } from '../lib/anthropic.ts'
import { JOB_TYPES } from '../lib/jobTypes.ts'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { hapticMedium, hapticSuccess } from '../lib/haptics.ts'
import { useFhMotion } from '../lib/motion.ts'
import { getActiveOrgId, supabase } from '../lib/supabase.ts'
import { useClientsBundle, useEstimateTemplates, useInvalidateEstimateTemplates } from '../lib/queries.ts'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { estimateDraftKey } from './estimates/estimateDraft.ts'
import { invalidateAfterQuoteWrite } from '../lib/quotes.ts'
import { draftAttempt, saveQuoteDraft, type DraftAttempt } from './estimates/quoteDraft.ts'
import { lineTotal } from '../lib/quoteMoney.ts'
import { newQuoteDefaults } from '../lib/quoteDefaults.ts'
import { recordRoute } from '../lib/records.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import CountUp from '../components/fx/CountUp.tsx'
import SectionHeader from '../components/v3/SectionHeader.tsx'
import { FilterPill, Eyebrow } from '../components/v3'
import { useArmedId } from '../lib/secondTap.ts'
import ScopeAssist from './estimates/ScopeAssist.tsx'
import CostEditor, { editableCosts, type CostRows } from './estimates/CostEditor.tsx'
import { normalizeBid, priceWork, type CostBasis } from './estimates/estimatePricing.ts'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useActiveCompany } from '../lib/queries.ts'
import { onlyActiveCompany } from '../lib/activeCompany.ts'
import { updateProfilePreferences } from '../lib/profilePreferences.ts'
import { changeTemplatePreferences, templatePreferences, updatedLabel, type TemplatePreferences } from './estimates/estimateLibrary.ts'
import QuoteLibrary from './estimates/QuoteLibrary.tsx'
import DataErrorState from '../components/DataErrorState.tsx'
import { plainError } from '../lib/serviceErrors.ts'
import DraftRestored from '../components/DraftRestored.tsx'
import { keepEdit, useEditDraft } from '../lib/useEditDraft.ts'


// White-label: internal-only tool but no app-attributable phrasing
// just in case any of the output is shown to a customer downstream.
const SYSTEM = `You are an estimating assistant for a contractor's business. Given a scope description, return JSON with: summary (short customer facing title), line_items (array of {name, qty, unit, rate_low, rate_high, notes}), assumptions (array of strings), risks (array of strings). Rates are unit costs before profit. Use positive quantities and valid cost ranges. Never include internal prices, margin, instructions or job notes in the summary, names or units. Do not infer dimensions from site observations. Flag any uncertain quantities under assumptions. Use rates from the provided rate card when possible. Tailor line items to the job_type category provided (new build, renovation, addition, kitchen, bath, concrete, outdoor living, insurance, roofing). Never mention any platform, app, or tool by name in your output. Return ONLY JSON.`

function money(value: unknown) {
  const amount = Number(value || 0)
  return amount.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 })
}
function formatThousands(n: any) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }) }
function capitalize(s: any) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : '' }

type BidResult = ReturnType<typeof normalizeBid> & { inputs: string; needsReview?: boolean }

const EMPTY_ESTIMATE = {
  scope: '', jobType: '', clientName: '', marginPct: 25, basis: 'midpoint' as CostBasis,
  picks: [] as string[], bid: null as BidResult | null, attempt: null as DraftAttempt | null,
  costRows: null as CostRows | null
}

export default function Bid() {
  const { user } = useAuth()
  const membership = useMembership()
  const draftKey = estimateDraftKey(user?.id, membership)
  if (!draftKey) {
    if (!membership.loading && membership.error) {
      return <DataErrorState title="Could not load workspace" onRetry={membership.refresh} />
    }
    return <div role="status">Loading workspace…</div>
  }
  // Reset review state, pending voice input and photos on every switch.
  return <BidWorkspace key={draftKey} draftKey={draftKey} orgId={membership.orgId} />
}

function BidWorkspace({ draftKey, orgId }: { draftKey: string; orgId: string | null }) {
  const { user } = useAuth()
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const isCurrent = () => mounted.current && getActiveOrgId() === orgId
  const { profile, refresh: refreshProfile } = useProfile()
  const company = useActiveCompany()
  const [searchParams, setSearchParams] = useSearchParams()
  const workspaceView = searchParams.get('view') === 'quotes' ? 'quotes' : searchParams.get('view') === 'templates' ? 'templates' : 'builder'
  function setWorkspaceView(view: string) {
    const next = new URLSearchParams(searchParams)
    next.set('view', view)
    setSearchParams(next, { replace: true })
  }
  const [templateSaving, setTemplateSaving] = useState<string | null>(null)
  const [libraryFilter, setLibraryFilter] = useState('all')
  async function saveTemplatePreference(id: string, patch: Partial<TemplatePreferences>) {
    if (!user?.id || templateSaving) return
    setTemplateSaving(id)
    try {
      await updateProfilePreferences(user.id, current => changeTemplatePreferences(current, id, patch))
      await refreshProfile()
      toastSuccess('Library updated')
    } catch (error) { toastError('Could not update library', plainError(error, 'Try again.')) }
    finally { setTemplateSaving(null) }
  }
  // Deleting a template takes a second tap on the same button (D57).
  const deleteTap = useArmedId()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const saving = useRef(false)
  const estimate = useEditDraft(draftKey, EMPTY_ESTIMATE, { from: draftKey })
  const { scope, jobType, clientName, marginPct, basis, bid, picks, attempt, costRows } = estimate.form
  const editingCosts = costRows !== null
  const setBid = (value: BidResult) => estimate.set('bid', value)
  const setScope = (value: string) => estimate.set('scope', value)
  const setJobType = (value: string) => estimate.set('jobType', value)
  const setClientName = (value: string) => estimate.set('clientName', value)
  const setMarginPct = (value: number) => estimate.set('marginPct', value)
  const setBasis = (value: CostBasis) => estimate.set('basis', value)
  const [reviewed, setReviewed] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const [pushing, setPushing] = useState(false)
  // The quote the bid becomes needs a client (SPEC D59): typed here, picked
  // from the roster by name, or made in place when the name matches nobody.
  const { data: clientsBundle } = useClientsBundle(user?.id)
  const clients = clientsBundle?.clients ?? []
  // Templates library (migration 024). Loaded via TanStack Query and
  // invalidated after every save/delete so the picker stays fresh.
  const templateQueryState = useEstimateTemplates(user?.id)
  const templates = useMemo(() => onlyActiveCompany(templateQueryState.data || [], company), [templateQueryState.data, company])
  const fetchTemplates = useInvalidateEstimateTemplates()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [templateQuery, setTemplateQuery] = useState('')
  const [templateType, setTemplateType] = useState('')
  const templateTypes = useMemo(() => Array.from(new Set(templates.map(template => template.job_type || 'Uncategorized'))).sort(), [templates])
  const matchingTemplates = useMemo(() => {
    const needle = templateQuery.trim().toLocaleLowerCase()
    return templates.filter(template => (libraryFilter === 'all' || (libraryFilter === 'favorites' ? templatePreferences(profile?.preferences, template.id).favorite : templatePreferences(profile?.preferences, template.id).category === libraryFilter))
      && (!templateType || (template.job_type || 'Uncategorized') === templateType)
      && (!needle || [template.name, template.description, template.job_type, JSON.stringify(template.line_items)]
        .filter(Boolean).join(' ').toLocaleLowerCase().includes(needle)))
      .sort((a, b) => Number(templatePreferences(profile?.preferences, b.id).favorite) - Number(templatePreferences(profile?.preferences, a.id).favorite))
  }, [templates, templateQuery, templateType, libraryFilter, profile?.preferences])
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [templateNamePrompt, setTemplateNamePrompt] = useState('')
  // Merged rate card (seed defaults + user overrides + custom trades).
  // Falls back to RATE_CARD before load resolves so the screen is
  // usable instantly on first paint.
  const [userRates, setUserRates] = useState(() => {
    const m: Record<string, any> = {}
    for (const [k, v] of Object.entries(RATE_CARD)) m[k] = { ...v, label: TRADE_LABELS[k] || k }
    return m
  })

  // Fetch user rate-card overrides once per session. Falls back silently
  // to the seed defaults on error.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!user?.id) return
      const { merged } = await loadUserRateCard(user.id)
      if (!cancelled) setUserRates(merged)
    })()
    return () => { cancelled = true }
  }, [user?.id])

  const total = useMemo(() => bid ? priceWork(bid.line_items, marginPct, basis) : null, [bid, marginPct, basis])
  const inputs = JSON.stringify([scope, jobType, picks])
  const changed = bid && inputs !== bid.inputs
  const canExport = !generating && !editingCosts && ((!bid?.needsReview && !changed) || reviewed)

  function buildFromRates() {
    if (picks.some(t => !userRates[t])) {
      toastError('Check your trades', 'One rate could not be loaded. Choose trades again.')
      return
    }
    if (!picks.length) {
      toastError('Choose at least one trade', 'Select work under Trades on job.')
      return
    }
    const draft = normalizeBid({
      summary: jobType ? `${capitalize(jobType)} project` : picks.map(t => userRates[t].label).join(', '),
      line_items: picks.map(t => ({
        name: userRates[t].label || TRADE_LABELS[t] || t, qty: 1, unit: userRates[t].unit,
        rate_low: userRates[t].low, rate_high: userRates[t].high
      }))
    })
    if (!priceWork(draft.line_items, marginPct, basis)) {
      toastError('Check your rate card', 'Each selected trade needs a valid cost range.')
      return
    }
    setErr('')
    setReviewed(false)
    estimate.set('costRows', editableCosts(draft.line_items))
    setBid({ ...draft, inputs, needsReview: true })
  }

  async function generate() {
    if (!scope.trim() || generating || editingCosts || pushing) return
    setGenerating(true)
    setReviewed(false)
    setErr('')
    try {
      const rateText = Object.keys(userRates)
        .map((k) => `${k}: $${userRates[k].low} to $${userRates[k].high} per ${userRates[k].unit}`)
        .join('; ')
      const res = await claudeMessage({
        system: `${SYSTEM}\n\nRate card: ${rateText}`,
        messages: [{
          role: 'user',
          content: `Job type: ${jobType || 'unspecified'}\nScope: ${scope}\nPre-checked trades: ${picks.join(', ') || 'none'}`
        }],
        maxTokens: 1400
      })
      if (!isCurrent()) return
      const text = res?.content?.[0]?.text || ''
      const match = text.match(/\{[\s\S]*\}/)
      if (match) {
        const parsedBid = normalizeBid(JSON.parse(match[0]))
        const priced = priceWork(parsedBid.line_items, marginPct, basis)
        if (!priced) {
          setErr('Missing quantities or invalid costs. Check your scope and try again.')
          return
        }
        setBid({ ...parsedBid, inputs, needsReview: true })
        hapticSuccess()
        toastSuccess('Quote ready', money(priced.price))
      } else {
        setErr('AI returned no structured quote')
      }
    } catch (e: any) {
      if (!isCurrent()) return
      console.error('[bid] generate failed:', e)
      setErr(plainError(e, 'The quote could not be made. Try again.'))
    } finally {
      setGenerating(false)
    }
  }

  function togglePick(t: any) {
    if (!pushing) estimate.set('picks', picks.includes(t) ? picks.filter(x => x !== t) : [...picks, t])
  }

  // Draft only. Sending requires a separate action in the quote editor.
  async function pushToJob() {
    if (!bid || !total || !user?.id || !isCurrent() || saving.current || !canExport) return
    const name = clientName.trim()
    if (!name) {
      toastError('Name the customer first', 'Type who this quote is for. A new name makes a new customer.')
      return
    }
    saving.current = true
    setPushing(true)
    try {
      const input = {
        userId: user.id, orgId, name, jobType: jobType || null, pricing: total,
        title: bid.summary || (jobType ? `${capitalize(jobType)} project` : 'New quote'),
        section: TRADE_LABELS[picks[0]] || 'Scope'
      }
      const next = draftAttempt(input, newQuoteDefaults(profile?.preferences), attempt)
      // Store IDs before the first network request, even if the tab closes
      // before React's next effect runs. A retry reuses this exact request.
      estimate.set('attempt', next)
      keepEdit(draftKey, { ...estimate.form, attempt: next }, EMPTY_ESTIMATE, draftKey)
      const saved = await saveQuoteDraft(input, next, isCurrent)
      if (!isCurrent()) return
      invalidateAfterQuoteWrite(queryClient, saved)
      hapticSuccess()
      estimate.done()
      toastSuccess('Pushed to a new quote',
        `${total.items.length} line item${total.items.length === 1 ? '' : 's'} added, ${money(total.price)}`)
      navigate(recordRoute('quote', saved.quoteId))
    } catch (e: unknown) {
      if (!isCurrent()) return
      toastError('Could not confirm your quote', plainError(e, 'Your draft stays here. Retry to check saved items.'))
    } finally {
      saving.current = false
      setPushing(false)
    }
  }

  // Save the current bid output as a reusable template. Naming is
  // a quick in-page prompt, the operator types the template name
  // inline and hits save. Cancel resets the prompt without writing.
  async function saveAsTemplate() {
    if (!bid || !total || !user?.id || savingTemplate || editingCosts) return
    const name = (templateNamePrompt || '').trim()
      || bid.summary
      || (jobType ? `${capitalize(jobType)} template` : 'Untitled quote')
    setSavingTemplate(true)
    try {
      const { error } = await supabase.from('fh_estimate_templates').insert({
        user_id: user.id,
        org_id: orgId,
        name,
        description: bid.summary || null,
        job_type: jobType || null,
        line_items: bid.line_items || [],
        total_low: total.low,
        total_high: total.high
      })
      if (error) throw error
      hapticSuccess()
      toastSuccess('Saved to templates', name)
      setTemplateNamePrompt('')
      await fetchTemplates()
    } catch (e: any) {
      toastError("Couldn't save template", plainError(e, 'Try again.'))
    } finally {
      setSavingTemplate(false)
    }
  }

  // Load a saved template into the current bid state, skips the AI
  // round trip entirely. The operator can refine + push to a job
  // from there as if they'd just generated it.
  function loadTemplate(t: any) {
    if (generating || pushing) return
    if (editingCosts) {
      toastError('Finish editing costs first', 'Update your price or cancel before loading another template.')
      return
    }
    // Templates hold saved model output, so normalize them the same way.
    const draft = normalizeBid({ summary: t.description || t.name, line_items: t.line_items })
    if (!priceWork(draft.line_items, marginPct, basis)) {
      toastError('Check template costs', 'Each item needs a name, quantity and valid costs.')
      return
    }
    const nextScope = `Loaded from template: ${t.name}`
    estimate.set('costRows', null)
    setReviewed(false)
    setErr('')
    estimate.set('picks', [])
    setBid({ ...draft, inputs: JSON.stringify([nextScope, t.job_type || '', []]) })
    setJobType(t.job_type || '')
    setScope(nextScope)
    setPickerOpen(false)
    setWorkspaceView('builder')
    hapticSuccess()
    toastSuccess('Template loaded', t.name)
  }

  async function deleteTemplate(t: any) {
    if (!t?.id) return
    try {
      const { error } = await supabase.from('fh_estimate_templates').delete().eq('id', t.id)
      if (error) throw error
      toastSuccess('Template deleted', t.name)
      await fetchTemplates()
    } catch (e: any) {
      toastError("Couldn't delete", plainError(e, 'Try again.'))
    }
  }

  async function copyEstimate() {
    if (!bid || !total || editingCosts) return
    const lines = [
      bid.summary || 'Quote',
      ...total.items.map(row => `${row.name} (${row.qty} ${row.unit})`),
      `Total ${money(total.price)}`
    ]
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
    } catch {
      toastError('Could not copy quote', 'Allow clipboard access and try again.')
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
    toastSuccess('Quote copied', 'Ready to paste into a quote')
  }

  const { stagger, item } = useFhMotion()
  const isDesktop = useIsDesktop()

  return (
    <motion.div
      className={`v3-screen${isDesktop ? ' fh-build-utility fh-bid-workspace' : ''}${workspaceView !== 'builder' ? ' fh-bid-workspace--library' : ''}`}
      data-build-screen={isDesktop ? 'Bid' : undefined}
      variants={stagger}
      initial="hidden"
      animate="show"
      style={{ paddingBottom: 48, position: 'relative', background: 'var(--v3-bg)' }}
    >
      {isDesktop && <BuildTopbar />}
      <motion.div
        className="fh-bid-workspace__header"
        variants={item}
        style={{
          padding: '12px var(--v3-gutter) 12px',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1 className={isDesktop ? 'fh-build-title' : 'fh-quote-heading'}>Quote builder</h1>
          {workspaceView !== 'quotes' && templateQueryState.isError && <DataErrorState title="Templates unavailable" message="Check your connection and try again." onRetry={() => { void templateQueryState.refetch() }} />}
          <nav className="fh-quote-views" aria-label="Quote builder views">
            <Link to="/bid?view=quotes" aria-current={workspaceView === 'quotes' ? 'page' : undefined}>All quotes</Link>
            <Link to="/bid?view=builder" aria-current={workspaceView === 'builder' ? 'page' : undefined}>Builder</Link>
            <Link to="/bid?view=templates" aria-current={workspaceView === 'templates' ? 'page' : undefined}>Templates</Link>
            {workspaceView !== 'quotes' && <Link to="/quotes/new" className="fh-quote-views__new">New quote</Link>}
          </nav>
        </div>
      </motion.div>

      {workspaceView === 'quotes' && <QuoteLibrary />}
      {workspaceView === 'templates' && templateQueryState.isPending && <p className="fh-estimate-library" role="status">Loading templates…</p>}
      {workspaceView === 'templates' && !templateQueryState.isPending && !templateQueryState.isError && templates.length === 0 && <section className="fh-estimate-library"><h2>No templates yet</h2><p>Build a quote, then save its scope and line items as a reusable template.</p><Link to="/bid?view=builder">Build a quote</Link></section>}

      {/* TEMPLATES RAIL, surfaces saved estimate templates above the
          scope input so the operator can load a previous bid as a
          starting point instead of typing or re-running the AI. Only
          renders when at least one template exists. */}
      {workspaceView !== 'quotes' && templates.length > 0 && (
        <motion.div
          className="fh-bid-workspace__templates"
          variants={item}
          style={{ padding: '0 var(--v3-gutter) 12px' }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
            <Eyebrow>
              Your templates
              <span style={{ marginLeft: 6, color: 'var(--v3-text-faint, var(--v3-text-muted))' }}>
                · {templates.length}
              </span>
            </Eyebrow>
            {workspaceView !== 'templates' && (
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              aria-expanded={pickerOpen}
              aria-controls="estimate-template-browser"
              style={{
                background: 'transparent', border: 'none',
                color: 'var(--v3-primary-text)',
                fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                letterSpacing: 0, cursor: 'pointer', padding: '8px 0', minHeight: 44
              }}
            >
              {pickerOpen ? 'Hide' : 'Browse all'}
            </button>
            )}
          </div>
          {pickerOpen || workspaceView === 'templates' ? (
            <div id="estimate-template-browser">
              <p style={{ fontSize: 14, color: 'var(--v3-text-muted)' }}>Favorites and library categories follow your account. Categories describe how you use a template.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
                <label style={{ display: 'grid', gap: 8, flex: '1 1 180px', fontSize: 14 }}>Library view
                  <select value={libraryFilter} onChange={event => setLibraryFilter(event.target.value)} style={{ minHeight: 44, padding: 12, fontSize: 16, borderRadius: 10, color: 'var(--v3-text)', background: 'var(--v3-surface)', border: '1px solid var(--v3-border-strong)' }}>
                    <option value="all">All templates</option><option value="favorites">Favorites</option><option value="reusable">Reusable templates</option><option value="imported">Imported references</option>
                  </select>
                </label>
                <label style={{ display: 'grid', gap: 8, flex: '1 1 240px', fontSize: 14 }}>
                  Search templates
                  <input type="search" value={templateQuery} onChange={event => setTemplateQuery(event.target.value)}
                    placeholder="Name, scope or material" style={{ minHeight: 44, padding: 12, fontSize: 16, borderRadius: 10, color: 'var(--v3-text)', background: 'var(--v3-surface)', border: '1px solid var(--v3-border-strong)' }} />
                </label>
                <label style={{ display: 'grid', gap: 8, flex: '1 1 180px', fontSize: 14 }}>
                  Template job type
                  <select value={templateType} onChange={event => setTemplateType(event.target.value)}
                    style={{ minHeight: 44, padding: 12, fontSize: 16, borderRadius: 10, color: 'var(--v3-text)', background: 'var(--v3-surface)', border: '1px solid var(--v3-border-strong)' }}>
                    <option value="">All job types</option>
                    {templateTypes.map(type => <option key={type} value={type}>{type}</option>)}
                  </select>
                </label>
              </div>
              <p aria-live="polite" style={{ fontSize: 14 }}>{matchingTemplates.length} of {templates.length} templates</p>
              {matchingTemplates.length === 0 && <p>No templates match. Try another search or job type.</p>}
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {matchingTemplates.map((t) => (
                <li key={t.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', gap: 8, alignItems: 'center', padding: '12px 12px', borderRadius: 10, background: 'var(--v3-surface)', border: '1px solid var(--v3-border)' }}>
                  <button
                    type="button"
                    onClick={() => loadTemplate(t)}
                    style={{
                      background: 'transparent', border: 'none', padding: 0,
                      textAlign: 'left', cursor: 'pointer',
                      color: 'var(--v3-text)', minWidth: 0,
                      display: 'flex', flexDirection: 'column', gap: 4
                    }}
                  >
                    <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.name}
                    </span>
                    <span style={{ fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--v3-text-muted)' }}>
                      {((t.line_items || []) as any[]).length} item{((t.line_items || []) as any[]).length === 1 ? '' : 's'}
                      {t.total_high ? ` · ${money(t.total_high)}` : ''}
                      {t.job_type ? ` · ${capitalize(t.job_type)}` : ''}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--v3-text-muted)' }}>
                      {templatePreferences(profile?.preferences, t.id).category === 'imported' ? 'Imported reference' : 'Reusable template'} · Updated {updatedLabel(t.updated_at)}
                      {Array.isArray(t.line_items) && t.line_items.length > 0
                        ? ` · Units: ${Array.from(new Set((t.line_items as any[]).map(line => line?.unit).filter(Boolean))).join(', ') || 'per item'}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => loadTemplate(t)}
                    style={{
                      padding: '8px 12px', borderRadius: 10, minHeight: 44,
                      background: 'color-mix(in srgb, var(--v3-primary) 14%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--v3-primary) 55%, transparent)',
                      color: 'var(--v3-primary-text)',
                      fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                      letterSpacing: 0, cursor: 'pointer'
                    }}
                  >
                    Load
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteTap.tap(t.id, () => { void deleteTemplate(t) })}
                    aria-label={deleteTap.armedId === t.id ? 'Tap again to delete' : `Delete template ${t.name}`}
                    title={deleteTap.armedId === t.id ? `Tap again to delete "${t.name}" from your templates` : 'Delete template'}
                    style={{
                      width: deleteTap.armedId === t.id ? 'auto' : 44, minHeight: 44, borderRadius: 10, padding: deleteTap.armedId === t.id ? '0 8px' : 0,
                      fontSize: 12, fontWeight: 700, fontFamily: 'var(--font-body)', whiteSpace: 'nowrap',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      background: 'transparent',
                      border: '1px solid rgba(192, 57, 43, 0.35)',
                      color: 'var(--v3-danger-text)', cursor: 'pointer'
                    }}
                  >
                    {deleteTap.armedId === t.id ? 'Tap again to delete' : <Trash2 size={12} aria-hidden="true" />}
                  </button>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                    <button type="button" disabled={templateSaving !== null} aria-pressed={templatePreferences(profile?.preferences, t.id).favorite}
                      aria-label={`${templatePreferences(profile?.preferences, t.id).favorite ? 'Remove favorite' : 'Favorite'} ${t.name}`}
                      onClick={() => { void saveTemplatePreference(t.id, { favorite: !templatePreferences(profile?.preferences, t.id).favorite }) }}
                      style={{ minHeight: 44, padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 8, border: '1px solid var(--v3-border)', borderRadius: 'var(--fh-r-control)', background: 'var(--v3-surface)', color: 'var(--v3-primary-text)' }}>
                      <Star size={16} fill={templatePreferences(profile?.preferences, t.id).favorite ? 'currentColor' : 'none'} aria-hidden="true" />
                      {templatePreferences(profile?.preferences, t.id).favorite ? 'Favorited' : 'Favorite'}
                    </button>
                    <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 14 }}>Library category
                      <select aria-label={`Category for ${t.name}`} value={templatePreferences(profile?.preferences, t.id).category} disabled={templateSaving !== null}
                        onChange={event => { void saveTemplatePreference(t.id, { category: event.target.value as 'reusable' | 'imported' }) }}
                        style={{ minHeight: 44, padding: 8, border: '1px solid var(--v3-border-strong)', borderRadius: 'var(--fh-r-control)', fontSize: 16, color: 'var(--v3-text)', background: 'var(--v3-surface)' }}>
                        <option value="reusable">Reusable template</option><option value="imported">Imported reference</option>
                      </select>
                    </label>
                    {templateSaving === t.id && <span role="status">Saving library preference…</span>}
                  </div>
                </li>
              ))}
            </ul>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {templates.slice(0, 6).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => loadTemplate(t)}
                  style={{
                    padding: '8px 12px', borderRadius: 10,
                    background: 'var(--v3-surface)',
                    border: '1px solid var(--v3-border-strong)',
                    color: 'var(--v3-text)',
                    fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 500,
                    cursor: 'pointer', whiteSpace: 'nowrap',
                    maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis'
                  }}
                >
                  {t.name}
                </button>
              ))}
              {templates.length > 6 && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  style={{
                    padding: '8px 12px', borderRadius: 10,
                    background: 'transparent', border: '1px dashed var(--v3-border-strong)',
                    color: 'var(--v3-text-muted)',
                    fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  +{templates.length - 6} more
                </button>
              )}
            </div>
          )}
        </motion.div>
      )}

      {workspaceView === 'builder' && <>
      {/* SCOPE INPUT CARD, primary workspace */}
      <motion.div
        variants={item}
        className="v3-section fh-bid-workspace__scope"
        style={{ margin: '0 var(--v3-gutter) 14px' }}
      >
        <SectionHeader label="Scope" />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 4 }}>
          {!pushing && estimate.restored && <DraftRestored onDiscard={() => { estimate.discard(); setReviewed(false) }} />}
          <ScopeAssist disabled={generating || pushing} onAdd={(text, target) => {
            if (text) setScope([scope.trim(), text].filter(Boolean).join('\n'))
            if (target !== null) setMarginPct(target)
            setReviewed(false)
          }} />
          {/* Scope textarea */}
          <textarea
            aria-label="Quote scope"
            value={scope}
            disabled={pushing}
            onChange={(e) => { setScope(e.target.value); setReviewed(false) }}
            rows={5}
            placeholder="Describe work, quantities and materials."
            style={{
              width: '100%',
              padding: '12px 12px',
              borderRadius: 10,
              background: 'var(--v3-surface)',
              border: '1px solid var(--v3-border-strong)',
              color: 'var(--v3-text)',
              fontFamily: 'var(--font-body)',
              fontSize: 16,
              lineHeight: 1.5,
              resize: 'vertical',
              minHeight: 120,
              boxSizing: 'border-box'
            }}
          />

          {/* A native selector keeps the optional single choice compact on phones. */}
          <div>
            <label htmlFor="estimate-job-type" className="v3-eyebrow" style={{ display: 'block', marginBottom: 8 }}>Job type <span style={{ fontWeight: 400 }}>Optional</span></label>
            <select
              id="estimate-job-type"
              value={jobType}
              disabled={pushing}
              onChange={(e) => { setJobType(e.target.value); setReviewed(false) }}
              style={{ width: '100%', minHeight: 48, padding: '12px', border: '1px solid var(--v3-border-strong)', borderRadius: 10, background: 'var(--v3-surface)', color: 'var(--v3-text)', fontFamily: 'var(--font-body)', fontSize: 16 }}
            >
              <option value="">Not specified</option>
              {JOB_TYPES.map((jt) => (
                <option key={jt.value} value={jt.value}>{jt.label}</option>
              ))}
            </select>
          </div>

          {/* Trades chips */}
          <div>
            <span className="v3-eyebrow" style={{ display: 'block', marginBottom: 8 }}>Trades on job</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.keys(userRates).map((t) => (
                <FilterPill
                  key={t}
                  size="sm"
                  active={picks.includes(t)}
                  onClick={() => { togglePick(t); setReviewed(false) }}
                >
                  {userRates[t].label || TRADE_LABELS[t] || t}
                </FilterPill>
              ))}
            </div>
          </div>

          {/* Target margin slider */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <label htmlFor="estimate-target-margin" className="v3-eyebrow">Target margin</label>
              <span style={{
                fontFamily: 'var(--font-display)',
                fontSize: 20,
                color: 'var(--v3-primary-text)',
                fontVariantNumeric: 'tabular-nums'
              }}>
                {marginPct}%
              </span>
            </div>
            <input
              id="estimate-target-margin"
              type="range"
              min={10}
              max={50}
              step={1}
              value={marginPct}
              disabled={pushing}
              aria-valuetext={`${marginPct}%`}
              onChange={(e) => { setMarginPct(Number(e.target.value)); setReviewed(false) }}
              style={{ width: '100%', minHeight: 44, margin: 0, accentColor: 'var(--v3-primary)' }}
            />
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 0,
              color: 'var(--v3-text-muted)',
              marginTop: 4
            }}>
              <span>10%</span>
              <span>30%</span>
              <span>50%</span>
            </div>
          </div>

          {/* Primary CTA */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={() => { hapticMedium(); generate() }}
            disabled={!scope.trim() || generating || pushing || editingCosts}
            style={{
              marginTop: 4,
              padding: '12px 16px',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--v3-primary) 60%, transparent)',
              background: !scope.trim() || generating
                ? 'var(--v3-surface-2)'
                : 'linear-gradient(180deg, var(--v3-primary-hot) 0%, var(--v3-primary) 100%)',
              color: !scope.trim() || generating ? 'var(--v3-text-muted)' : 'var(--v3-on-primary)',
              fontFamily: 'var(--font-body)',
              fontSize: 14,
              fontWeight: 700,
              letterSpacing: 0,
              cursor: !scope.trim() || generating ? 'default' : 'pointer',
              boxShadow: !scope.trim() || generating
                ? 'none'
                : '0 0 0 3px rgba(201, 150, 58, 0.16), 0 6px 18px rgba(201, 150, 58, 0.32), 0 1px 0 var(--v3-border-strong) inset',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              minHeight: 48,
              WebkitTapHighlightColor: 'transparent'
            }}
          >
            {generating ? (
              <span aria-label="Loading" style={{ width: 14, height: 14, borderRadius: 10, border: '2px solid rgba(20, 20, 20,0.25)', borderTopColor: 'var(--v3-on-primary)', animation: 'fh-spin 700ms linear infinite' }} />
            ) : (
              <Sparkles size={16} />
            )}
            {generating ? 'Generating quote…' : 'Generate quote'}
          </motion.button>

          <button type="button" className="fh-rate-button" disabled={generating || pushing || editingCosts} onClick={buildFromRates}>Build from rate card</button>

          {/* Error block, graceful degradation */}
          {err && (
            <div role="alert" style={{
              padding: '12px 12px',
              borderRadius: 10,
              background: 'var(--v3-danger-soft)',
              border: '1px solid color-mix(in srgb, var(--v3-danger) 40%, transparent)',
              color: 'var(--v3-text)',
              fontFamily: 'var(--font-body)',
              fontSize: 12,
              lineHeight: 1.5
            }}>
              <div style={{ fontWeight: 700, color: 'var(--v3-danger-text)', marginBottom: 4 }}>AI unavailable</div>
              <div style={{ color: 'var(--v3-text-muted)', marginBottom: 10 }}>
                {err}{/[.!?]$/.test(err) ? '' : '.'} Scope saved. Pick trades to build from your rate card.
              </div>
            </div>
          )}
        </div>
      </motion.div>

      {/* OUTPUT CARD, empty state OR generated estimate */}
      <AnimatePresence mode="wait">
        {bid && total ? (
          <motion.div
            key="result"
            variants={item}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
            className="v3-section v3-section--primary fh-bid-workspace__result"
            style={{ margin: '0 var(--v3-gutter) 28px' }}
          >
            {/* The head wraps: on a phone the label takes its own line and the
                controls wrap under it, so nothing is wider than the card and
                the card never slides sideways when the client field takes
                focus (flows-sales-m4). */}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
              <span className="v3-eyebrow" style={{ color: 'var(--v3-primary-text)', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Sparkles size={11} />
                Recommended price · {marginPct}% margin
              </span>
              <div style={{ display: 'flex', flex: '1 1 auto', justifyContent: 'flex-end', minWidth: 0, maxWidth: '100%', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={saveAsTemplate}
                  disabled={savingTemplate || editingCosts || generating}
                  title="Save this quote as a reusable template"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 44,
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--v3-border-strong)',
                    background: 'var(--v3-surface-2)',
                    color: 'var(--v3-text)',
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: savingTemplate ? 'wait' : 'pointer',
                    opacity: savingTemplate ? 0.7 : 1
                  }}
                >
                  <BookmarkPlus size={12} />
                  {savingTemplate ? 'Saving…' : 'Save template'}
                </button>
                <button
                  type="button"
                  onClick={copyEstimate}
                  disabled={editingCosts || generating}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 44,
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--v3-border-strong)',
                    background: 'var(--v3-surface-2)',
                    color: 'var(--v3-text)',
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <input
                  type="text"
                  list="fh-bid-clients"
                  value={clientName}
                  disabled={pushing}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Customer name"
                  aria-label="Customer for the quote"
                  autoComplete="off"
                  style={{
                    minWidth: 0,
                    flex: '1 1 160px',
                    minHeight: 44,
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: '1px solid var(--v3-border-strong)',
                    background: 'var(--v3-surface-2)',
                    color: 'var(--v3-text)',
                    fontFamily: 'var(--font-body)',
                    fontSize: 14,
                    outline: 'none'
                  }}
                />
                <datalist id="fh-bid-clients">
                  {clients.map((c: any) => <option key={c.id} value={c.name || ''} />)}
                </datalist>
                <button
                  type="button"
                  onClick={pushToJob}
                  disabled={pushing || !canExport}
                  title="Make a quote for the named customer with these line items filled, ready to refine and send"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: '1px solid color-mix(in srgb, var(--v3-primary) 55%, transparent)',
                    background: 'var(--v3-primary)',
                    minHeight: 44,
                    color: 'var(--v3-on-primary)',
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: 0,
                    cursor: pushing ? 'wait' : 'pointer',
                    opacity: pushing || !canExport ? 0.55 : 1
                  }}
                >
                  <Briefcase size={12} />
                  {pushing ? 'Creating' : 'Push to quote'}
                </button>
              </div>
            </div>

            {/* Headline price */}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
              <motion.div
                className="v3-money"
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, type: 'spring', stiffness: 240, damping: 22 }}
                style={{
                  fontSize: 24,
                  lineHeight: 0.95,
                  letterSpacing: 0,
                  color: 'var(--v3-text)'
                }}
              >
                <CountUp to={total.price} duration={0.9} prefix="$" formatter={formatThousands} />
              </motion.div>
              <span className="v3-caption" style={{ fontSize: 12 }}>
                Cost range {money(total.low)} to {money(total.high)}
              </span>
            </div>

            <div className="fh-cost-check">
              <label>Price from
                <select value={basis} disabled={pushing} onChange={event => { setBasis(event.target.value as CostBasis); setReviewed(false) }}>
                  <option value="midpoint">Midpoint cost</option>
                  <option value="high">High cost</option>
                </select>
              </label>
              <div className="fh-cost-grid" aria-live="polite">
                <span>Gross profit<strong>{money(total.profit)}</strong></span>
                <span>Margin at high cost<strong>{total.highMargin.toFixed(1)}%</strong></span>
              </div>
              {basis === 'midpoint' && total.highMargin < marginPct &&
                <span>Use high cost to keep {marginPct}% margin if costs reach {money(total.high)}.</span>}
              {attempt && !pushing && <span role="status">Last save unconfirmed. Retry unchanged to check that draft. Editing prices or customer starts a new quote.</span>}
              {changed && <span role="alert">Scope or trades changed. Review quantities or generate again.</span>}
              <span>Check costs before pushing. Only item names, quantities, units, title and selling prices go into your draft.</span>
              {!editingCosts && <div className="fh-scope-actions">
                <button type="button" disabled={pushing || generating} onClick={() => { estimate.set('costRows', editableCosts(bid.line_items)); setReviewed(false) }}>Edit costs</button>
                {(bid.needsReview || changed) && <label style={{ display: 'flex', alignItems: 'center', minHeight: 44, gap: 8 }}>
                  <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
                  I checked these items
                </label>}
              </div>}
            </div>
            {costRows && <CostEditor rows={costRows} onChange={rows => estimate.set('costRows', rows)}
              margin={marginPct} basis={basis} onCancel={() => estimate.set('costRows', null)} onSave={line_items => {
              setBid({ ...bid, line_items, needsReview: true })
              estimate.set('costRows', null)
              setReviewed(false)
            }} />}

            {/* Summary line if present */}
            {bid.summary && (
              <p style={{
                margin: '12px 0 0',
                padding: '12px 12px',
                borderRadius: 10,
                background: 'var(--v3-surface-2)',
                border: '1px solid var(--v3-border)',
                color: 'var(--v3-text)',
                fontFamily: 'var(--font-body)',
                fontSize: 14,
                lineHeight: 1.5
              }}>
                {bid.summary}
              </p>
            )}

            {/* Line items */}
            <div style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--v3-border)'
            }}>
              <SectionHeader label="Line items" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                {bid.line_items?.map((li: any, i: any) => (
                  // The row wraps: where the description, the quantity and the
                  // range do not fit on one line (a phone), the quantity and
                  // the range go under the description together, so nothing
                  // runs into anything down to 320 wide.
                  <motion.div
                    key={i}
                    className="fh-bid-line"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.15 + i * 0.04 }}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      columnGap: 12,
                      rowGap: 4,
                      alignItems: 'center',
                      padding: '12px 12px',
                      borderRadius: 10,
                      background: 'var(--v3-surface)',
                      border: '1px solid var(--v3-border)'
                    }}
                  >
                    <div className="fh-bid-line__name" style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
                      <div style={{
                        fontFamily: 'var(--font-body)',
                        fontSize: 14,
                        fontWeight: 600,
                        color: 'var(--v3-text)'
                      }}>
                        {li.name}
                      </div>
                      {li.notes && (
                        <div style={{ marginTop: 2, fontSize: 12, color: 'var(--v3-text-muted)', lineHeight: 1.4 }}>
                          {li.notes}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginLeft: 'auto', minWidth: 0, flexWrap: 'wrap' }}>
                      <span className="fh-bid-line__qty" style={{
                        overflowWrap: 'anywhere',
                        fontFamily: 'var(--font-body)',
                        fontSize: 12,
                        color: 'var(--v3-text-muted)',
                        fontVariantNumeric: 'tabular-nums'
                      }}>
                        {li.qty || 1} {li.unit}
                      </span>
                      <span className="fh-bid-line__range" style={{
                        overflowWrap: 'anywhere',
                        fontFamily: 'var(--font-display)',
                        fontSize: 14,
                        color: 'var(--v3-text)',
                        fontVariantNumeric: 'tabular-nums'
                      }}>
                        {money(lineTotal(li.qty, li.rate_low))} to {money(lineTotal(li.qty, li.rate_high))}
                      </span>
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>

            {/* Assumptions */}
            {bid.assumptions?.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--v3-border)' }}>
                <SectionHeader label="Assumptions" />
                <ul style={{ margin: '4px 0 0', paddingLeft: 16, color: 'var(--v3-text)', fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.55 }}>
                  {bid.assumptions.map((a: any, i: any) => <li key={i} style={{ marginBottom: 4 }}>{a}</li>)}
                </ul>
              </div>
            )}

            {/* Risks */}
            {bid.risks?.length > 0 && (
              <div style={{
                marginTop: 14,
                padding: '12px 12px',
                borderRadius: 10,
                background: 'var(--v3-danger-soft)',
                border: '1px solid color-mix(in srgb, var(--v3-danger) 30%, transparent)'
              }}>
                <span className="v3-eyebrow" style={{ color: 'var(--v3-danger-text)' }}>Risks</span>
                <ul style={{ margin: '6px 0 0', paddingLeft: 16, color: 'var(--v3-text)', fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.55 }}>
                  {bid.risks.map((r: any, i: any) => <li key={i} style={{ marginBottom: 4 }}>{r}</li>)}
                </ul>
              </div>
            )}
          </motion.div>
        ) : (
          /* Empty state, polished */
          <motion.div
            key="empty"
            variants={item}
            className="v3-section fh-bid-workspace__result"
            style={{ margin: '0 var(--v3-gutter) 28px' }}
          >
            <div style={{
              padding: '32px 24px',
              textAlign: 'center',
              color: 'var(--v3-text-muted)',
              fontFamily: 'var(--font-body)'
            }}>
              <div style={{
                margin: '0 auto 14px',
                width: 48,
                height: 48,
                borderRadius: 10,
                background: 'var(--v3-primary-soft)',
                border: '1px solid color-mix(in srgb, var(--v3-primary) 30%, transparent)',
                display: 'grid',
                placeItems: 'center',
                color: 'var(--v3-primary-text)'
              }}>
                <FileText size={20} />
              </div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--v3-text)', marginBottom: 4 }}>
                Your quote will appear here.
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                Describe the scope above, pick a job type and trades, then tap <strong style={{ color: 'var(--v3-primary-text)' }}>Generate quote</strong>.
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </>}
    </motion.div>
  )
}

