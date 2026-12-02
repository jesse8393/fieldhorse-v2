// Waits for you, /waiting and /waiting/:runId (Parker leads phase 1,
// Task 9; agents spec section 7). Every draft an agent held and every
// escalation that waits on the owner, newest first, one card each.
//
// A card is who (name, town, which agent), why it waits in one plain line,
// what the agent needs from the owner when it said, and its one focus: the
// draft text, editable before it goes. A booking the agent tried and the
// worker refused shows the type, the Central time and why, so the owner
// never sends a text that promises a time nobody booked; a booking Send
// will make shows too. Every card can be skipped.
//
// Trust rules, as in the Inbox thread:
//   * Nothing goes without a tap. Send approves the run with the text as it
//     stands (fh_agent_run_approve, p_body), Skip turns it down, Take over
//     stops the agents on that client for good and asks for a second tap.
//   * Send stays off while the text names the owner, carries a dollar
//     amount, or still promises a time the worker said nobody booked.
//   * When the time a draft would book is gone (passed, or taken since),
//     Send becomes "Send text only": the words go as the owner's own text
//     once the time in them is changed, and nothing is booked. A booking
//     with no words can only be skipped then.
//   * Send and Take over show only for owners, admins and managers (the
//     functions refuse everyone else with 42501, which reads as a plain line).
//   * With no signal nothing is sent and nothing waits to go out later.
//   * A text link opens /waiting/:runId: that card comes first and is
//     marked; one already handled says so, and the note can be closed.
//   * When a card leaves, focus moves to the next card, or the title.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarCheck,
  CalendarX,
  CheckCheck,
  CircleAlert,
  Hand,
  MessageSquare,
  ShieldAlert,
  UserCheck,
  X
} from 'lucide-react'
import { Button, EmptyState, Icon, IconButton, Skeleton } from '../../components/fh'
import { initialsFor } from '../../components/fh/Monogram.tsx'
import DataErrorState from '../../components/DataErrorState.tsx'
import DraftRestored from '../../components/DraftRestored.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { canSeeFinancials } from '../../lib/permissions.ts'
import { draftChannel, draftSendsLine, inboxKeys, listTimeLabel } from '../../lib/inbox.ts'
import { companyBrandingKey, fetchCompanyBranding } from '../../lib/companyBranding.ts'
import {
  bookingPassed,
  bookingView,
  callName,
  failureLine,
  holdReasonLine,
  ownerNameWords,
  refusedBookingView,
  send,
  sendBlock,
  sendBlockLine,
  sendTextOnly,
  skip,
  takeOver,
  useWaiting,
  waitingKeys,
  WaitingError,
  type WaitingItem
} from '../../lib/waiting.ts'
import { useEditDraft } from '../../lib/useEditDraft.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { useNow } from '../../lib/useNow.ts'
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts'
import { toastError, toastInfo, toastSuccess } from '../../lib/toast.ts'
import './waiting.css'

/** How long a handled card takes to leave (waiting.css, .fhw-card.is-leaving). */
const LEAVE_MS = 220

/** The hold reasons another part of the card already says. */
const SAID_BY_SUMMARY = 'agent requested owner review'
const SAID_BY_REFUSED = 'time not offered'

/** "a phone call", "an estimate visit" */
function aBooking(what: string): string {
  const lower = what.toLowerCase()
  return `${/^[aeiou]/.test(lower) ? 'an' : 'a'} ${lower}`
}

function threadLink(item: WaitingItem): string {
  return item.conversationId
    ? `/inbox/${encodeURIComponent(item.conversationId)}`
    : `/inbox?client=${encodeURIComponent(item.clientId)}`
}

/** "2 drafts to check, 1 needs you" */
function summaryLine(items: WaitingItem[]): string {
  const drafts = items.filter((i) => i.kind === 'draft').length
  const asks = items.length - drafts
  const parts = [
    drafts ? `${drafts} ${drafts === 1 ? 'draft' : 'drafts'} to check` : '',
    asks ? `${asks} ${asks === 1 ? 'needs' : 'need'} you` : ''
  ].filter(Boolean)
  return parts.join(', ')
}

/** Grows a text area to fit what is in it. */
function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxRows = 12) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24
    el.style.height = `${Math.min(el.scrollHeight + 2, line * maxRows + 24)}px`
  }, [ref, value, maxRows])
}

/**
 * The owner's names, which Send never lets through: from the company's
 * branding (its earliest owner's profile), and from the person's own profile
 * when they are the owner.
 */
function useOwnerNames(orgId: string | null | undefined): string[] {
  const { role, orgName } = useMembership()
  const { profile } = useProfile()
  const branding = useQuery({
    queryKey: companyBrandingKey(orgId),
    queryFn: () => fetchCompanyBranding(orgId as string),
    enabled: !!orgId
  })
  return useMemo(() => {
    const names = new Set(ownerNameWords(branding.data?.full_name, branding.data?.company_name ?? orgName))
    if (role === 'owner') ownerNameWords(profile?.full_name, profile?.company_name ?? orgName).forEach((n) => names.add(n))
    return [...names]
  }, [branding.data, role, orgName, profile?.full_name, profile?.company_name])
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function WhyLine({ item }: { item: WaitingItem }) {
  const reason = item.holdReason?.trim().toLowerCase() ?? ''
  // Said already: by the agent's own note, or by the refused booking.
  if (item.summary && (!reason || reason === SAID_BY_SUMMARY)) return null
  if (item.refusedBooking && reason === SAID_BY_REFUSED) return null
  return (
    <p className="fhw-why">
      <Icon icon={ShieldAlert} size={18} className="fhw-why__icon" />
      <span>{holdReasonLine(item.holdReason, item.kind)}</span>
    </p>
  )
}

/** What the agent needs from the owner, in its own words: on drafts and escalations alike. */
function AskBlock({ item }: { item: WaitingItem }) {
  if (!item.summary) return null
  return (
    <div className="fhw-ask">
      <p className="fhw-ask__label">
        <Icon icon={Hand} size={18} />
        <span>Needs you</span>
      </p>
      <p className="fhw-ask__text">{item.summary}</p>
    </div>
  )
}

/** The booking the agent tried and the worker refused: the type, the time, and why, once each. */
function RefusedFact({ item }: { item: WaitingItem }) {
  if (!item.refusedBooking) return null
  const r = refusedBookingView(item.refusedBooking)
  return (
    <div className="fhw-fact is-refused">
      <span className="fhw-fact__icon" aria-hidden="true"><Icon icon={CalendarX} size={18} /></span>
      <span className="fhw-fact__text">
        <span className="fhw-fact__title">Tried to book {aBooking(r.what)}</span>
        <span className="fhw-fact__sub">{r.when}</span>
        <span className="fhw-fact__note">{r.why}</span>
      </span>
    </div>
  )
}

/** What Send books, right above Send so the tap is never a surprise; or that its time is gone. */
function BookingFact({ item, gone, passed }: { item: WaitingItem; gone: boolean; passed: boolean }) {
  if (!item.booking) return null
  const b = bookingView(item.booking)
  if (gone) {
    return (
      <div className="fhw-fact is-refused">
        <span className="fhw-fact__icon" aria-hidden="true"><Icon icon={CalendarX} size={18} /></span>
        <span className="fhw-fact__text">
          <span className="fhw-fact__title">{passed ? `The ${b.what.toLowerCase()} time has passed` : 'That time is no longer open'}</span>
          <span className="fhw-fact__sub">{b.when}</span>
          <span className="fhw-fact__note">{item.body ? 'Nothing will be booked. Send the text alone, or skip it.' : 'Nothing can be booked now. Skip it.'}</span>
        </span>
      </div>
    )
  }
  return (
    <div className="fhw-fact">
      <span className="fhw-fact__icon" aria-hidden="true"><Icon icon={CalendarCheck} size={18} /></span>
      <span className="fhw-fact__text">
        <span className="fhw-fact__title">{item.body ? 'Send also books' : 'Books'} {aBooking(b.what)}</span>
        <span className="fhw-fact__sub">{b.when}</span>
      </span>
    </div>
  )
}

type How = 'sent' | 'skipped' | 'took' | 'gone'

type CardProps = {
  item: WaitingItem
  index: number
  orgId: string
  canAct: boolean
  viewerIsOwner: boolean
  ownerNames: string[]
  now: number
  /** Another escalation for this client still waits: Skip leaves the agents paused. */
  moreAsksForClient: boolean
  target: boolean
  leaving: boolean
  onHandled: (item: WaitingItem, how: How) => void
}

function WaitingCard({ item, index, orgId, canAct, viewerIsOwner, ownerNames, now, moreAsksForClient, target, leaving, onHandled }: CardProps) {
  const draft = useEditDraft(item.body !== null ? `waiting-draft:${item.runId}` : null, { text: item.body ?? '' }, { from: item.body ?? '' })
  const text = draft.form.text
  const areaRef = useRef<HTMLTextAreaElement>(null)
  useAutosize(areaRef, text)
  const [busy, setBusy] = useState<null | 'send' | 'skip' | 'take'>(null)
  const [slotGone, setSlotGone] = useState(false)
  const take = useSecondTap()

  const hasText = item.body !== null
  const passed = !!item.booking && bookingPassed(item.booking, now)
  const bookingGone = !!item.booking && (passed || slotGone)
  const textOnly = hasText && bookingGone
  const block = hasText
    ? sendBlock({ text, original: item.body, holdReason: item.holdReason, ownerNames, needsTimeEdit: textOnly })
    : null
  const sendOff = block !== null || (!hasText && bookingGone)
  const sendLabel = !hasText ? 'Book it' : textOnly ? 'Send text only' : item.booking ? 'Send and book' : 'Send'
  const via = block
    ? sendBlockLine(block, { viewerIsOwner })
    : textOnly
      ? 'Sends as your own text, without the booking.'
      : draftSendsLine({ channel: draftChannel(item.channel) ?? 'sms', subject: item.subject, name: item.clientName })
  const who = callName(item.clientName)

  async function run(kind: 'send' | 'skip' | 'take', action: () => Promise<unknown>, how: 'sent' | 'skipped' | 'took') {
    if (busy) return
    setBusy(kind)
    try {
      await action()
      if (kind !== 'take') draft.discard()
      onHandled(item, how)
    } catch (e) {
      if (e instanceof WaitingError && e.gone) {
        draft.discard()
        onHandled(item, 'gone')
      } else {
        if (e instanceof WaitingError && e.slotGone) setSlotGone(true)
        toastError(failureLine(e, 'Something went wrong. Try again.'))
      }
    } finally {
      setBusy(null)
    }
  }

  const onSend = () => {
    if (sendOff) return
    hapticTap()
    if (textOnly) void run('send', () => sendTextOnly(item, text), 'sent')
    else void run('send', () => send(item.runId, hasText ? text : null), 'sent')
  }
  const onSkip = () => {
    hapticTap()
    const resume = item.kind === 'escalation' && !moreAsksForClient ? { orgId, clientId: item.clientId } : undefined
    void run('skip', () => skip(item.runId, { resume }), 'skipped')
  }
  const onTake = () => {
    hapticTap()
    take.tap(() => { void run('take', () => takeOver(item.clientId, orgId), 'took') })
  }

  return (
    <article
      className={`fhw-card${target ? ' is-target' : ''}${leaving ? ' is-leaving' : ''}`}
      style={{ '--fhw-i': Math.min(index, 6) } as CSSProperties}
      aria-labelledby={`fhw-name-${item.runId}`}
    >
      <header className="fhw-card__head">
        <span className="fhw-initials" aria-hidden="true">{initialsFor(item.clientName)}</span>
        <div className="fhw-card__who">
          <h2 className="fhw-card__name" id={`fhw-name-${item.runId}`} tabIndex={-1}>{item.clientName}</h2>
          <p className="fhw-card__meta">
            {[item.town, item.agentName].filter(Boolean).join(' · ')}
          </p>
        </div>
        <time className="fhw-card__time" dateTime={item.createdAt}>{listTimeLabel(item.createdAt)}</time>
      </header>

      <WhyLine item={item} />
      <RefusedFact item={item} />
      <AskBlock item={item} />

      {item.kind === 'draft' && hasText && (
        <div className="fhw-draft">
          {draft.restored && <DraftRestored onDiscard={draft.discard} discardLabel="Discard changes" />}
          <div className="fhw-draft__label-row">
            <label className="fhw-draft__label" htmlFor={`fhw-text-${item.runId}`}>{item.agentName}&rsquo;s draft</label>
            <span className="fhw-draft__hint" aria-hidden="true">Tap to edit</span>
          </div>
          <textarea
            ref={areaRef}
            id={`fhw-text-${item.runId}`}
            className="fhw-draft__text"
            rows={2}
            value={text}
            readOnly={!canAct || busy !== null}
            aria-describedby={`fhw-via-${item.runId}`}
            onChange={(e) => draft.set('text', e.target.value)}
          />
          <p className={`fhw-draft__via${block ? ' is-blocked' : ''}`} id={`fhw-via-${item.runId}`}>{via}</p>
        </div>
      )}

      <BookingFact item={item} gone={bookingGone} passed={passed} />

      <div className="fhw-bar">
        <div className="fhw-actions">
          {item.kind === 'draft' && canAct && (
            <Button
              variant="primary"
              size="md"
              className="fhw-actions__main"
              loading={busy === 'send'}
              disabled={sendOff || (busy !== null && busy !== 'send')}
              onClick={onSend}
            >
              {sendLabel}
            </Button>
          )}
          {item.kind === 'escalation' && (
            <Button variant="primary" size="md" className="fhw-actions__main" icon={MessageSquare} to={threadLink(item)}>
              Reply to {who}
            </Button>
          )}
          <Button variant="secondary" size="md" loading={busy === 'skip'} disabled={busy !== null && busy !== 'skip'} onClick={onSkip}>
            Skip
          </Button>
        </div>

        <footer className="fhw-card__foot">
          {canAct && (
            <button
              type="button"
              className={`fhw-link${take.armed ? ' is-armed' : ''}`}
              disabled={busy !== null}
              aria-live="polite"
              onClick={onTake}
            >
              <Icon icon={UserCheck} size={18} />
              <span>{busy === 'take' ? 'Taking over' : take.armed ? `Tap again: agents stop texting ${who}` : 'Take over'}</span>
            </button>
          )}
          {item.kind === 'draft' && (
            <Link className="fhw-link" to={threadLink(item)}>
              <Icon icon={MessageSquare} size={18} />
              <span>See the conversation</span>
            </Link>
          )}
        </footer>
      </div>
    </article>
  )
}

function CardSkeleton() {
  return (
    <div className="fhw-card fhw-card--skeleton" aria-hidden="true">
      <div className="fhw-card__head">
        <Skeleton shape="circle" size={40} />
        <div className="fhw-card__who">
          <Skeleton width="48%" height={16} />
          <Skeleton width="34%" height={12} />
        </div>
      </div>
      <Skeleton shape="block" height={36} />
      <Skeleton shape="block" height={96} />
      <div className="fhw-actions">
        <Skeleton shape="block" height={48} />
        <Skeleton shape="block" height={48} width={88} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

export default function WaitingList() {
  const { runId } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { role } = useMembership()
  const canAct = canSeeFinancials(role)
  const waiting = useWaiting()
  const orgId = waiting.orgId
  const ownerNames = useOwnerNames(orgId)
  const now = useNow().getTime()
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set())
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  const items = useMemo(() => {
    const list = waiting.data ?? []
    if (!runId) return list
    const hit = list.find((i) => i.runId === runId)
    return hit ? [hit, ...list.filter((i) => i !== hit)] : list
  }, [waiting.data, runId])
  const targetMissing = !!runId && waiting.isSuccess && !items.some((i) => i.runId === runId)

  function closeNotice() {
    hapticTap()
    navigate('/waiting', { replace: true })
  }

  function onHandled(item: WaitingItem, how: How) {
    const who = callName(item.clientName)
    if (how === 'sent') { hapticSuccess(); toastSuccess(item.body ? `Sent to ${who}` : 'Booked') }
    else if (how === 'skipped') toastInfo('Skipped.')
    else if (how === 'took') { hapticSuccess(); toastSuccess(`${who} is yours`, 'Agents stopped texting them for good.') }
    else toastInfo('This one was already handled.')
    // A take over turns down every waiting run for that client.
    const gone = (i: WaitingItem) => (how === 'took' ? i.clientId === item.clientId : i.runId === item.runId)
    const ids = items.filter(gone).map((i) => i.runId)
    // Focus goes to the card that takes this one's place, or the title.
    const at = items.findIndex((i) => i.runId === item.runId)
    const rest = items.filter((i) => !gone(i))
    const next = rest.find((i) => items.indexOf(i) > at) ?? rest[rest.length - 1] ?? null
    setLeaving((s) => new Set([...s, ...ids]))
    window.setTimeout(() => {
      queryClient.setQueryData<WaitingItem[]>(waitingKeys.list(orgId), (old) => old?.filter((i) => !gone(i)))
      setLeaving((s) => { const nextSet = new Set(s); ids.forEach((id) => nextSet.delete(id)); return nextSet })
      void queryClient.invalidateQueries({ queryKey: waitingKeys.all })
      void queryClient.invalidateQueries({ queryKey: inboxKeys.all })
      if (runId && ids.includes(runId)) navigate('/waiting', { replace: true })
      window.requestAnimationFrame(() => {
        const heading = next ? document.getElementById(`fhw-name-${next.runId}`) : null
        ;(heading ?? titleRef.current)?.focus({ preventScroll: true })
      })
    }, LEAVE_MS)
  }

  let body
  if (waiting.isPending) {
    body = (
      <div className="fhw-list" role="status" aria-label="Loading what waits for you">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    )
  } else if (waiting.isError) {
    body = (
      <DataErrorState
        title="Could not load what waits for you"
        message="Check your connection and try again."
        actionLabel="Try again"
        onRetry={() => { void waiting.refetch() }}
      />
    )
  } else if (items.length === 0) {
    body = (
      <div className="fhw-empty">
        <EmptyState
          icon={CheckCheck}
          title="Nothing waits for you."
          sub="When an agent holds a text or needs your call, it lands here."
        />
      </div>
    )
  } else {
    body = (
      <div className="fhw-list">
        {items.map((item, index) => (
          <WaitingCard
            key={item.runId}
            item={item}
            index={index}
            orgId={orgId as string}
            canAct={canAct}
            viewerIsOwner={role === 'owner'}
            ownerNames={ownerNames}
            now={now}
            moreAsksForClient={items.some((i) => i !== item && i.kind === 'escalation' && i.clientId === item.clientId)}
            target={item.runId === runId}
            leaving={leaving.has(item.runId)}
            onHandled={onHandled}
          />
        ))}
      </div>
    )
  }

  const count = waiting.isSuccess ? items.length : null
  return (
    <div className="fhw">
      <header className="fhw-head">
        <h1 className="fhw-title" ref={titleRef} tabIndex={-1}>Waits for you</h1>
        {count !== null && count > 0 && <p className="fhw-count">{summaryLine(items)}</p>}
      </header>

      {targetMissing && (
        <div className="fhw-notice" role="status">
          <Icon icon={CircleAlert} size={18} className="fhw-notice__icon" />
          <p className="fhw-notice__text">That one was already handled.</p>
          <IconButton aria-label="Close this note" icon={X} variant="plain" size={44} onClick={closeNotice} />
        </div>
      )}

      {body}
    </div>
  )
}
