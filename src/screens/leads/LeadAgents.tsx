// The two lead buttons from Parker leads phase 1, Task 9, on /leads/:id.
//
//   CallOutcome   After a booked phone call with a Parker representative,
//                 one tap says how it went: Book a visit (the agent texts
//                 visit times), Quote, no visit (opens a new quote and the
//                 owner takes the lead), or Not a fit (the agent writes a
//                 polite note for approval). For a client the owner took
//                 over, Book a visit drafts the times for his OK instead.
//                 It shows only once the latest held phone call has started
//                 and while it has no outcome. "Not now" hides it on this
//                 device, and "Show call outcome" brings it back.
//   TakeOver      "Take over": the agents stop texting this client for good
//                 (fh_owner_takeover). A second tap confirms. Once taken, the
//                 row says the owner has it.
//
// LeadDetail renders both only for owners, admins and managers of a company
// whose engine is on and that has an owner alert phone (agentsOn), so every
// other company sees the lead screen exactly as before.

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, PhoneCall, UserCheck, X } from 'lucide-react'
import { Button, Icon, IconButton } from '../../components/fh'
import { useNow } from '../../lib/useNow.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import {
  CALL_OUTCOMES,
  callName,
  callNeedingOutcome,
  callOutcomeNote,
  companyTimeLabel,
  failureLine,
  loadClientCalls,
  loadOwnerHandling,
  outcomeHint,
  setCallOutcome,
  takeOver,
  waitingKeys,
  type CallOutcome
} from '../../lib/waiting.ts'

const HIDDEN_PREFIX = 'fh:call-outcome-hidden:'

function isHidden(appointmentId: string): boolean {
  try { return localStorage.getItem(HIDDEN_PREFIX + appointmentId) === '1' } catch { return false }
}

function hide(appointmentId: string) {
  try { localStorage.setItem(HIDDEN_PREFIX + appointmentId, '1') } catch { /* private mode: hidden for now only */ }
}

function unhide(appointmentId: string) {
  try { localStorage.removeItem(HIDDEN_PREFIX + appointmentId) } catch { /* private mode */ }
}

/** Whether the owner took this client over (owner_handling). Shared by both panels. */
function useHandling(orgId: string, clientId: string) {
  return useQuery({
    queryKey: waitingKeys.handling(orgId, clientId),
    queryFn: () => loadOwnerHandling(orgId, clientId),
    refetchOnMount: 'always',
    staleTime: 30_000
  })
}

type Props = {
  orgId: string
  clientId: string
  /** The client's name, for the lines that name them. */
  name: string
  /** Called after a write that changes the lead (not a fit closes it as lost). */
  onLeadChanged?: () => void
}

export function CallOutcome({ orgId, clientId, name, onLeadChanged }: Props) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const now = useNow()
  const calls = useQuery({
    queryKey: waitingKeys.calls(orgId, clientId),
    queryFn: () => loadClientCalls(orgId, clientId),
    refetchOnMount: 'always',
    staleTime: 30_000
  })
  const handling = useHandling(orgId, clientId).data === true
  const [busy, setBusy] = useState<CallOutcome | null>(null)
  const [done, setDone] = useState<{ title: string; body: string } | null>(null)
  // Calls hidden or shown again on this screen; storage keeps "Not now" between visits.
  const [hiddenNow, setHiddenNow] = useState<Record<string, boolean>>({})

  const due = callNeedingOutcome(calls.data ?? [], now.getTime())

  async function choose(outcome: CallOutcome) {
    if (!due || busy) return
    hapticTap()
    setBusy(outcome)
    try {
      const result = await setCallOutcome(due.id, outcome)
      hapticSuccess()
      void queryClient.invalidateQueries({ queryKey: waitingKeys.all })
      onLeadChanged?.()
      if (outcome === 'quote_no_visit' && result.quotePath && !result.already) {
        toastSuccess('Marked: Quote, no visit', 'Agents stopped on this lead.')
        navigate(result.quotePath)
        return
      }
      setDone(callOutcomeNote(outcome, result, { handling }))
    } catch (e) {
      toastError(failureLine(e, 'Could not save how the call went. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  if (done) {
    return (
      <section className="fhla-card fhla-card--done" aria-live="polite" aria-label="Call outcome">
        <span className="fhla-card__icon" aria-hidden="true"><Icon icon={CircleCheck} size={22} /></span>
        <div className="fhla-card__text">
          <p className="fhla-card__title">{done.title}</p>
          <p className="fhla-card__sub">{done.body}</p>
        </div>
        <IconButton aria-label="Close" icon={X} variant="plain" size={44} onClick={() => { hapticTap(); setDone(null) }} />
      </section>
    )
  }

  if (!due) return null
  if (hiddenNow[due.id] ?? isHidden(due.id)) {
    return (
      <button
        type="button"
        className="fhla-show"
        onClick={() => { hapticTap(); unhide(due.id); setHiddenNow((h) => ({ ...h, [due.id]: false })) }}
      >
        <Icon icon={PhoneCall} size={18} />
        <span>Show call outcome</span>
      </button>
    )
  }
  const when = companyTimeLabel(due.start_at)
  return (
    <section className="fhla-card fhla-outcome" aria-labelledby="fhla-outcome-title">
      <div className="fhla-outcome__head">
        <span className="fhla-card__icon" aria-hidden="true"><Icon icon={PhoneCall} size={22} /></span>
        <div className="fhla-card__text">
          <h2 className="fhla-card__title" id="fhla-outcome-title">How did the call go?</h2>
          <p className="fhla-card__sub">Your call with {callName(name)}{when ? `, ${when}` : ''}</p>
        </div>
      </div>
      <div className="fhla-choices">
        {CALL_OUTCOMES.map((o) => (
          <button
            key={o.key}
            type="button"
            className={`fhla-choice${busy === o.key ? ' is-busy' : ''}`}
            disabled={busy !== null}
            aria-busy={busy === o.key || undefined}
            onClick={() => { void choose(o.key) }}
          >
            <span className="fhla-choice__label">{busy === o.key ? 'Saving' : o.label}</span>
            <span className="fhla-choice__hint">{outcomeHint(o.key, handling)}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="fhla-later"
        disabled={busy !== null}
        onClick={() => { hapticTap(); hide(due.id); setHiddenNow((h) => ({ ...h, [due.id]: true })) }}
      >
        Not now
      </button>
    </section>
  )
}

export function TakeOver({ orgId, clientId, name }: Props) {
  const queryClient = useQueryClient()
  const handling = useHandling(orgId, clientId)
  const take = useSecondTap()
  const [busy, setBusy] = useState(false)
  const who = callName(name)

  async function run() {
    setBusy(true)
    try {
      await takeOver(clientId, orgId)
      hapticSuccess()
      toastSuccess(`${who} is yours`, 'Agents stopped texting them for good.')
      queryClient.setQueryData(waitingKeys.handling(orgId, clientId), true)
      void queryClient.invalidateQueries({ queryKey: waitingKeys.all })
    } catch (e) {
      toastError(failureLine(e, 'Could not take this customer over. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (handling.isPending) return null
  if (handling.data === true) {
    return (
      <div className="fhla-row is-yours">
        <Icon icon={CircleCheck} size={18} className="fhla-row__icon" />
        <p className="fhla-row__text">
          <span className="fhla-row__title">You have this one</span>
          <span className="fhla-row__sub">Agents will not text {who}.</span>
        </p>
      </div>
    )
  }
  return (
    <div className="fhla-row">
      <Icon icon={UserCheck} size={18} className="fhla-row__icon" />
      <p className="fhla-row__text">
        <span className="fhla-row__title">Take over this lead</span>
        <span className="fhla-row__sub">{take.armed ? `Tap again and agents stop texting ${who} for good.` : `Agents stop texting ${who}. You take it from here.`}</span>
      </p>
      <Button
        variant={take.armed ? 'destructive' : 'secondary'}
        size="mini"
        loading={busy}
        aria-live="polite"
        onClick={() => { hapticTap(); take.tap(() => { void run() }) }}
      >
        {take.armed ? 'Tap again' : 'Take over'}
      </Button>
    </div>
  )
}
