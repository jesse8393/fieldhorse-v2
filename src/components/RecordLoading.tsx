import { useMemo, useState } from 'react'
import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import NoSignal from './NoSignal.tsx'
import Skeleton, { SkeletonRow } from './fh/Skeleton.tsx'
import { cachedHeading, type RecordNoun } from '../lib/cachedRecord.ts'
import { deviceWord, useOnline } from '../lib/connection.ts'

// What a record's screen shows until its own read lands (a job, a client,
// a lead, an invoice). One component, so the four behave the same.
//
// * It opens with the record's name on it, taken from what the app has
//   already read (the list the person just tapped), and with Back, so the
//   screen is never anonymous gray bars (UI and UX audit, states-14).
// * The placeholders under the name are shaped like the screen that
//   follows, from the design system's Skeleton (craft-phone-m4).
// * With no signal and nothing saved for this record, the read is paused
//   and will not finish, so it says so instead of shimmering for good:
//   "This job has not been saved on this phone yet." with Try again and
//   Back (states-3). It opens by itself when the signal is back.

export type RecordLoadingProps = {
  /** The word this screen uses for the record. */
  noun: RecordNoun
  id: string | undefined
  /**
   * Leave out when the screen draws its own header with Back above this;
   * then no second Back is drawn here.
   */
  onBack?: () => void
  /** Where Back goes, such as "Jobs": the control reads "‹ Jobs". */
  backLabel?: string
  /** Read the record again. */
  onRetry?: () => void
  /** 'job' draws the job page's quick actions and tabs; 'detail' a plain record. */
  shape?: 'job' | 'detail'
  /** The name is the screen's title unless the screen already has one. */
  nameAs?: 'h1' | 'p'
}

// The words on screen. A client is a customer to the person using the
// app (the owner's naming, 2026-12-02); the key stays as the code has it.
const WORD: Record<RecordNoun, string> = { job: 'job', client: 'customer', lead: 'lead', invoice: 'invoice' }
const ARTICLE: Record<RecordNoun, string> = { job: 'the job', client: 'the customer', lead: 'the lead', invoice: 'the invoice' }

export default function RecordLoading({ noun, id, onBack, backLabel, onRetry, shape = 'detail', nameAs = 'h1' }: RecordLoadingProps) {
  const client = useQueryClient()
  const online = useOnline()
  const [note, setNote] = useState('')
  const heading = useMemo(() => cachedHeading(client, noun, id), [client, noun, id])
  const Name = nameAs

  const name = heading && (
    <>
      <Name className="fhc-recload__name">{heading.name}</Name>
      {heading.sub && <p className="fhc-recload__sub">{heading.sub}</p>}
    </>
  )

  if (!online) {
    return (
      <div className={`fhc-recload fhc-recload--away${onBack ? '' : ' fhc-recload--plain'}`}>
        {name}
        <NoSignal
          testId="record-not-saved"
          title={`This ${WORD[noun]} has not been saved on this ${deviceWord()} yet.`}
          sub="It will open when the signal is back."
          note={note}
          onRetry={() => {
            // The browser still reports no connection: nothing to try.
            if (typeof navigator !== 'undefined' && navigator.onLine === false) { setNote('Still no signal.'); return }
            setNote('')
            onlineManager.setOnline(true)
            onRetry?.()
          }}
          onBack={onBack}
        />
      </div>
    )
  }

  return (
    <div className={`fhc-recload${onBack ? '' : ' fhc-recload--plain'}`}>
      {onBack && (
        <button type="button" className="fhc-recload__back" onClick={onBack} aria-label={backLabel ? `Back to ${backLabel.toLowerCase()}` : 'Back'}>
          <ChevronLeft size={18} aria-hidden="true" />{backLabel || 'Back'}
        </button>
      )}
      {name}
      <div className="fhc-recload__body" role="status" aria-live="polite" aria-busy="true">
        <span className="fhc-vh">Loading {ARTICLE[noun]}</span>
        {!heading && (
          <>
            <Skeleton width="62%" height={28} className="fhc-recload__ghost-name" />
            <Skeleton width="44%" height={14} />
          </>
        )}
        {shape === 'job' && (
          <>
            <div className="fhc-recload__tiles" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} shape="block" height={72} />)}
            </div>
            <div className="fhc-recload__tabs" aria-hidden="true">
              <Skeleton width={64} height={14} />
              <Skeleton width={48} height={14} />
              <Skeleton width={72} height={14} />
            </div>
          </>
        )}
        {shape === 'detail' && (
          <div className="fhc-recload__facts" aria-hidden="true">
            <Skeleton width="38%" height={24} />
            <Skeleton width="56%" height={14} />
          </div>
        )}
        <div className="fhc-recload__rows">
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </div>
    </div>
  )
}
