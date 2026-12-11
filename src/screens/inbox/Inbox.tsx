// The Inbox (spec 9.8, decision D9). On a phone it is a hairline list of
// conversations: name, a two line preview, the time, a dot for unread, a
// chip for the job's stage, a "Draft ready" chip when an agent wrote a
// reply for the person to approve and a "Held" chip when a reply is held
// back. A tap opens the thread full screen. At 900 px and wider the list
// sits on the left and the open thread on the right, from the same
// components.
//
// The Inbox only exists when the company's messaging engine is on
// (fh_org_settings.engine_enabled). While it is off the screen says
// "Inbox turns on with messaging" and who turns it on; while the
// setting is still loading it shows a skeleton, never the message; when
// the setting could not be read it says so with Try again, never that
// messaging is off (states-9).
//
// There is no gold action here. The one brushed gold button lives in the
// thread, on the agent's draft.

import { useEffect, useRef } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import CommunicationHistory from '../../components/CommunicationHistory.tsx'
import { Inbox as InboxIcon, MessageSquare, SquarePen } from 'lucide-react'
import { Button, Chip, EmptyState, Row, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { hapticTap } from '../../lib/haptics.ts'
import {
  listTimeLabel,
  recordChip,
  useEngineSetting,
  useInbox,
  type InboxRow
} from '../../lib/inbox.ts'
import Thread from './Thread.tsx'
import './inbox.css'

function nameOf(row: InboxRow): string {
  return row.client_name?.trim() || row.company_name?.trim() || 'Unknown sender'
}

type ListProps = {
  rows: InboxRow[]
  loading: boolean
  error: boolean
  onRetry: () => void
  /** The conversation open beside the list on a desktop. */
  selectedId?: string
}

function InboxList({ rows, loading, error, onRetry, selectedId }: ListProps) {
  const now = new Date()
  return (
    <div className="fhi-body">
      {loading ? (
        <SkeletonRows rows={6} label="Loading conversations" />
      ) : error && rows.length === 0 ? (
        <DataErrorState
          title="Couldn't load your messages"
          message="Check your connection and try again."
          onRetry={onRetry}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={InboxIcon}
          title="No conversations yet."
          action={
            <>
              <p className="fhi-off__note">Messages from your connected messaging channels appear here. Messages sent from your phone or email app stay in those apps.</p>
              <Button variant="secondary" size="md" to="/compose">Write a message</Button>
            </>
          }
        />
      ) : (
        <ul className="fhi-rows">
          {rows.map((row) => {
            const id = row.conversation_id ?? ''
            const unread = (row.unread_count ?? 0) > 0
            const drafts = (row.pending_drafts ?? 0) > 0
            const held = (row.held_messages ?? 0) > 0
            const stage = recordChip(row)
            const selected = id !== '' && id === selectedId
            return (
              <Row
                key={id || nameOf(row)}
                as="li"
                to={`/inbox/${id}`}
                onClick={() => hapticTap()}
                dot={unread ? 'info' : undefined}
                className={`fhi-row${unread ? ' is-unread' : ''}${selected ? ' is-selected' : ''}`}
                title={
                  <>
                    {unread && <span className="fhc-vh">Unread. </span>}
                    {nameOf(row)}
                    {selected && <span className="fhc-vh">. Open now</span>}
                  </>
                }
                subline={row.last_preview?.trim() || 'No messages yet'}
                next={
                  <span className="fhi-end">
                    <span className="fhi-time">{listTimeLabel(row.last_message_at, now)}</span>
                    {(stage || drafts || held) && (
                      <span className="fhi-chips">
                        {drafts && <Chip label="Draft ready" tone="info" />}
                        {held && <Chip label="Held" tone="neutral" />}
                        {stage && <Chip label={stage.label} tone={stage.tone} />}
                      </span>
                    )}
                  </span>
                }
              />
            )
          })}
        </ul>
      )}
    </div>
  )
}

// Settings has no switch for messaging and nothing in the app turns it on
// (dead-ends-5), so every role reads who does, with no button to a dead end.
// It points to the Support page, not an email address (states-9).
function EngineOff() {
  return (
    <div className="fhi-off">
      <EmptyState
        icon={MessageSquare}
        title="Inbox turns on with messaging"
        action={
          <p className="fhi-off__note">
            The Fieldhorse team turns messaging on for your company. Ask on the <Link to="/support">Support page</Link>. Recorded communications remain available under Communication history.
          </p>
        }
      />
    </div>
  )
}

export default function Inbox() {
  const { conversationId } = useParams()
  const [params] = useSearchParams()
  const historyView = params.get('view') === 'history' && !conversationId
  // From 744 px the list sits beside the open conversation (craft-wide-4).
  const isDesktop = useMediaQuery('(min-width: 744px)')
  const { setting, retry: retryEngine } = useEngineSetting()
  const engine = setting === 'on' ? true : setting === 'off' ? false : undefined
  const inbox = useInbox({ enabled: engine === true })

  // The heading takes focus when the list opens, so a screen reader
  // starts at the top of the page. A thread has its own heading.
  const titleRef = useRef<HTMLHeadingElement>(null)
  const listOnly = !conversationId
  useEffect(() => {
    if (listOnly) titleRef.current?.focus({ preventScroll: true })
  }, [listOnly])

  const rows = inbox.data ?? []
  const loading = setting === 'loading' || (engine === true && inbox.isLoading)

  // An agent alert sent before the worker named the conversation links to
  // /inbox?client=:id: open that client's conversation (dead-ends-7).
  const navigate = useNavigate()
  const clientParam = conversationId ? null : params.get('client')
  const clientConversation = clientParam ? rows.find((r) => r.client_id === clientParam)?.conversation_id : null
  useEffect(() => {
    if (clientConversation) navigate(`/inbox/${encodeURIComponent(clientConversation)}`, { replace: true })
  }, [clientConversation, navigate])

  const title = <h1 className="fhi-title" ref={titleRef} tabIndex={-1}>Inbox</h1>
  // New message on the conversations only while messaging is on: with it
  // off, or not known, it offered a thread the Inbox cannot hold
  // (states-9). Communication history records messages either way.
  const header = <header className="fhi-head">{title}{(engine === true || historyView) && <Link className="fhi-new" to="/compose" aria-label="New message" title="New message"><SquarePen size={20} aria-hidden="true" /></Link>}</header>
  const navigation = <nav className="fhi-history-nav" aria-label="Messaging views">
    <Link to="/inbox" aria-current={!historyView ? 'page' : undefined}>Conversations</Link>
    <Link to="/inbox?view=history" aria-label="Communication history" aria-current={historyView ? 'page' : undefined}>History</Link>
  </nav>

  if (historyView) return <div className="fhi">{header}{navigation}<div style={{ padding: '16px 24px 32px' }}><CommunicationHistory /></div></div>

  if (engine === false) {
    return (
      <div className="fhi">
        {header}{navigation}
        <EngineOff />
      </div>
    )
  }

  // The setting could not be read: say so, never that messaging is off.
  if (setting === 'unknown') {
    return (
      <div className="fhi">
        {header}{navigation}
        <div className="fhi-body">
          <DataErrorState
            title="Couldn't load the inbox"
            message="Check your connection and try again."
            actionLabel="Try again"
            onRetry={retryEngine}
          />
        </div>
      </div>
    )
  }

  const openRow = conversationId ? rows.find((r) => r.conversation_id === conversationId) : undefined
  const threadOpen = Boolean(conversationId) && engine === true

  const list = (
    <InboxList
      rows={rows}
      loading={loading}
      error={inbox.isError}
      onRetry={() => void inbox.refetch()}
      selectedId={isDesktop ? conversationId : undefined}
    />
  )

  // With a thread open, a phone and a desktop draw the same tree, and the
  // phone leaves the list out of it. Turning an iPad between 820 and 1180
  // px wide then keeps the one thread on the page, with the reply being
  // typed, its caret and the keyboard (craft-wide-13). The thread is keyed
  // by conversation, so typed words, a draft's edits and dictation never
  // carry over to another customer.
  if (isDesktop || threadOpen) {
    return (
      <div className={isDesktop ? 'fhi fhi--split' : undefined}>
        {isDesktop && (
          <aside className="fhi-split__list" aria-label="Conversations">
            {header}{navigation}
            {list}
          </aside>
        )}
        <section className="fhi-split__detail" aria-label="Conversation">
          {threadOpen && conversationId ? (
            <Thread key={conversationId} conversationId={conversationId} row={openRow} embedded={isDesktop} />
          ) : (
            <div className="fhi-split__empty">
              <EmptyState
                icon={MessageSquare}
                title={rows.length > 0 ? 'Choose a conversation to read it.' : 'Customer conversations will appear here.'}
              />
            </div>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="fhi">
      {header}{navigation}
      {list}
    </div>
  )
}
