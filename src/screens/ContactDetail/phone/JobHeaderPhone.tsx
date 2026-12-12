import { forwardRef, useRef } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronLeft, MoreHorizontal, Image as ImageIcon, Phone, MessageSquare, Navigation, Camera } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Chip, Icon, IconButton, StageRail } from '../../../components/fh'
import { cx } from '../../../components/fh/cx.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import { navigateHrefHere } from '../../../lib/todayView.ts'
import type { JobMoney } from '../lib/spine.ts'
import type { JobPhotos } from './SpineList.tsx'
import JobMoneyLine, { type MoneyLineItem } from './JobMoneyLine.tsx'
import JobStatus from '../../../components/fh/JobStatus.tsx'
import { useQuickColumns } from './quickColumns.ts'
import './job-phone.css'

// Compact mobile identity with customer actions and role-filtered job details.
// On taller phones the overview can place its visit beside the job identity.

function photoLabel(count: number) {
  return count === 1 ? '1 photo' : `${count} photos`
}

export type JobHeaderPhoneProps = {
  contact: any
  photos: JobPhotos
  /** Contract, paid, balance and margin; null hides the strip (field roles). */
  money: JobMoney | null
  /** Contract, invoiced, paid and balance on one line under the title; null for field roles. */
  moneyLine?: MoneyLineItem[] | null
  /** The list Back goes to when the job was opened first; null when Back returns through history. */
  backLabel: string | null
  onBack: () => void
  /** Opens the job's More screen; omit to hide the more button. */
  onMore?: () => void
  onOpenPhotos: () => void
  /** Where the job's phone and address are edited; omit when this person cannot edit the job. */
  editHref?: string
  /** The time clock, under the contact actions so it is on the first screen. */
  clock?: ReactNode
  visitCard?: ReactNode
  /** False for a role that may not message the customer: Message is left out. */
  canMessage?: boolean
}

export default function JobHeaderPhone({ contact, photos, money, moneyLine, backLabel, onBack, onMore, onOpenPhotos, editHref, clock, visitCard, canMessage = true }: JobHeaderPhoneProps) {

  const name = String(contact?.name || '').trim()
  const title = String(contact?.job_title || '').trim() || name || 'Untitled job'
  const address = String(contact?.address || '').trim()
  const sub = [contact?.job_title ? name : '', address].filter(Boolean).join(', ')
  const phone = String(contact?.phone || '').trim()
  const who = name || 'this customer'

  // Four to a row, or two when a label's word would not fit its tile (the
  // largest text on a narrow phone).
  const quickRef = useRef<HTMLUListElement>(null)
  const callLabel = phone ? 'Call' : editHref ? 'Add phone' : 'No phone'
  const navigateLabel = address ? 'Navigate' : editHref ? 'Add address' : 'No address'
  const photosLabel = photos.count > 0 ? `Photos ${photos.count}` : 'Photos'
  const quickCount = canMessage ? 4 : 3
  const quickColumns = useQuickColumns(quickRef, quickCount, [callLabel, canMessage ? 'Message' : '', navigateLabel, photosLabel].join('|'))

  const countButton = photos.count > 0 && (
    <button
      type="button"
      className="fhj-hero__count"
      onClick={() => { hapticTap(); onOpenPhotos() }}
    >
      <Icon icon={ImageIcon} size={18} />
      {photoLabel(photos.count)}
    </button>
  )

  return (
    <div className="fhj-head">
      <header className="fh-job-phone-heading">
        <div className="fh-job-phone-heading__bar">
          <button type="button" className="fh-job-back" onClick={onBack} aria-label={backLabel ? `Back to ${backLabel.toLowerCase()}` : 'Back'}><ChevronLeft size={17} aria-hidden="true" />{backLabel ?? 'Back'}</button>
          <JobStatus record={contact} />
          {onMore && <IconButton variant="paper" icon={MoreHorizontal} aria-label="More actions for this job" onClick={onMore} />}
        </div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
        {visitCard && <div className="fh-work-execution">{visitCard}</div>}
        {moneyLine && <JobMoneyLine items={moneyLine} />}
      </header>

      <div className="fh-job-contact-actions">
        <ul ref={quickRef} className={cx('fhj-quick', !canMessage && 'fhj-quick--three', quickColumns < quickCount && 'fhj-quick--two')} aria-label="Quick actions">
          {/* With nothing on file the tile says so in words, and opens the
              job's details to add it for someone who may edit the job. */}
          <li>
            {phone ? (
              <QuickAction icon={Phone} label="Call" href={`tel:${phone}`} aria-label={`Call ${who}`} />
            ) : (
              <QuickAction icon={Phone} label={callLabel} href={editHref} replace aria-label={editHref ? `Add a phone number for ${who}` : 'Call, no phone on file'} />
            )}
          </li>
          {canMessage && (
            <li>
              <QuickAction icon={MessageSquare} label="Message" href={`/compose?contact=${encodeURIComponent(contact.id)}&channel=${contact?.email || !phone ? 'email' : 'sms'}`} aria-label={`Message ${who}`} />
            </li>
          )}
          <li>
            {address ? (
              <QuickAction icon={Navigation} label="Navigate" href={navigateHrefHere(address)} external aria-label={`Navigate to ${address}`} />
            ) : (
              <QuickAction icon={Navigation} label={navigateLabel} href={editHref} replace aria-label={editHref ? 'Add the job site address' : 'Navigate, no address on file'} />
            )}
          </li>
          <li>
            <QuickAction
              icon={Camera}
              label={photosLabel}
              onClick={onOpenPhotos}
              aria-label={photos.count > 0 ? `Open ${photoLabel(photos.count)}` : 'Open photos'}
            />
          </li>
        </ul>
      </div>

      {clock && <div className="fhj-clock">{clock}</div>}

      <details className="fhj-facts fh-job-contact-disclosure">
        <summary>Contact and job details<ChevronDown size={16} aria-hidden="true" /></summary>
        {contact.scope_text?.trim() && <section className="fh-job-scope" aria-label="Project scope"><h2>Scope</h2><p>{contact.scope_text}</p></section>}
        {countButton}
        <div className="fh-job-finance-disclosure">
          <StageRail record={contact} aria-label="Stage" className="fhj-rail" />

        {/* Contract, paid and balance are on the money line under the
            title; the margin stays here with the job's details. */}
        {money?.marginChip && (
          <div className="fhj-money">
            <Chip className="fhj-money__chip" tone={money.marginChip.tone} label={money.marginChip.label} />
          </div>
        )}

        </div>
      </details>
    </div>
  )
}

/* A 48 px round paper disc with its label under it; the whole column is
   the control. A link for tel, sms and maps, a button otherwise, and a
   disabled button when there is nothing to call or find. `replace` is for
   a link that opens the edit on this same job, so Back still leaves it. */
function QuickAction({ icon, label, href, external, replace, onClick, 'aria-label': ariaLabel }: {
  icon: LucideIcon
  label: string
  href?: string
  external?: boolean
  replace?: boolean
  onClick?: () => void
  'aria-label': string
}) {
  const body = (
    <>
      <span className="fhj-quick__disc" aria-hidden="true"><Icon icon={icon} size={22} /></span>
      <span className="fhj-quick__label" aria-hidden="true">{label}</span>
    </>
  )
  if (href?.startsWith('/')) {
    return <Link className="fhj-quick__action" to={href} replace={replace} aria-label={ariaLabel} onClick={() => hapticTap()}>{body}</Link>
  }
  if (href) {
    return (
      <a
        className="fhj-quick__action"
        href={href}
        aria-label={ariaLabel}
        onClick={() => hapticTap()}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {body}
      </a>
    )
  }
  return (
    <button
      type="button"
      className="fhj-quick__action"
      aria-label={ariaLabel}
      disabled={!onClick}
      onClick={() => { hapticTap(); onClick?.() }}
    >
      {body}
    </button>
  )
}

export type JobSectionTab = { id: string; label: string }

const SECTION_GROUPS = [
  { label: 'Progress', ids: ['overview', 'logs'] },
  { label: 'Work plan', ids: ['details', 'tasks', 'schedule', 'inspections', 'selections', 'materials'] },
  { label: 'Money', ids: ['financials', 'draws', 'expenses', 'subs', 'change_orders', 'insurance'] },
  { label: 'Documents and people', ids: ['files', 'documents', 'messages', 'partner'] }
]

/** Every destination is one choice away. No nested tab state to reset. */
export const JobSectionTabs = forwardRef<HTMLDivElement, {
  tabs: JobSectionTab[]
  value: string
  onChange: (id: string) => void
  idBase: string
}>(function JobSectionTabs({ tabs, value, onChange, idBase }, ref) {
  const groups = SECTION_GROUPS.map(group => ({ ...group, tabs: tabs.filter(tab => group.ids.includes(tab.id)) })).filter(group => group.tabs.length)
  const shortcuts = tabs.filter(tab => ['overview', 'tasks', 'schedule'].includes(tab.id))
  const inShortcuts = shortcuts.some(tab => tab.id === value)
  return (
    <div className="fh-job-sections" ref={ref}>
      <label className={cx('fh-job-sections__picker', !inShortcuts && 'is-active')} htmlFor={`${idBase}-select`}>
        <span className="fhc-vh">Job section</span>
        <span className="fh-job-sections__current" aria-hidden="true">{inShortcuts ? 'All tools' : tabs.find(tab => tab.id === value)?.label || 'All tools'}</span>
        <ChevronDown size={15} aria-hidden="true" />
        <select id={`${idBase}-select`} aria-label="Job section" value={value} title="All job sections" onChange={event => { hapticTap(); onChange(event.target.value) }}>
          {groups.map(group => <optgroup key={group.label} label={group.label}>
            {group.tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
          </optgroup>)}
        </select>
      </label>
      <nav className="fh-job-sections__shortcuts" aria-label="Job shortcuts">
        {shortcuts.map(tab => <button key={tab.id} type="button" aria-current={value === tab.id ? 'page' : undefined}
          className={cx('fh-job-sections__link', value === tab.id && 'is-active')}
          onClick={() => { hapticTap(); onChange(tab.id) }}>{tab.label}</button>)}
      </nav>
    </div>
  )
})
