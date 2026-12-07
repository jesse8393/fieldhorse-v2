import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
const SnowClientDetailBuild = lazy(() => import('../components/desktop/SnowClientDetailBuild.tsx'))
import { useIsDesktop } from '../lib/useMediaQuery.ts'
import { useNavAccess } from '../lib/useNavAccess.ts'
import { goBackOr, useGoBack } from '../lib/useGoBack.ts'
import { useOnline } from '../lib/connection.ts'
import {
  ChevronLeft, Pencil, X as XIcon, Save as SaveIcon,
  Briefcase, Paperclip, Image as ImageIcon, Download,
  Phone, Mail, MapPin, Trash2, MessageSquare, Users,
  Plus, Receipt, DollarSign, Clock
} from 'lucide-react'
import { hapticTap, hapticMedium, hapticError } from '../lib/haptics.ts'
import RecordLoading from '../components/RecordLoading.tsx'
import { SkeletonRows } from '../components/fh'
import DataErrorState from '../components/DataErrorState.tsx'
import CustomerBlockers, { customerVisitsQuery } from '../components/CustomerBlockers.tsx'
import { SegmentedTabs, Eyebrow, StampNumber } from '../components/v3'
import { tabPanelProps } from '../lib/tabs.ts'
import { supabase } from '../lib/supabase.ts'
import { clientsKey, useClientDetail, useInvalidateClientDetail, useInvalidateClients, type ClientsBundle } from '../lib/queries.ts'
import { homeDashboardKey } from '../lib/homeDashboard.ts'
import { useOrgScope } from '../lib/orgScope.ts'
import { useDocumentCompanyName } from '../lib/companyBranding.ts'
import { invoiceReference } from '../lib/invoiceReference.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { toastError, toastInfo } from '../lib/toast.ts'
import { stageColor, stageLabel } from '../lib/stages.ts'
import { recordRoute, type RecordKind } from '../lib/records.ts'
import { useSecondTap } from '../lib/secondTap.ts'
import { draftWaiting } from '../lib/drafts.ts'
import { useEditDraft } from '../lib/useEditDraft.ts'
import DraftRestored from '../components/DraftRestored.tsx'
import { clientDeleteBlockers, describeDeleteBlockers } from '../lib/clients.ts'
import { gatherStatement, statementMoneyQuery } from '../lib/statement.ts'
import { rollupJobs } from '../lib/rollups.ts'
// Apple Maps on iPhone and iPad, Google Maps everywhere else (S25).
import { navigateHrefHere } from '../lib/todayView.ts'
import { composeClientTimeline, type TimelineEvent } from '../lib/clientTimeline.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { moneyCents } from '../lib/format.ts'
import { formatPhone } from '../lib/utils.ts'
import { useFitWidth } from '../lib/useFitWidth.ts'
import LoadingValue from '../components/LoadingValue.tsx'
import { clientStatus } from '../lib/clientStatus.ts'

// One customer's money to the cent, the figure Money and the statement
// show, never "$12K" (formats-4).
const money = moneyCents

// The one phone formatter (formats-10).
const fmtPhone = formatPhone

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'activity', label: 'Activity' },
  { id: 'projects', label: 'Projects' },
  { id: 'files',    label: 'Files' },
  { id: 'notes',    label: 'Notes' }
]

// A line that says a part waits for the signal, in place of its shape.
const AWAY_NOTE = { margin: '12px 0', fontSize: 14, lineHeight: 1.5, color: 'var(--v3-text-secondary)' }

export default function ClientDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const orgId = useOrgScope(user?.id)
  const companyName = useDocumentCompanyName(orgId)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const { data: bundle, isPending: loading, isError, refetch } = useClientDetail(id, user?.id)
  const invalidateClientDetail = useInvalidateClientDetail()
  const fetchClient = () => invalidateClientDetail(id)
  // The Clients list is a separate cached query; refresh it after any
  // change here so a deleted, renamed or edited client isn't stale there.
  const invalidateClients = useInvalidateClients()
  const client = bundle?.client ?? null
  const jobs = useMemo(() => bundle?.jobs ?? [], [bundle?.jobs])
  const leads = useMemo(() => bundle?.leads ?? [], [bundle?.leads])
  const quotes = useMemo(() => bundle?.quotes ?? [], [bundle?.quotes])
  const invoices = useMemo(() => bundle?.invoices ?? [], [bundle?.invoices])
  const notes = useMemo(() => bundle?.notes ?? [], [bundle?.notes])
  const files = bundle?.files ?? []
  const payments = useMemo(() => bundle?.payments ?? [], [bundle?.payments])
  const changeOrders = useMemo(() => bundle?.changeOrders ?? [], [bundle?.changeOrders])
  // Opened from Customers, the list already on the phone holds this
  // customer's row and job ids. While the page's own reads are out, the
  // name, Call, Text, Email, Map and contact details show from it. The
  // figures wait for the page's own read (states-13).
  const listed = useMemo(() => {
    if (!loading || !id) return null
    const list = queryClient.getQueryData<ClientsBundle>(clientsKey(user?.id, orgId))
    const row = list?.clients?.find((c) => c.id === id)
    if (!row) return null
    return { client: row, jobs: (list?.jobs ?? []).filter((j) => j.client_id === id) }
  }, [loading, id, queryClient, user?.id, orgId])
  const pending = loading && !!listed
  // With no signal the page's own read waits, paused, until it is back. What
  // waits for it says so instead of shimmering for good (states-3).
  const online = useOnline()
  const away = pending && !online
  const shownClient = client ?? listed?.client ?? null
  const [tab, setTab] = useState('overview')
  // Every row on the Projects tab opens its own record (D53).
  const openRecord = (kind: RecordKind, recordId: string) => navigate(recordRoute(kind, recordId))
  // An edit left open with changes in it opens again (D23), when those
  // changes began from the customer as saved now.
  const [isEditing, setIsEditing] = useState(() => searchParams.get('edit') === 'contact')
  useEffect(() => {
    if (client && !isEditing && draftWaiting(clientEditKind(client.id), clientEditBase(client))) setIsEditing(true)
  }, [client]) // eslint-disable-line react-hooks/exhaustive-deps
  // Deleting the client takes a second tap on the same button (D57).
  const deleteTap = useSecondTap()
  const [deleting, setDeleting] = useState(false)
  // Back returns where the person came from (a lead, a quote, Search);
  // opened from a link with no history, it goes to Customers (S19), in
  // this page's place, so Back on Customers never returns here
  // (nav-copy-10). A manager cannot open Customers and reaches a customer
  // from Money, so for them Back says Money and goes there (nav-copy-8).
  const { canSee } = useNavAccess()
  const parent = canSee('/clients')
    ? { to: '/clients', label: 'Customers', back: 'Back to customers' }
    : { to: '/invoices', label: 'Money', back: 'Back to Money' }
  const goBack = useGoBack(parent.to)
  // The statement is its own screen, every open invoice in one document.
  const openStatement = () => navigate(`/clients/${id}/statement`)

  // Derived metrics, the shared rollup, NOT an inline copy. The inline
  // version this replaced excluded closed jobs and approved change
  // orders from "outstanding", so this screen's tile could say $0 while
  // the statement button right below it billed the client $2,000.
  // The client's invoices count too: one billed straight to the client,
  // or on a job saved with no price, has no contract to roll up (M-13).
  const rollup = useMemo(
    () => rollupJobs(jobs as any, payments as any, changeOrders as any, invoices as any),
    [jobs, payments, changeOrders, invoices]
  )
  const lifetime = rollup.lifetime
  const outstanding = rollup.outstanding
  const activeCount = rollup.activeCount
  // The word under the name, from the customer's real records: a lead
  // saved a minute ago reads Lead, never Inactive (flows-sales-21).
  const lastMessageAt = bundle?.lastMessageAt
  const status = useMemo(
    () => clientStatus({
      lastActivityAt: client?.last_activity_at, jobs, leads, quotes, invoices, notes, payments,
      messages: lastMessageAt ? [{ created_at: lastMessageAt }] : [],
      partial: lastMessageAt === undefined
    }),
    [client?.last_activity_at, jobs, leads, quotes, invoices, notes, payments, lastMessageAt]
  )

  // Statement rollup, the SAME computation the statement screen and PDF use,
  // so the "Statement · $X across N properties" button always agrees
  // with the document it opens (previously the button showed
  // `outstanding`/`activeCount`, which use different stage sets and could
  // disagree with the generated statement). It reads the statement's own
  // invoices and payments through the same query, so the total is what is
  // owed on sent invoices, never the contract less what was paid
  // (formats-5). Until that read is in, the button waits.
  // It needs only the customer, so it starts with the page's own reads,
  // however the page was opened, and a slow signal costs one wait
  // (states-13). So does the delivery and billing review's read of the
  // visits, which the review below then finds already on its way.
  const statementMoney = useQuery({
    ...statementMoneyQuery(id),
    enabled: !!id
  })
  useQuery(customerVisitsQuery(id, user?.id, orgId))
  // The statement's total needs this page's jobs and change orders too, so
  // it is worked out only once the page's own read is in.
  const statementData = pending ? undefined : statementMoney.data
  const statementSummary = useMemo(
    () => statementData
      ? gatherStatement(jobs as any, statementData.payments, changeOrders as any, { invoices: statementData.invoices })
      : { lines: [], totalDue: 0, notInvoiced: [], notInvoicedTotal: 0 },
    [jobs, changeOrders, statementData]
  )
  // The control stays one tap away while the total loads or if it cannot be
  // read, and for work not yet invoiced; it names a figure only once the
  // read is in and something is owed on sent invoices.
  const statementTotalKnown = !!statementData && statementSummary.totalDue > 0
  const showStatement = (pending ? listed?.jobs ?? [] : jobs).length > 0 && (
    !statementData || statementSummary.totalDue > 0 || statementSummary.notInvoicedTotal > 0
  )

  // The first tap checks what would be lost and arms the button, the
  // second deletes. Leads and quotes go with their client and invoices
  // lose it, so a client that has any of them is not deleted (the page
  // says what to do instead and the button stays unarmed).
  async function blockedFromDelete(): Promise<boolean> {
    if (!client?.id) return true
    try {
      const blockers = await clientDeleteBlockers(client.id)
      const what = describeDeleteBlockers(blockers)
      if (!what) return false
      hapticError()
      toastError(
        `${client.name || 'This customer'} has ${what}`,
        'Deleting the customer would delete those too. Merge this customer into the right one to keep them, or remove them first.'
      )
      return true
    } catch (e) {
      hapticError()
      toastError("Couldn't delete", plainError(e, 'Check your connection and try again.'))
      return true
    }
  }

  async function requestDelete() {
    if (!client?.id || deleting) return
    if (!deleteTap.armed && await blockedFromDelete()) return
    deleteTap.tap(() => { void confirmDelete() })
  }

  // Writes match the client by id only. RLS keeps them inside the
  // company, and a user_id filter made a teammate's client silently
  // refuse every edit and delete. An empty result means nothing changed.
  async function confirmDelete() {
    if (!client?.id || deleting) return
    setDeleting(true)
    // Checked again: a lead or invoice may have been added since the first tap.
    if (await blockedFromDelete()) { setDeleting(false); return }
    const { data, error } = await supabase.from('fh_clients').delete().eq('id', client.id).select('id')
    if (error || !data?.length) {
      setDeleting(false)
      toastError("Couldn't delete", error ? 'Check your connection and try again.' : 'This customer may already be gone. Refresh and try again.')
      return
    }
    toastInfo('Customer deleted', 'Its jobs stay, with no customer.')
    void invalidateClients()
    // Back past the customer that is gone, so no Back lands on it.
    goBackOr(navigate, parent.to)
  }

  // Save from OverviewEdit. A failed save keeps the editor open with the
  // typed values (it used to close as if saved and show the old ones).
  async function saveClientEdits(patch: any) {
    if (!client?.id) return
    const { data, error } = await supabase.from('fh_clients').update(patch).eq('id', client.id).select('id')
    if (error || !data?.length) {
      hapticError()
      toastError("Couldn't save", plainError(error, 'This customer may have been removed. Refresh and try again.'))
      return false
    }
    await fetchClient()
    void invalidateClients()
    // A lead and a quote show their client's name, phone and address.
    for (const key of ['leads', 'lead', 'quotes', 'quote']) void queryClient.invalidateQueries({ queryKey: [key] })
    // Today's follow up actions read the customer's current phone.
    if (user?.id && orgId !== undefined) {
      void queryClient.invalidateQueries({ queryKey: homeDashboardKey(user.id, orgId) })
    }
    setIsEditing(false)
    return true
  }

  // New for this client (SPEC D58): the New screen, with this client
  // carried to every create screen, so no chooser opens here.
  function openNew() {
    if (!shownClient?.id) return
    hapticTap()
    navigate(`/new?client=${encodeURIComponent(shownClient.id)}`)
  }

  // Rules-of-hooks: useIsDesktop must run before any conditional
  // return, so React sees the same hook order on every render of
  // this component (loading → not-found → desktop branch → mobile).
  const isDesktop = useIsDesktop()

  // The customer's name and Back at once, then its shape; with no signal and
  // nothing saved it says so (components/RecordLoading.tsx). On a phone a
  // customer already in the list opens from it while the rest loads. Back
  // here goes where the loaded page's Back goes (S19).
  if (loading && (!listed || isDesktop)) {
    return (
      <div className="v3-screen" style={{ background: 'var(--v3-bg)' }}>
        <RecordLoading noun="client" id={id} backLabel={parent.label} onBack={goBack} onRetry={() => { void refetch() }} />
      </div>
    )
  }

  // A failed load is not a missing client: say so and offer a retry
  // instead of "Client not found."
  if (isError && !bundle) {
    return (
      <div className="v3-screen" style={{ padding: '24px 24px 48px', background: 'var(--v3-bg)' }}>
        <button type="button" onClick={() => navigate(parent.to)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--v3-primary-text)', fontWeight: 700, cursor: 'pointer' }}>← {parent.back}</button>
        <div style={{ marginTop: 12 }}>
          <DataErrorState
            title="Couldn't load this customer"
            message="Check your connection and retry. Nothing was lost."
            onRetry={() => { void refetch() }}
          />
        </div>
      </div>
    )
  }

  if (!shownClient) {
    return (
      <div className="v3-screen" style={{ padding: '24px 24px 48px', background: 'var(--v3-bg)' }}>
        <button type="button" onClick={() => navigate(parent.to)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--v3-primary-text)', fontWeight: 700, cursor: 'pointer' }}>← {parent.back}</button>
        <p style={{ color: 'var(--v3-text-muted)', marginTop: 12 }}>Customer not found.</p>
      </div>
    )
  }

  const initial = (shownClient.name || '·').trim().charAt(0).toUpperCase()

  // The tab body is the only piece we want to render inside the
  // desktop Build chrome, everything else (top bar, hero, tabs) is
  // already provided by SnowClientDetailBuild. The mobile branch
  // below renders the original chrome + this same body.
  // While the page's own reads are out, the overview shows the contact
  // details the list knew and the delivery review starts its read; every
  // other part waits in place.
  const tabBody = pending ? (
    tab === 'overview' && !isEditing
      ? <OverviewRead client={shownClient} pending away={away} jobs={listed?.jobs ?? []} onJump={() => setTab('projects')} />
      : away
        ? <p role="status" style={AWAY_NOTE}>This tab opens when the signal is back.</p>
        : <SkeletonRows rows={4} label="Loading this customer" />
  ) : (
    <>
      {tab === 'overview' && (
        isEditing
          ? <OverviewEdit client={shownClient} onCommit={saveClientEdits} onCancel={() => setIsEditing(false)} />
          : <OverviewRead client={shownClient} jobs={jobs} payments={payments} onJump={() => setTab('projects')} />
      )}
      {tab === 'activity' && (
        <ClientTimeline jobs={jobs} payments={payments} notes={notes} files={files} onOpen={(jobId: any) => jobId && navigate(`/jobs/${jobId}`)} />
      )}
      {tab === 'projects' && (
        <ProjectsList jobs={jobs} leads={leads} quotes={quotes} invoices={invoices} payments={payments} changeOrders={changeOrders} clientId={shownClient.id} companyName={companyName} onOpen={openRecord} />
      )}
      {tab === 'files' && <FilesList rows={files} />}
      {tab === 'notes' && <NotesList notes={notes} />}
    </>
  )

  if (isDesktop) {
    return (
      <Suspense fallback={null}>
        <SnowClientDetailBuild
          client={shownClient}
          lifetime={lifetime}
          outstanding={outstanding}
          activeCount={activeCount}
          status={status}
          jobs={jobs}
          payments={payments}
          tabs={TABS}
          activeTab={tab}
          onTabChange={setTab}
          onBack={goBack}
          back={parent}
          onEdit={() => setIsEditing(!isEditing)}
          onDelete={() => { void requestDelete() }}
          deleteArmed={deleteTap.armed}
          onNewDeal={openNew}
          onStatement={showStatement ? openStatement : undefined}
          isEditing={isEditing}
        >
          {tabBody}
        </SnowClientDetailBuild>
      </Suspense>
    )
  }

  return (
    <motion.div
      className="v3-screen fh-client-detail"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
      style={{ paddingBottom: 48, position: 'relative', background: 'var(--v3-bg)' }}
    >

      {/* TOP BAR, back chevron + edit + delete in the chrome row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 24px 12px' }}>
        <IconBtn onClick={goBack} ariaLabel={parent.back}>
          <ChevronLeft size={18} />
        </IconBtn>
        <div style={{ display: 'flex', gap: 8 }}>
          <IconBtn
            onClick={() => { hapticTap(); setIsEditing((v) => !v) }}
            ariaLabel={isEditing ? 'Stop editing' : 'Edit customer'}
            ariaPressed={isEditing}
            tone={isEditing ? 'primary' : undefined}
          >
            <Pencil size={16} />
          </IconBtn>
          {deleteTap.armed ? (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => { hapticError(); void requestDelete() }}
              disabled={deleting}
              aria-label="Tap again to delete"
              title={`Tap again to delete ${shownClient.name || 'this customer'}. Its jobs stay, with no customer.`}
              style={{
                minHeight: 40, padding: '0 12px', borderRadius: 10,
                background: 'rgba(192, 57, 43, 0.10)', border: '1px solid color-mix(in srgb, var(--v3-danger) 35%, transparent)',
                color: 'var(--v3-danger-text)', fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                whiteSpace: 'nowrap', cursor: 'pointer', WebkitTapHighlightColor: 'transparent'
              }}
            >
              Tap again to delete
            </motion.button>
          ) : (
            <IconBtn onClick={() => { hapticError(); void requestDelete() }} ariaLabel="Delete customer" tone="danger" disabled={deleting || pending}>
              <Trash2 size={16} />
            </IconBtn>
          )}
        </div>
      </div>

      {/* COCKPIT, black-glass panel: hero + metrics + action row */}
      <div style={{ padding: '0 24px 12px' }}>
        <div className="fh-client-detail__hero">
          {/* Hero row, restrained avatar + name + active/company */}
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div aria-hidden="true" style={{
              flexShrink: 0,
              width: 60, height: 60,
              borderRadius: 10,
              background: 'var(--v3-surface-2)',
              border: '1px solid color-mix(in srgb, var(--v3-primary) 22%, transparent)',
              display: 'grid', placeItems: 'center',
              fontFamily: 'var(--font-display)',
              fontSize: 24,
              letterSpacing: 0,
              color: 'var(--v3-primary-text)',
              boxShadow: 'inset 0 1px 0 rgba(242, 237, 228, 0.05)'
            }}>
              {initial}
            </div>
            <div style={{ minWidth: 0, flex: 1, paddingTop: 4 }}>
              <h1 style={{
                margin: 0,
                fontSize: 24,
                lineHeight: 1.08,
                letterSpacing: 0,
                fontWeight: 600,
                color: 'var(--v3-text)'
              }}>
                {shownClient.name}
              </h1>
              <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {!pending && status.label && (
                  <Eyebrow style={{ gap: 4 }}>
                    {status.tone !== 'neutral' && <span aria-hidden="true" style={{ width: 5, height: 5, borderRadius: '50%', background: 'currentColor' }} />}
                    {status.label}
                  </Eyebrow>
                )}
                {shownClient.company_name && (
                  <span style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 12,
                    color: 'var(--v3-text-muted)',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    minWidth: 0
                  }}>
                    {shownClient.company_name}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Metrics row, surfaces lifetime / outstanding / active. Equal
              share of the row while each figure fits. The amounts carry
              cents, so a figure that does not fit beside the others moves
              to the next line instead of running into its neighbour. */}
          {(pending ? (listed?.jobs.length ?? 0) > 0 : lifetime > 0 || outstanding > 0 || activeCount > 0) && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'flex-end',
              gap: '12px 24px',
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--v3-border)'
            }}>
              {away
                ? <p role="status" style={{ ...AWAY_NOTE, margin: 0 }}>Totals show when the signal is back.</p>
                : <>
                  <CockpitMetric label="Lifetime" tone="gold" size="lg" pending={pending}>
                    {money(lifetime)}
                  </CockpitMetric>
                  <CockpitMetric
                    label="Contract balance"
                    tone={outstanding > 0 ? 'danger' : 'default'}
                    size="md"
                    pending={pending}
                  >
                    {money(outstanding)}
                  </CockpitMetric>
                  <CockpitMetric label="Active" size="md" pending={pending}>
                    {activeCount}
                  </CockpitMetric>
                </>}
            </div>
          )}

          {/* Action row, Call · Text · Email · Map (4 equal columns) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 12 }}>
            <ActionTile
              icon={Phone}
              label="Call"
              href={shownClient.phone ? `tel:${shownClient.phone}` : null}
            />
            <ActionTile
              icon={MessageSquare}
              label="Text"
              href={shownClient.phone ? `sms:${shownClient.phone}` : null}
            />
            <ActionTile
              icon={Mail}
              label="Email"
              href={shownClient.email ? `mailto:${shownClient.email}` : null}
            />
            <ActionTile
              icon={MapPin}
              label="Map"
              href={shownClient.address ? navigateHrefHere(shownClient.address) : null}
              external
            />
          </div>
        </div>
      </div>

      {/* PRIMARY, spin up a new quote / job / invoice for this client */}
      <div style={{ padding: '0 24px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <motion.button
          type="button"
          whileTap={{ scale: 0.99 }}
          onClick={openNew}
          style={{
            width: '100%',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '12px 16px', borderRadius: 10, border: 'none',
            background: 'var(--v3-primary)', color: 'var(--v3-on-primary)',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, letterSpacing: 0,
            cursor: 'pointer', boxShadow: 'var(--v3-gold-glow)',
            WebkitTapHighlightColor: 'transparent'
          }}
        >
          <Plus size={17} strokeWidth={2.4} aria-hidden="true" />
          New lead, quote, job or invoice
        </motion.button>

        {/* STATEMENT, roll every open invoice across all this client's
            properties into one document. Only meaningful when there's a
            balance, so it stays hidden otherwise. */}
        {showStatement && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.99 }}
            onClick={() => { hapticTap(); openStatement() }}
            style={{
              width: '100%',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: '12px 16px', borderRadius: 10,
              background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border-strong)',
              color: 'var(--v3-text)',
              fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, letterSpacing: 0,
              cursor: 'pointer', WebkitTapHighlightColor: 'transparent'
            }}
          >
            <Receipt size={16} strokeWidth={2.2} aria-hidden="true" />
            {statementTotalKnown
              ? `Statement · ${money(statementSummary.totalDue)} across ${statementSummary.lines.length} ${statementSummary.lines.length === 1 ? 'property' : 'properties'}`
              : 'Statement'}
          </motion.button>
        )}
      </div>

      {/* TABS, v3 segmented underline (Overview · Projects · Files · Notes) */}
      <SegmentedTabs
        value={tab}
        onChange={setTab}
        tabs={TABS}
        ariaLabel="Customer tabs"
        idBase="fh-client-tabs"
      />

      {/* TAB CONTENT */}
      <div {...tabPanelProps('fh-client-tabs', tab)} style={{ padding: '0 24px' }}>
        {tabBody}
      </div>
    </motion.div>
  )
}

/* ============================================================
   IconBtn, chrome icon button (back / edit / more / delete)
   ============================================================ */

function IconBtn({ children, onClick, ariaLabel, ariaPressed, tone, disabled }: any) {
  const palette = {
    primary: { bg: 'var(--v3-primary-soft)', border: 'color-mix(in srgb, var(--v3-primary) 45%, transparent)', color: 'var(--v3-primary-text)' },
    danger:  { bg: 'rgba(192, 57, 43, 0.10)', border: 'color-mix(in srgb, var(--v3-danger) 35%, transparent)', color: 'var(--v3-danger-text)' }
  }
  const p = (tone && (palette as any)[tone]) || { bg: 'var(--v3-surface)', border: 'var(--v3-border-strong)', color: 'var(--v3-text)' }
  return (
    <motion.button
      type="button"
      whileTap={disabled ? undefined : { scale: 0.94 }}
      onClick={() => { if (!disabled) { hapticTap(); onClick?.() } }}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      style={{
        width: 44, height: 44, borderRadius: 'var(--fh-r-control)',
        display: 'grid', placeItems: 'center',
        background: p.bg,
        border: `1px solid ${p.border}`,
        color: p.color,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.4 : 1,
        WebkitTapHighlightColor: 'transparent'
      }}
    >
      {children}
    </motion.button>
  )
}

/* ============================================================
   ActionTile, Call / Text / Email / Map quick-action button.
   Plain <a> + setTimeout fallback for iOS Safari (audit-batch-6 pattern).
   ============================================================ */

function ActionTile({ icon: Icon, label, href, external }: any) {
  const enabled = !!href
  const baseStyle: import('react').CSSProperties = {
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    gap: 4,
    padding: '12px 4px',
    borderRadius: 10,
    background: enabled ? 'var(--v3-surface-2)' : 'var(--v3-glass-tint)',
    border: `1px solid ${enabled ? 'var(--v3-border)' : 'var(--v3-border)'}`,
    color: enabled ? 'var(--v3-text)' : 'var(--v3-text-muted)',
    textDecoration: 'none',
    minHeight: 52,
    opacity: enabled ? 1 : 0.4,
    cursor: enabled ? 'pointer' : 'default',
    WebkitTapHighlightColor: 'transparent'
  }

  if (!enabled) {
    return (
      <div aria-disabled="true" style={baseStyle}>
        <Icon size={18} aria-hidden="true" />
        <Eyebrow>{label}</Eyebrow>
      </div>
    )
  }

  return (
    <a
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      onClick={(e) => {
        hapticMedium()
        if (!external) {
          e.stopPropagation()
          if (typeof window !== 'undefined') {
            setTimeout(() => { window.location.href = href }, 0)
          }
        }
      }}
      aria-label={label}
      style={baseStyle}
    >
      <Icon size={20} aria-hidden="true" />
      <Eyebrow>{label}</Eyebrow>
    </a>
  )
}

/* ============================================================
   CockpitMetric, eyebrow + StampNumber column. Mirrors the
   Job Detail cockpit helper so both detail screens share scale.
   ============================================================ */

// The figure's size in px, the StampNumber scale for the two sizes used here.
const METRIC_PX: Record<string, number> = { md: 22, lg: 28 }

function CockpitMetric({ label, tone = 'default', size = 'md', pending = false, children }: any) {
  // A figure with cents is wide. Each figure takes its own width and moves
  // to the next line when it does not fit beside the others; a figure too
  // wide even for a line of its own is scaled down to fit, whole and on
  // one line, by the same fit to width hook as the money totals.
  const fitRef = useFitWidth<HTMLDivElement>(pending ? '' : String(children ?? ''))
  const px = METRIC_PX[size] ?? METRIC_PX.md
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 auto', minWidth: 0, maxWidth: '100%' }}>
      <Eyebrow tone={tone === 'gold' ? 'gold' : 'default'}>{label}</Eyebrow>
      <div ref={fitRef} style={{ whiteSpace: 'nowrap' }}>
        {pending
          ? <LoadingValue label={`Loading ${label.toLowerCase()}`} width={size === 'lg' ? 120 : 72} height={px} />
          : <StampNumber size={size} tone={tone} style={{ fontSize: `calc(${px}px * var(--fh-fit, 1))` }}>{children}</StampNumber>}
      </div>
    </div>
  )
}

/* ============================================================
   OverviewRead, Contact Info card + Map block (metrics now
   live in the cockpit header above)
   ============================================================ */

function OverviewRead({ client, pending = false, away = false, jobs = [], payments = [], onJump }: any) {
  return (
    <div className="fh-client-overview">

      <CustomerBlockers clientId={client.id} jobs={jobs} />

      {/* PIPELINE DISTRIBUTION, counts + value per stage, jumps to Projects.
          It needs the page's own read of the jobs and payments. */}
      {pending && !away && jobs.length > 0 && <SkeletonRows rows={2} label="Loading this customer's jobs" />}
      {!pending && jobs.length > 0 && (
        <PipelineDistribution jobs={jobs} payments={payments} onJump={onJump} />
      )}

      {/* CONTACT INFO CARD, phone / email / address as separate rows */}
      <section className="fh-client-contact">
        <div style={{ padding: '12px 16px 8px' }}>
          <Eyebrow>
            Contact info
          </Eyebrow>
        </div>
        <ContactRow icon={Phone} label="Phone" value={fmtPhone(client.phone)} href={client.phone ? `tel:${client.phone}` : null} />
        <ContactRow icon={Mail} label="Email" value={client.email} href={client.email ? `mailto:${client.email}` : null} />
        <ContactRow icon={MapPin} label="Address" value={client.address} multiline isLast />
      </section>

      {client.address && (
        <a
          className="fh-client-directions"
          href={navigateHrefHere(client.address)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => hapticTap()}
        >
          <MapPin size={20} aria-hidden="true" />
          <span>{client.address}</span>
          <strong>Open in Maps →</strong>
        </a>
      )}

      {/* OPTIONAL, internal notes from the client record */}
      {client.notes && (
        <div className="fh-client-notes">
          <Eyebrow as="div" style={{ marginBottom: 8 }}>
            Internal notes
          </Eyebrow>
          <div style={{
            fontFamily: 'var(--font-body)',
            fontSize: 14, lineHeight: 1.5,
            color: 'var(--v3-text)',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word'
          }}>
            {client.notes}
          </div>
        </div>
      )}
    </div>
  )
}

function ContactRow({ icon: Icon, label, value, href, multiline, isLast }: any) {
  const hasValue = !!value
  const inner = (
    <div style={{
      display: 'flex',
      alignItems: multiline ? 'flex-start' : 'center',
      gap: 12,
      padding: '12px 16px',
      borderTop: '1px solid var(--v3-border)',
      borderBottom: isLast ? 'none' : 'none',
      background: 'transparent',
      color: 'var(--v3-text)',
      textDecoration: 'none',
      cursor: hasValue && href ? 'pointer' : 'default',
      WebkitTapHighlightColor: 'transparent'
    }}>
      <span aria-hidden="true" style={{
        flexShrink: 0,
        width: 36, height: 36, borderRadius: 10,
        background: hasValue ? 'var(--v3-primary-soft)' : 'var(--v3-glass-tint)',
        border: hasValue
          ? '1px solid color-mix(in srgb, var(--v3-primary) 28%, transparent)'
          : '1px solid var(--v3-border)',
        color: hasValue ? 'var(--v3-primary-text)' : 'var(--v3-text-muted)',
        display: 'grid', placeItems: 'center'
      }}>
        <Icon size={15} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Eyebrow as="div" style={{ marginBottom: 4 }}>
          {label}
        </Eyebrow>
        <div style={{
          fontFamily: 'var(--font-body)',
          fontSize: 14,
          fontWeight: hasValue ? 600 : 400,
          color: hasValue ? 'var(--v3-text)' : 'var(--v3-text-muted)',
          fontStyle: 'normal',
          lineHeight: 1.4,
          wordBreak: 'break-word',
          whiteSpace: multiline ? 'pre-wrap' : 'normal'
        }}>
          {value || 'Not set'}
        </div>
      </div>
    </div>
  )

  if (hasValue && href) {
    return (
      <a
        href={href}
        onClick={(e) => {
          hapticTap()
          e.stopPropagation()
          if (typeof window !== 'undefined') {
            setTimeout(() => { window.location.href = href }, 0)
          }
        }}
        style={{ display: 'block', color: 'inherit', textDecoration: 'none' }}
      >
        {inner}
      </a>
    )
  }
  return inner
}

/* ============================================================
   OverviewEdit, controlled form, v3 surface
   ============================================================ */

const CLIENT_EDITABLE = ['name', 'company_name', 'phone', 'email', 'address', 'notes']

function clientEditKind(id: string | undefined) {
  return `edit:client:${id}`
}

/** The edit form as the saved customer fills it: what an edit starts from. */
function clientEditBase(client: any) {
  return Object.fromEntries(CLIENT_EDITABLE.map((k) => [k, client[k] ?? null]))
}

function OverviewEdit({ client, onCommit, onCancel }: any) {
  // What is typed stays on the device until it is saved or cancelled, so a
  // reload keeps it (D23).
  const draft = useEditDraft<Record<string, any>>(clientEditKind(client.id), clientEditBase(client))
  const form = draft.form
  const [saving, setSaving] = useState(false)
  function set(k: any, v: any) { draft.set(k, v) }
  function cancel() {
    draft.discard()
    onCancel()
  }
  const fieldStyle: import('react').CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    padding: '12px 12px', borderRadius: 10,
    background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border-strong)',
    color: 'var(--v3-text)', fontFamily: 'var(--font-body)',
    fontSize: 16, minWidth: 0
  }
  const labelStyle: import('react').CSSProperties = {
    fontFamily: 'var(--font-body)',
    fontSize: 12, fontWeight: 700,
    letterSpacing: 0,
    color: 'var(--v3-text-muted)'
  }
  async function commit() {
    // fh_clients.name is required; a cleared name always failed to save.
    if (!String(form.name ?? '').trim()) {
      hapticError()
      toastError('Add a name', 'A customer needs a name before you can save.')
      return
    }
    const patch: Record<string, any> = {}
    for (const k of CLIENT_EDITABLE) {
      const next = form[k]
      const prev = client[k]
      if ((next ?? null) !== (prev ?? null)) patch[k] = next === '' ? null : next
    }
    if (Object.keys(patch).length === 0) { cancel(); return }
    setSaving(true)
    const saved = await onCommit(patch)
    setSaving(false)
    if (saved) draft.done()
  }
  return (
    <div style={{
      padding: '16px 0',
      background: 'transparent',
      display: 'flex', flexDirection: 'column', gap: 12,
      margin: '12px 0 24px'
    }}>
      {draft.restored && <DraftRestored onDiscard={draft.discard} />}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={labelStyle}>Name</span>
        <input style={fieldStyle} value={form.name || ''} onChange={(e) => set('name', e.target.value)} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={labelStyle}>Company</span>
        <input style={fieldStyle} value={form.company_name || ''} onChange={(e) => set('company_name', e.target.value)} />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={labelStyle}>Phone</span>
          <input type="tel" inputMode="tel" style={fieldStyle} value={form.phone || ''} onChange={(e) => set('phone', e.target.value)} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={labelStyle}>Email</span>
          <input type="email" inputMode="email" style={fieldStyle} value={form.email || ''} onChange={(e) => set('email', e.target.value)} />
        </label>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={labelStyle}>Address</span>
        <textarea rows={2} style={{ ...fieldStyle, resize: 'vertical' }} value={form.address || ''} onChange={(e) => set('address', e.target.value)} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={labelStyle}>Notes</span>
        <textarea rows={4} style={{ ...fieldStyle, resize: 'vertical' }} value={form.notes || ''} onChange={(e) => set('notes', e.target.value)} />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 12, marginTop: 4 }}>
        <button type="button" onClick={cancel} disabled={saving} style={{
          padding: '12px 12px', borderRadius: 10,
          background: 'var(--v3-surface-2)', border: '1px solid var(--v3-border-strong)',
          color: 'var(--v3-text)', fontFamily: 'var(--font-body)',
          fontSize: 14, fontWeight: 700, cursor: 'pointer'
        }}>
          Cancel
        </button>
        <motion.button type="button" whileTap={{ scale: 0.98 }} onClick={commit} disabled={saving} style={{
          padding: '12px 12px', borderRadius: 10, border: 'none',
          background: 'var(--v3-primary)', color: 'var(--v3-on-primary)',
          fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
          letterSpacing: 0,
          cursor: saving ? 'wait' : 'pointer',
          boxShadow: 'var(--v3-gold-glow)',
          opacity: saving ? 0.7 : 1
        }}>
          {saving ? 'Saving…' : 'Save changes'}
        </motion.button>
      </div>
    </div>
  )
}

/* ============================================================
   PipelineDistribution, overview mini-card. Counts + value per
   stage; tapping a row jumps to Projects (parent owns tab state).
   ============================================================ */

const PIPELINE_ROWS = [
  { id: 'lead',    label: 'Leads' },
  { id: 'quote',   label: 'Quotes' },
  { id: 'job',     label: 'Active jobs' },
  { id: 'closed',  label: 'Complete' },
  { id: 'lost',    label: 'Lost' }
]

function PipelineDistribution({ jobs, payments = [], onJump }: any) {
  const buckets = useMemo(() => {
    const out = Object.fromEntries(PIPELINE_ROWS.map((r) => [r.id, { count: 0, value: 0 }]))
    for (const j of jobs) {
      // Legacy 'invoice'-stage rows bucket under 'job' (their v2 home).
      const b = out[j.stage === 'invoice' ? 'job' : j.stage]
      if (!b) continue
      b.count += 1
      b.value += Number(j.amount || 0)
    }
    return out
  }, [jobs])
  const totalRevenue = useMemo(
    () => (payments || []).reduce((s: any, p: any) => s + Number(p.amount || 0), 0),
    [payments]
  )
  const visible = PIPELINE_ROWS.filter((r) => buckets[r.id].count > 0)
  if (visible.length === 0) return null
  const totalActive = visible.reduce((s, r) => s + buckets[r.id].count, 0)

  return (
    <section className="fh-client-pipeline">
      <header style={{
        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
        gap: 8, padding: '12px 16px 8px'
      }}>
        <Eyebrow>
          Pipeline
        </Eyebrow>
        {totalRevenue > 0 && (
          <Eyebrow tone="success">
            {money(totalRevenue)} collected
          </Eyebrow>
        )}
      </header>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {visible.map((r) => {
          const b = buckets[r.id]
          const c = stageColor(r.id)
          const pct = totalActive > 0 ? Math.round((b.count / totalActive) * 100) : 0
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => { hapticTap(); onJump?.() }}
                style={{
                  width: '100%',
                  display: 'grid',
                  gridTemplateColumns: '8px 1fr auto',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 16px',
                  background: 'transparent',
                  border: 'none',
                  borderTop: '1px solid var(--v3-border)',
                  textAlign: 'left',
                  color: 'inherit',
                  cursor: 'pointer',
                  WebkitTapHighlightColor: 'transparent'
                }}
              >
                <span aria-hidden="true" style={{
                  width: 8, height: 8, borderRadius: 10,
                  background: c
                }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 14, fontWeight: 600,
                    color: 'var(--v3-text)', lineHeight: 1.2
                  }}>
                    {r.label}
                  </div>
                  <div style={{
                    marginTop: 4,
                    height: 4, borderRadius: 10,
                    background: 'var(--v3-glass-tint-2)',
                    overflow: 'hidden'
                  }}>
                    <div style={{
                      width: `${Math.max(pct, 4)}%`,
                      height: '100%',
                      background: c,
                      borderRadius: 10
                    }} />
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{
                    fontFamily: 'var(--font-display)',
                    fontSize: 14,
                    color: 'var(--v3-text)',
                    fontVariantNumeric: 'tabular-nums',
                    lineHeight: 1
                  }}>
                    {b.count}
                  </div>
                  <div style={{
                    marginTop: 3,
                    fontFamily: 'var(--font-body)',
                    fontSize: 12, fontWeight: 600,
                    color: 'var(--v3-text-muted)',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {money(b.value)}
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ============================================================
   ProjectsList, jobs linked to this client, with stage filter
   chips + per-row paid/balance bar + relative-time stamp.
   ============================================================ */

function relTime(input: any) {
  if (!input) return ''
  const d = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(d.getTime())) return ''
  const diffMs = Date.now() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 1) return 'now'
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 7) return `${diffDay}d`
  if (diffDay < 30) return `${Math.floor(diffDay / 7)}w`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// relTime gives "now", a short span ("5m", "3d") or a date ("Mar 5"),
// so "ago" only fits the spans.
function updatedLabel(stamp: string) {
  if (stamp === 'now') return 'Updated just now'
  if (/^\d+[mhdw]$/.test(stamp)) return `Updated ${stamp} ago`
  return `Updated ${stamp}`
}

/* ============================================================
   ClientTimeline, one chronological feed across all the client's
   properties: payments, projects, notes, files. Newest first.
   ============================================================ */
function ClientTimeline({ jobs, payments, notes, files, onOpen }: any) {
  const events = useMemo(
    () => composeClientTimeline(jobs, payments, notes, files),
    [jobs, payments, notes, files]
  )

  if (events.length === 0) {
    return (
      <div className="v3-empty" style={{ padding: '24px 16px', textAlign: 'center' }}>
        <Clock size={20} color="var(--v3-text-muted)" style={{ margin: '0 auto 8px' }} />
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--v3-text)', marginBottom: 4 }}>No activity yet</div>
        <div style={{ fontSize: 12, color: 'var(--v3-text-muted)' }}>Payments, notes, and photos across this customer's properties will show up here.</div>
      </div>
    )
  }

  return (
    <div style={{ padding: '4px 0 24px' }}>
      {events.map((e: TimelineEvent, i: number) => {
        const meta = TIMELINE_META[e.kind]
        const last = i === events.length - 1
        return (
          <button
            key={e.id}
            type="button"
            onClick={() => { hapticTap(); onOpen?.(e.contactId) }}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 12, width: '100%',
              textAlign: 'left', background: 'none', border: 'none', padding: '4px 0',
              cursor: e.contactId ? 'pointer' : 'default', WebkitTapHighlightColor: 'transparent'
            }}
          >
            {/* Rail: dot + connecting line */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', alignSelf: 'stretch', flexShrink: 0, width: 26 }}>
              <span style={{ width: 26, height: 26, borderRadius: 10, display: 'grid', placeItems: 'center', background: meta.bg, border: `1px solid ${meta.border}`, color: meta.color }}>
                <meta.Icon size={13} />
              </span>
              {!last && <span style={{ flex: 1, width: 1.5, background: 'var(--v3-border)', marginTop: 2, minHeight: 14 }} />}
            </div>
            {/* Body */}
            <div style={{ flex: 1, minWidth: 0, paddingBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, color: 'var(--v3-text)' }}>{e.title}</span>
                {e.amount != null && e.amount > 0 && (
                  <span style={{ flexShrink: 0, fontSize: 14, fontWeight: 800, color: 'var(--v3-success-text)', fontVariantNumeric: 'tabular-nums' }}>+{money(e.amount)}</span>
                )}
              </div>
              {e.detail && (
                <div style={{ fontSize: 12, color: 'var(--v3-text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.detail}</div>
              )}
              <div style={{ fontSize: 12, color: 'var(--v3-text-muted)', marginTop: 3, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span>{timelineDate(e.atIso)}</span>
                {e.property && <><span aria-hidden="true">·</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>{e.property}</span></>}
              </div>
            </div>
          </button>
        )
      })}
    </div>
  )
}

const TIMELINE_META: Record<string, { Icon: any; color: string; bg: string; border: string }> = {
  payment: { Icon: DollarSign, color: 'var(--v3-success-text)', bg: 'color-mix(in srgb, #2D7A4F 12%, transparent)', border: 'color-mix(in srgb, #2D7A4F 35%, transparent)' },
  job:     { Icon: Briefcase,  color: 'var(--v3-primary-text)', bg: 'var(--v3-primary-soft)', border: 'color-mix(in srgb, var(--v3-primary) 35%, transparent)' },
  note:    { Icon: MessageSquare, color: 'var(--v3-text-muted)', bg: 'var(--v3-surface-2)', border: 'var(--v3-border)' },
  file:    { Icon: ImageIcon, color: 'var(--v3-text-muted)', bg: 'var(--v3-surface-2)', border: 'var(--v3-border)' }
}

function timelineDate(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

const RECORD_ROW_STYLE = {
  width: '100%',
  position: 'relative',
  display: 'flex', flexDirection: 'column', gap: 12,
  padding: '12px 12px 12px 24px',
  borderRadius: 10,
  background: 'var(--v3-bg)',
  border: '1px solid var(--v3-border-strong)',
  boxShadow: 'inset 0 1px 0 var(--v3-glass-tint), 0 1px 2px rgba(20, 20, 20, 0.22)',
  textAlign: 'left',
  cursor: 'pointer',
  color: 'var(--v3-text)',
  overflow: 'hidden',
  WebkitTapHighlightColor: 'transparent'
} as const

const TITLE_STYLE = {
  fontFamily: 'var(--font-body)',
  fontSize: 14, fontWeight: 700,
  letterSpacing: 0,
  color: 'var(--v3-text)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
} as const

const DETAIL_STYLE = {
  marginTop: 3,
  fontFamily: 'var(--font-body)',
  fontSize: 12,
  color: 'var(--v3-text-muted)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
} as const

const AMOUNT_STYLE = {
  fontFamily: 'var(--font-display)',
  fontSize: 16,
  color: 'var(--v3-primary-text)',
  letterSpacing: 0,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: 1
} as const

/** The status of a lead, quote or invoice in a word. */
function statusWord(status: string | null | undefined) {
  const s = String(status || '').replace(/_/g, ' ').trim()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''
}

function RecordGroup({ heading, count, children }: { heading: string; count: number; children: any }) {
  const id = `fh-client-projects-${heading.toLowerCase()}`
  return (
    <section aria-labelledby={id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h3 id={id} style={{ margin: 0, display: 'flex', alignItems: 'baseline', gap: 8, fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, color: 'var(--v3-text)', letterSpacing: 0 }}>
        {heading}
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--v3-text-muted)', fontVariantNumeric: 'tabular-nums' }}>{count}</span>
      </h3>
      {count === 0
        ? <div style={{ fontSize: 12, color: 'var(--v3-text-muted)' }}>None yet.</div>
        : <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>{children}</ul>}
    </section>
  )
}

/** One row of a group: a rail in the record's colour, a title, a detail line, a figure and a word. */
function RecordRow({ color, title, detail, figure, word, stamp, onOpen }: any) {
  return (
    <li>
      <motion.button
        type="button"
        whileTap={{ scale: 0.99 }}
        whileHover={{ y: -2, backgroundColor: 'var(--v3-surface-3)' }}
        transition={{ type: 'spring', stiffness: 620, damping: 28 }}
        onClick={() => { hapticTap(); onOpen() }}
        style={RECORD_ROW_STYLE}
      >
        <span aria-hidden="true" style={{
          position: 'absolute',
          left: 0, top: 12, bottom: 12,
          width: 3,
          borderRadius: '0 3px 3px 0',
          background: color,
          boxShadow: `0 0 12px ${color}66`
        }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={TITLE_STYLE}>{title}</div>
            <div style={DETAIL_STYLE}>{detail || '\u2003'}</div>
          </div>
          <div style={{ flexShrink: 0, textAlign: 'right' }}>
            {figure != null && <div style={AMOUNT_STYLE}>{figure}</div>}
            {word && (
              <Eyebrow as="div" style={{ marginTop: figure != null ? 4 : 0, color }}>
                {word}
              </Eyebrow>
            )}
          </div>
        </div>
        {stamp && (
          <Eyebrow as="div" style={{ color: 'var(--v3-text-faint, var(--v3-text-muted))', fontVariantNumeric: 'tabular-nums' }}>
            {updatedLabel(stamp)}
          </Eyebrow>
        )}
      </motion.button>
    </li>
  )
}

/* ============================================================
   ProjectsList: the client's four kinds of record (D53), Leads,
   Quotes, Jobs and Invoices, each row opening its own screen.
   ============================================================ */
function ProjectsList({ jobs, leads = [], quotes = [], invoices = [], payments = [], changeOrders = [], clientId, companyName, onOpen }: any) {
  const paidByJob = useMemo(() => {
    const m = new Map()
    for (const p of payments || []) {
      if (!p.contact_id) continue
      m.set(p.contact_id, (m.get(p.contact_id) || 0) + Number(p.amount || 0))
    }
    return m
  }, [payments])

  // Approved change orders add to what each job is owed, the same rule
  // the cockpit (rollups.ts) and the statement use. Without them a fully
  // paid base contract read "Paid in full" while the CO was still due.
  const coByJob = useMemo(() => {
    const m = new Map()
    for (const co of changeOrders || []) {
      if (co?.status !== 'approved' || !co.contact_id) continue
      m.set(co.contact_id, (m.get(co.contact_id) || 0) + Number(co.amount || 0))
    }
    return m
  }, [changeOrders])

  if (jobs.length === 0 && leads.length === 0 && quotes.length === 0 && invoices.length === 0) {
    return <EmptyCard label="No records linked to this customer yet." />
  }

  return (
    <div style={{ padding: '12px 0 24px', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <RecordGroup heading="Leads" count={leads.length}>
        {leads.map((l: any) => (
          <RecordRow
            key={l.id}
            color={stageColor('lead')}
            title={l.title || 'Untitled lead'}
            detail={[l.job_type, l.follow_up_on ? `Follow up ${new Date(`${l.follow_up_on}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : null].filter(Boolean).join(' · ')}
            word={statusWord(l.status)}
            stamp={relTime(l.updated_at)}
            onOpen={() => onOpen('lead', l.id)}
          />
        ))}
      </RecordGroup>

      <RecordGroup heading="Quotes" count={quotes.length}>
        {quotes.map((q: any) => (
          <RecordRow
            key={q.id}
            color={stageColor('quote')}
            title={q.title || 'Untitled quote'}
            detail={q.job_id ? 'Made into a job' : q.sent_at ? `Sent ${new Date(q.sent_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : null}
            figure={money(q.amount)}
            word={statusWord(q.status)}
            stamp={relTime(q.updated_at)}
            onOpen={() => onOpen('quote', q.id)}
          />
        ))}
      </RecordGroup>

      <RecordGroup heading="Jobs" count={jobs.length}>
        {jobs.map((j: any) => {
          const c = stageColor(j.stage)
          const contract = Number(j.amount || 0) + (coByJob.get(j.id) || 0)
          const paid = paidByJob.get(j.id) || 0
          const billable = j.stage === 'job' || j.stage === 'invoice' || j.stage === 'closed'
          // Under 50 cents is rounding dust, as in rollups.ts.
          const balance = Math.max(0, contract - paid)
          const due = balance > 0.5
          const pct = contract > 0 ? Math.min(100, Math.round((paid / contract) * 100)) : 0
          const stamp = relTime(j.updated_at)
          return (
            <li key={j.id}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.99 }}
                whileHover={{ y: -2, backgroundColor: 'var(--v3-surface-3)' }}
                transition={{ type: 'spring', stiffness: 620, damping: 28 }}
                onClick={() => { hapticTap(); onOpen('job', j.id) }}
                style={RECORD_ROW_STYLE}
              >
                <span aria-hidden="true" style={{
                  position: 'absolute',
                  left: 0, top: 12, bottom: 12,
                  width: 3,
                  borderRadius: '0 3px 3px 0',
                  background: c,
                  boxShadow: `0 0 12px ${c}66`
                }} />

                {/* Row 1, title + amount */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={TITLE_STYLE}>{j.name || 'Untitled'}</div>
                    <div style={DETAIL_STYLE}>{j.job_title || j.job_type || '\u2003'}</div>
                  </div>
                  <div style={{ flexShrink: 0, textAlign: 'right' }}>
                    <div style={AMOUNT_STYLE}>{money(contract)}</div>
                    <Eyebrow as="div" style={{ marginTop: 4, color: c }}>
                      {stageLabel(String(j.stage || ''))}
                    </Eyebrow>
                  </div>
                </div>

                {/* Row 2, paid bar (only when there's money to track) */}
                {contract > 0 && billable && (
                  <div>
                    <div style={{
                      height: 4, borderRadius: 10,
                      background: 'var(--v3-glass-tint-2)',
                      overflow: 'hidden'
                    }}>
                      <div style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: pct >= 100 ? 'var(--v3-success-bright, #2D7A4F)' : c,
                        borderRadius: 10
                      }} />
                    </div>
                    <div style={{
                      marginTop: 6,
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      gap: 8,
                      fontFamily: 'var(--font-body)',
                      fontSize: 12, fontWeight: 600,
                      letterSpacing: 0,
                      color: 'var(--v3-text-muted)',
                      fontVariantNumeric: 'tabular-nums'
                    }}>
                      <span>
                        {money(paid)} paid{paid > 0 ? ` · ${pct}%` : ''}
                      </span>
                      <span style={{ color: due ? 'var(--v3-danger-text)' : 'var(--v3-success-text)' }}>
                        {due ? `${money(balance)} due` : 'Paid in full'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Row 3, last-touch stamp */}
                {stamp && (
                  <Eyebrow as="div" style={{ color: 'var(--v3-text-faint, var(--v3-text-muted))', fontVariantNumeric: 'tabular-nums' }}>
                    {updatedLabel(stamp)}
                  </Eyebrow>
                )}
              </motion.button>
            </li>
          )
        })}
      </RecordGroup>

      <RecordGroup heading="Invoices" count={invoices.length}>
        {invoices.map((inv: any) => (
          <RecordRow
            key={inv.id}
            color={stageColor('invoice')}
            title={inv.title || invoiceReference({ ...inv, client_id: inv.client_id || clientId }, companyName)}
            detail={inv.due_at ? `Due ${new Date(inv.due_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : null}
            figure={money(inv.amount)}
            word={statusWord(inv.status)}
            stamp={relTime(inv.updated_at || inv.created_at)}
            onOpen={() => onOpen('invoice', inv.id)}
          />
        ))}
      </RecordGroup>
    </div>
  )
}

/* ============================================================
   NotesList, communication log across all the client's jobs
   ============================================================ */

function NotesList({ notes }: any) {
  if (notes.length === 0) return <EmptyCard label="No notes on this customer's jobs yet." />
  return (
    <div style={{ padding: '12px 0 24px' }}>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {notes.map((n: any) => {
          const body = n.text || n.body || ''
          const title = n.parsed?.summary || (body.split('\n').find((l: any) => l.trim()) || '').slice(0, 80) || 'Untitled'
          return (
            <li key={n.id} style={{
              position: 'relative',
              padding: '12px 12px 12px 24px',
              borderRadius: 10,
              background: 'var(--v3-surface)',
              border: '1px solid var(--v3-border-strong)',
              boxShadow: 'inset 0 1px 0 var(--v3-glass-tint), 0 1px 2px rgba(20, 20, 20, 0.22)',
              overflow: 'hidden'
            }}>
              <span aria-hidden="true" style={{
                position: 'absolute',
                left: 0, top: 12, bottom: 12,
                width: 3,
                borderRadius: '0 3px 3px 0',
                background: 'var(--v3-primary)',
                boxShadow: '0 0 12px rgba(201, 150, 58, 0.45)'
              }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <h4 style={{
                  margin: 0,
                  fontFamily: 'var(--font-body)',
                  fontSize: 14, fontWeight: 700,
                  color: 'var(--v3-text)',
                  letterSpacing: 0,
                  overflowWrap: 'anywhere'
                }}>
                  {title}
                </h4>
                <span style={{
                  flexShrink: 0,
                  fontFamily: 'var(--font-body)',
                  fontSize: 12,
                  color: 'var(--v3-text-muted)',
                  fontVariantNumeric: 'tabular-nums'
                }}>
                  {new Date(n.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                </span>
              </div>
              {body && body !== title && (
                <p style={{
                  margin: '6px 0 0',
                  fontFamily: 'var(--font-body)',
                  fontSize: 12,
                  color: 'var(--v3-text-muted)',
                  whiteSpace: 'pre-wrap'
                }}>{body}</p>
              )}
              {n.fh_contacts?.name && (
                <Eyebrow tone="gold" style={{ gap: 4, marginTop: 8, padding: '4px 8px', borderRadius: 10, background: 'var(--v3-primary-soft)', border: '1px solid color-mix(in srgb, var(--v3-primary) 28%, transparent)' }}>
                  <Briefcase size={10} />
                  {n.fh_contacts.name}
                </Eyebrow>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* ============================================================
   FilesList, files + photos across the client's jobs
   ============================================================ */

function FilesList({ rows }: any) {
  if (rows.length === 0) return <EmptyCard label="No files or photos across this customer's jobs." />
  function fmtSize(n: any) {
    if (!n) return ''
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
    return `${(n / (1024 * 1024)).toFixed(1)} MB`
  }
  async function open(row: any) {
    const bucket = row.kind === 'photo' ? 'job-photos' : 'job-files'
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(row.storage_path, 60 * 60)
    if (error || !data?.signedUrl) {
      toastError('Could not open', plainError(error, 'Try again.'))
      return
    }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  return (
    <div style={{ padding: '12px 0 24px' }}>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((r: any) => (
          <li key={r.id} style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '12px 12px',
            borderRadius: 10,
            background: 'var(--v3-surface)',
            border: '1px solid var(--v3-border-strong)',
            boxShadow: 'inset 0 1px 0 var(--v3-glass-tint), 0 1px 2px rgba(20, 20, 20, 0.22)'
          }}>
            <span aria-hidden="true" style={{
              flexShrink: 0,
              width: 34, height: 34, borderRadius: 10,
              background: 'var(--v3-primary-soft)',
              border: '1px solid color-mix(in srgb, var(--v3-primary) 30%, transparent)',
              color: 'var(--v3-primary-text)',
              display: 'grid', placeItems: 'center'
            }}>
              {r.kind === 'photo' ? <ImageIcon size={15} /> : <Paperclip size={15} />}
            </span>
            <button type="button" onClick={() => open(r)} style={{
              flex: 1, minWidth: 0,
              background: 'transparent', border: 'none', padding: 0, textAlign: 'left',
              cursor: 'pointer', color: 'var(--v3-text)',
              WebkitTapHighlightColor: 'transparent'
            }}>
              <div style={{
                fontFamily: 'var(--font-body)',
                fontSize: 14, fontWeight: 700,
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
              }}>
                {r.filename}
              </div>
              <div style={{
                marginTop: 2,
                fontFamily: 'var(--font-body)',
                fontSize: 12,
                color: 'var(--v3-text-muted)',
                fontVariantNumeric: 'tabular-nums'
              }}>
                {fmtSize(r.size_bytes)} · {r.fh_contacts?.name || 'job'} · {new Date(r.uploaded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </div>
            </button>
            <button type="button" onClick={() => open(r)} aria-label="Open" style={{
              flexShrink: 0,
              width: 40, height: 40, borderRadius: 10,
              border: '1px solid var(--v3-border-strong)',
              background: 'transparent',
              color: 'var(--v3-text-muted)',
              cursor: 'pointer',
              display: 'grid', placeItems: 'center'
            }}>
              <Download size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function EmptyCard({ label }: any) {
  return (
    <div className="v3-empty" style={{ margin: '12px 0 24px' }}>
      {label}
    </div>
  )
}
