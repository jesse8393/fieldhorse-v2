// The notifications screen (Phase 9, decisions D57, D63 and D64). The bell
// in the header brings the person here; there is no sheet. The header has
// Back, the title and a plain Mark all read. Each row is a notification:
// its kind as an icon, the title, the body on two lines at most, the age
// and a dot while it is unread. Tapping a row marks it read and opens its
// record. A reminder (follow_up_due or review_ask_due) also has Done and
// Dismiss, which close the follow up through fh_follow_up_set_status and
// take the row out of the list.
//
// Loading shows the list's skeleton, a failed read shows an error with Try
// again where the list goes, and an empty inbox says "All caught up."
// (decision D49). A failed refresh keeps what is on screen.
//
// Reminders (audit finding AUTO-09): when fh_my_open_reminders answers, the
// open reminders come first, one row per client (RemindersSection), and the
// other notifications follow without the reminder kinds, so nothing is
// listed twice. Until that migration is applied the function is missing and
// the screen keeps the flat list above, with no error shown.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  Bell, BellRing, Calendar, ChevronLeft, ClipboardCheck, DollarSign, Eye, FileEdit,
  Inbox, MessageSquare, PenLine, ShieldCheck, Users
} from 'lucide-react'
import { Button, EmptyState, Icon, IconButton, SkeletonRows } from '../components/fh'
import { plainError } from '../lib/serviceErrors.ts'
import DataErrorState from '../components/DataErrorState.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { supabase } from '../lib/supabase.ts'
import {
  completeFollowUp, dismissFollowUp, fetchInbox, fmtAge, markIdsRead, unreadCount
} from '../lib/notifications.ts'
import { countNoun } from '../lib/format.ts'
import { hapticTap } from '../lib/haptics.ts'
import { toastError } from '../lib/toast.ts'
import { useRefreshOnReturn } from '../lib/refreshOnReturn.ts'
import { fetchOpenReminders, groupRemindersByClient, type OpenReminder, type ReminderGroup } from '../lib/reminders.ts'
import RemindersSection from './notifications/RemindersSection.tsx'
import './notifications/notifications.css'

type Notification = {
  id: string
  kind: string | null
  title: string | null
  body: string | null
  link: string | null
  read_at: string | null
  created_at: string
}

// Each notification kind has an icon and a tone. Kinds the screen does not
// know fall back to the inbox tray in the neutral tone.
type Tone = 'neutral' | 'success' | 'danger'
const KIND_META: Record<string, { icon: LucideIcon; tone: Tone }> = {
  partner_accepted:        { icon: Users,          tone: 'neutral' },
  inspection_logged:       { icon: ClipboardCheck, tone: 'success' },
  payment_received:        { icon: DollarSign,     tone: 'success' },
  schedule_change:         { icon: Calendar,       tone: 'neutral' },
  sub_responded:           { icon: MessageSquare,  tone: 'neutral' },
  public_link_viewed:      { icon: Eye,            tone: 'neutral' },
  quote_approved:          { icon: ShieldCheck,    tone: 'success' },
  quote_changes_requested: { icon: PenLine,        tone: 'danger' },
  change_order_added:      { icon: FileEdit,       tone: 'neutral' },
  follow_up_due:           { icon: BellRing,       tone: 'neutral' },
  review_ask_due:          { icon: Calendar,       tone: 'neutral' }
}
function metaFor(kind: string | null | undefined) {
  return (kind && KIND_META[kind]) || { icon: Inbox, tone: 'neutral' as Tone }
}

const REMINDER_KINDS = new Set(['follow_up_due', 'review_ask_due'])
export function isReminder(kind: string | null | undefined) {
  return !!kind && REMINDER_KINDS.has(kind)
}

// The list reads a page at a time, so nothing past the newest 100 is out
// of reach (DATA-16).
const PAGE = 100

// The list this person last saw, kept while the app is open, so Back from
// a notification draws it at once with as many rows as were shown, and
// the shell can put the scroll back on the row that was tapped
// (states-m4). It is read again quietly the moment the screen opens.
type Kept = { userId: string; rows: Notification[]; reminders: OpenReminder[] | null; hasOlder: boolean; unreadBeyond: number }
let kept: Kept | null = null

export default function Notifications() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [seed] = useState(() => (user && kept?.userId === user.id ? kept : null))
  const [rows, setRows] = useState<Notification[]>(() => seed?.rows ?? [])
  // Open reminders, or null while the database has no fh_my_open_reminders.
  const [reminders, setReminders] = useState<OpenReminder[] | null>(() => seed?.reminders ?? null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(() => (seed ? 'ready' : 'loading'))
  // Rows whose Done or Dismiss is on its way to the server.
  const [busy, setBusy] = useState<Set<string>>(() => new Set())
  // Only the latest read decides what the screen says (D49).
  const readSeq = useRef(0)
  // How many rows are on screen, so a refresh reads them all again, and
  // whether an older page may exist.
  const shown = useRef(seed ? Math.max(PAGE, seed.rows.length) : PAGE)
  const [hasOlder, setHasOlder] = useState(() => seed?.hasOlder ?? false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  // Unread notifications older than the rows on screen, from the count the
  // bell reads, so the line under the title says the bell's number, not
  // only what the first page holds (states-m4).
  const [unreadBeyond, setUnreadBeyond] = useState(() => seed?.unreadBeyond ?? 0)

  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  const groups = useMemo(() => groupRemindersByClient(reminders ?? []), [reminders])
  // With the Reminders section, the list below leaves out the reminder kinds.
  const listed = useMemo(() => (reminders === null ? rows : rows.filter((r) => !isReminder(r.kind))), [rows, reminders])
  const unread = useMemo(() => listed.filter((r) => !r.read_at).length, [listed])
  // Every unread notification on screen: the list's rows and the reminders
  // behind the Reminders section. Mark all read marks these and no others.
  const unreadIds = useMemo(() => [...new Set([
    ...listed.filter((r) => !r.read_at).map((r) => r.id),
    ...(reminders ?? []).filter((r) => !r.read_at).map((r) => r.notification_id)
  ])], [listed, reminders])
  const anyUnread = unreadIds.length > 0

  const load = useCallback(async (first: boolean) => {
    if (!user) return
    const seq = ++readSeq.current
    if (first) setStatus('loading')
    try {
      const limit = Math.max(PAGE, shown.current)
      const [list, open, total] = await Promise.all([
        fetchInbox(limit, user.id) as Promise<Notification[]>,
        fetchOpenReminders(),
        unreadCount(user.id).catch(() => null)
      ])
      if (seq !== readSeq.current) return
      setRows(list)
      setReminders(open)
      setHasOlder(list.length === limit)
      setUnreadBeyond(total == null ? 0 : Math.max(0, total - list.filter((r) => !r.read_at).length))
      setStatus('ready')
    } catch {
      if (seq !== readSeq.current) return
      // A failed refresh keeps what is on screen; only the first read fails
      // the screen.
      setStatus((prev) => (prev === 'ready' ? 'ready' : 'failed'))
    }
  }, [user])

  // A kept list stays on screen while it is read again.
  useEffect(() => { void load(!seed) }, [load, seed])
  useEffect(() => {
    if (user && status === 'ready') kept = { userId: user.id, rows, reminders, hasOlder, unreadBeyond }
  }, [user, status, rows, reminders, hasOlder, unreadBeyond])

  // Back from the pocket: read the list again, as the bell does, so the two
  // agree (the realtime socket below has usually gone by then). Quietly:
  // what is on screen stays until the new rows land. A screen that failed
  // to load tries again in full.
  useRefreshOnReturn(() => { void load(status === 'failed') })

  // Real time: any change to this inbox refreshes the list, as the bell did.
  useEffect(() => {
    if (!user) return
    const channel = supabase
      .channel(`fh_notifications:screen:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'fh_notifications', filter: `user_id=eq.${user.id}` },
        () => void load(false)
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [user, load])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/')
  }

  useEffect(() => { shown.current = Math.max(PAGE, rows.length) }, [rows.length])

  async function loadOlder() {
    if (!user || loadingOlder || rows.length === 0) return
    setLoadingOlder(true)
    try {
      const older = (await fetchInbox(PAGE, user.id, rows[rows.length - 1].created_at)) as Notification[]
      const added = older.filter((o) => !rows.some((p) => p.id === o.id))
      setRows((prev) => [...prev, ...older.filter((o) => !prev.some((p) => p.id === o.id))])
      // Unread ones now on screen are counted there instead.
      setUnreadBeyond((n) => Math.max(0, n - added.filter((o) => !o.read_at).length))
      setHasOlder(older.length === PAGE)
    } catch (e) {
      // Names the real cause (no signal, our side, a sign in that ran out).
      toastError("Couldn't load older notifications", plainError(e, 'Try again in a moment.'))
    } finally {
      setLoadingOlder(false)
    }
  }

  // Mark notifications read on screen at once, in the list and in the
  // Reminders section, and put them back if the write fails, saying so
  // (AUTO-18, OPS-13), so the screen and the bell agree.
  async function markOnScreen(ids: string[], failTitle: string) {
    if (!user || ids.length === 0) return
    const at = new Date().toISOString()
    const marked = new Set(ids)
    setRows((prev) => prev.map((r) => (marked.has(r.id) && !r.read_at ? { ...r, read_at: at } : r)))
    setReminders((prev) => prev && prev.map((r) => (marked.has(r.notification_id) && !r.read_at ? { ...r, read_at: at } : r)))
    try {
      await markIdsRead(ids, user.id)
    } catch {
      setRows((prev) => prev.map((r) => (marked.has(r.id) && r.read_at === at ? { ...r, read_at: null } : r)))
      setReminders((prev) => prev && prev.map((r) => (marked.has(r.notification_id) && r.read_at === at ? { ...r, read_at: null } : r)))
      toastError(failTitle, 'Check your connection and try again.')
    }
  }

  async function handleOpen(row: Notification) {
    hapticTap()
    if (!row.read_at) void markOnScreen([row.id], "Couldn't mark the notification read")
    if (row.link) navigate(row.link)
  }

  async function handleMarkAll() {
    hapticTap()
    if (!user || unreadIds.length === 0) return
    // Only what is on screen: never ones the person has not seen (DATA-16).
    await markOnScreen(unreadIds, "Couldn't mark the notifications read")
  }

  // Tapping a client's reminder row opens the newest reminder's record and
  // marks that client's reminders read; a failed write puts them back.
  function handleOpenGroup(group: ReminderGroup) {
    hapticTap()
    void markOnScreen(group.reminders.filter((r) => !r.read_at).map((r) => r.notification_id), "Couldn't mark the reminders read")
    if (group.newest.link) navigate(group.newest.link)
  }

  // Done or Dismiss on a client's row closes each of its open reminders.
  async function handleCloseGroup(group: ReminderGroup, action: 'done' | 'dismissed') {
    hapticTap()
    if (busy.has(group.key)) return
    setBusy((prev) => new Set(prev).add(group.key))
    const results = await Promise.allSettled(group.reminders.map((r) =>
      action === 'done' ? completeFollowUp(r.notification_id) : dismissFollowUp(r.notification_id)))
    const closed = new Set(group.reminders.filter((_, i) => results[i].status === 'fulfilled').map((r) => r.notification_id))
    const now = new Date().toISOString()
    setReminders((prev) => prev && prev.filter((r) => !closed.has(r.notification_id)))
    setRows((prev) => prev.map((r) => (closed.has(r.id) && !r.read_at ? { ...r, read_at: now } : r)))
    if (closed.size < group.reminders.length) {
      toastError(action === 'done' ? 'Could not mark the reminder done.' : 'Could not dismiss the reminder.')
    }
    setBusy((prev) => { const next = new Set(prev); next.delete(group.key); return next })
  }

  // The line under the title counts what the bell counts: the unread rows
  // on screen and the unread ones on pages not read yet.
  const unreadAll = unread + unreadBeyond
  const countLine = reminders === null || groups.length === 0
    ? (unreadAll > 0 ? `${unreadAll} new ${countNoun(unreadAll, 'notification')}.` : 'All caught up.')
    : [
        `${groups.length} ${countNoun(groups.length, 'customer')} to follow up`,
        unreadAll > 0 ? `${unreadAll} new ${countNoun(unreadAll, 'notification')}` : null
      ].filter(Boolean).join(' and ') + '.'

  async function handleFollowUp(row: Notification, action: 'done' | 'dismissed') {
    hapticTap()
    if (busy.has(row.id)) return
    setBusy((prev) => new Set(prev).add(row.id))
    try {
      if (action === 'done') await completeFollowUp(row.id)
      else await dismissFollowUp(row.id)
      // The follow up is closed and the notification read: the row leaves.
      setRows((prev) => prev.filter((r) => r.id !== row.id))
    } catch {
      toastError(action === 'done' ? 'Could not mark the reminder done.' : 'Could not dismiss the reminder.')
    } finally {
      setBusy((prev) => { const next = new Set(prev); next.delete(row.id); return next })
    }
  }

  return (
    <div className="fhn">
      <header className="fhn-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <h1 className="fhn-title" ref={titleRef} tabIndex={-1}>Notifications</h1>
        <Button variant="quiet" size="mini" onClick={handleMarkAll} disabled={status !== 'ready' || !anyUnread}>
          Mark all read
        </Button>
      </header>

      {status === 'ready' && (listed.length > 0 || groups.length > 0) && (
        <p className="fhn-count">{countLine}</p>
      )}

      <div className="fhn-body">
        {status === 'loading' ? (
          <SkeletonRows rows={6} label="Loading notifications" away />
        ) : status === 'failed' ? (
          <DataErrorState
            title="Couldn't load your notifications"
            message="Check your connection and try again."
            actionLabel="Try again"
            onRetry={() => void load(true)}
          />
        ) : listed.length === 0 && groups.length === 0 ? (
          <EmptyState icon={Bell} title="All caught up." />
        ) : (
          <>
          {groups.length > 0 && (
            <RemindersSection groups={groups} busy={busy} onOpen={handleOpenGroup} onClose={(g, a) => void handleCloseGroup(g, a)} />
          )}
          {listed.length > 0 && (
          <section className="fhn-section" aria-labelledby={groups.length > 0 ? 'fhn-others-title' : undefined}>
          {groups.length > 0 && <h2 className="fhn-section__title" id="fhn-others-title">Other notifications</h2>}
          <ul className="fhn-rows">
            {listed.map((row) => {
              const meta = metaFor(row.kind)
              const isUnread = !row.read_at
              const reminder = isReminder(row.kind)
              const isBusy = busy.has(row.id)
              return (
                <li key={row.id} className={`fhn-row${isUnread ? ' is-unread' : ''}${reminder ? ' has-actions' : ''}`}>
                  <button type="button" className="fhn-row__main" onClick={() => handleOpen(row)}>
                    {isUnread && <span className="fhn-row__dot" aria-hidden="true" />}
                    <span className={`fhn-row__kind fhn-row__kind--${meta.tone}`} aria-hidden="true">
                      <Icon icon={meta.icon} size={18} />
                    </span>
                    <span className="fhn-row__text">
                      <span className="fhn-row__top">
                        <span className="fhn-row__title">
                          {isUnread && <span className="fhc-vh">Unread. </span>}
                          {row.title}
                        </span>
                        <span className="fhn-row__age">{fmtAge(row.created_at)}</span>
                      </span>
                      {row.body && <span className="fhn-row__body">{row.body}</span>}
                    </span>
                  </button>
                  {reminder && (
                    <div className="fhn-row__actions">
                      <Button variant="secondary" size="mini" loading={isBusy} onClick={() => void handleFollowUp(row, 'done')}>
                        Done
                      </Button>
                      <Button variant="quiet" size="mini" disabled={isBusy} onClick={() => void handleFollowUp(row, 'dismissed')}>
                        Dismiss
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          </section>
          )}
          </>
        )}
        {status === 'ready' && hasOlder && (
          <Button variant="secondary" block loading={loadingOlder} onClick={() => void loadOlder()}>
            Show older notifications
          </Button>
        )}
      </div>
    </div>
  )
}
