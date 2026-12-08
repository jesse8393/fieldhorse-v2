// Tasks, /tasks. Cross-job task dashboard for owners / admins /
// managers. Lists every open fh_job_todos row in the caller's org,
// grouped by urgency:
//
//   Overdue       due_at < today
//   Due today     due_at = today
//   Upcoming      due_at > today
//   No due date
//
// Within each bucket, rows are ordered by assignee then created_at.
//
// RLS on fh_job_todos is already org-scoped (auth_user_org_ids() per
// migration 034) so this screen reads directly without an edge
// function. Members write/update through the same policy. Hiding the
// route from foreman/crew is the only role gate, they see their own
// open tasks on /crew, which is the right surface for those roles.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, ClipboardCheck, Trash2, Plus } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { supabase } from '../lib/supabase.ts'
import { fetchAllRows, chunkIds, scoped } from '../lib/queries.ts'
import { orgMembersList, type OrgMember } from '../lib/orgApi.ts'
import { resilientUpdate } from '../lib/outbox.ts'
import { keptRead, updateKept } from '../lib/queryClient.ts'
import { toastError, toastSuccess, toastUndo } from '../lib/toast.ts'
import { Button } from '../ui/index.ts'
import { Button as FhButton, EmptyState, Skeleton, SkeletonRows } from '../components/fh'
import DataErrorState from '../components/DataErrorState.tsx'
import DateChips from './new/DateChips.tsx'
import './tasks.css'
import { plainError } from '../lib/serviceErrors.ts'
import { useRefreshOnReturn } from '../lib/refreshOnReturn.ts'
import { useListWindow } from '../lib/useListWindow.ts'
import ListMore from '../components/ListMore.tsx'
import { useArmedId } from '../lib/secondTap.ts'
import { dateInputToTimestamp, timestampToDateInput } from '../lib/dueDate.ts'

type TaskRow = {
  id: string
  text: string
  job_id: string
  assigned_to: string | null
  user_id: string
  due_at: string | null
  done: boolean
  completed_at: string | null
  created_at: string
}

type Bucket = 'overdue' | 'today' | 'upcoming' | 'none'

function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

function endOfToday(): Date {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d
}

function bucketFor(dueAt: string | null): Bucket {
  if (!dueAt) return 'none'
  const t = new Date(dueAt).getTime()
  if (!Number.isFinite(t)) return 'none'
  if (t < startOfToday().getTime()) return 'overdue'
  if (t <= endOfToday().getTime()) return 'today'
  return 'upcoming'
}

/** When a task is due, in the words of its row: "2 days overdue", "Due today". */
function dueWords(iso: string | null, now = new Date()): string {
  if (!iso) return 'No due date'
  const due = new Date(iso)
  if (!Number.isFinite(due.getTime())) return 'No due date'
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(due) - day(now)) / 86_400_000)
  if (days < 0) return `${-days} ${days === -1 ? 'day' : 'days'} overdue`
  if (days === 0) return 'Due today'
  if (days === 1) return 'Due tomorrow'
  if (days < 7) return `Due ${due.toLocaleDateString(undefined, { weekday: 'long' })}`
  return `Due ${due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

function memberName(member: OrgMember): string {
  return member.is_self ? 'You' : (member.name || member.email || 'Teammate')
}

// noun names the group's rows at its foot: "Showing 40 of 50 overdue tasks."
const BUCKETS: { key: Bucket; label: string; noun: string; tone: 'bad' | 'warn' | 'good' | 'neutral' }[] = [
  { key: 'overdue',  label: 'Overdue',     noun: 'overdue tasks',          tone: 'bad' },
  { key: 'today',    label: 'Due today',   noun: 'tasks due today',        tone: 'warn' },
  { key: 'upcoming', label: 'Upcoming',    noun: 'upcoming tasks',         tone: 'good' },
  { key: 'none',     label: 'No due date', noun: 'tasks with no due date', tone: 'neutral' },
]

export default function Tasks() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { loading: memLoading, canSeeAllJobs, role, orgId } = useMembership()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [members, setMembers] = useState<OrgMember[]>([])
  const [jobNames, setJobNames] = useState<Record<string, string>>({})
  const [filterAssignee, setFilterAssignee] = useState<string>('') // '' = all
  const [allJobs, setAllJobs] = useState<{ id: string; name: string }[]>([])
  const [composerOpen, setComposerOpen] = useState(false)
  // The one task open in the page, and its Delete waiting for a second tap.
  const [openId, setOpenId] = useState<string | null>(null)
  // The group the open task was in when it opened. It stays there while it
  // is open, so a new due date never moves the row out from under the
  // person; it moves when the task closes.
  const [openBucket, setOpenBucket] = useState<Bucket | null>(null)
  const deleteTap = useArmedId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const newTaskRef = useRef<HTMLButtonElement>(null)
  const restoreComposerFocus = useRef(false)
  const loadRevision = useRef(0)

  function closeComposer() {
    restoreComposerFocus.current = true
    headingRef.current?.focus({ preventScroll: true })
    setComposerOpen(false)
  }

  useEffect(() => {
    if (composerOpen || loading || !restoreComposerFocus.current) return
    restoreComposerFocus.current = false
    if (error) headingRef.current?.focus()
    else newTaskRef.current?.focus()
  }, [composerOpen, loading, error])

  // `quiet` reads again without the loading line: what is on screen stays
  // until the new rows land, and a failed quiet read changes nothing.
  const load = useCallback(async (quiet?: unknown) => {
    if (!user?.id || memLoading || !canSeeAllJobs) return
    const silent = quiet === true
    const revision = ++loadRevision.current
    if (!silent) {
      setLoading(true)
      setError(null)
    }
    try {
      // The last answer is kept for no signal (states-3).
      const { list, membersRes, activeJobs, jobNames } = await keptRead(['tasks', user.id, orgId ?? null], async () => {
        const [list, membersRes, activeJobs] = await Promise.all([
          fetchAllRows<TaskRow>((from, to) => scoped(supabase.from('fh_job_todos')
            .select('id, text, job_id, assigned_to, user_id, due_at, done, completed_at, created_at'), user.id, orgId)
            .eq('done', false).order('due_at', { ascending: true, nullsFirst: false }).order('id').range(from, to)),
          orgMembersList(),
          fetchAllRows<{ id: string; name: string; job_title: string | null }>((from, to) => scoped(supabase.from('fh_contacts')
            .select('id, name, job_title'), user.id, orgId).in('stage', ['quote', 'job', 'invoice'])
            .order('updated_at', { ascending: false }).order('id').range(from, to)),
        ])
        const jobNames: Record<string, string> = {}
        const jobIds = Array.from(new Set(list.map(t => t.job_id).filter(Boolean)))
        for (const ids of chunkIds(jobIds)) {
          const { data, error } = await scoped(supabase.from('fh_contacts').select('id, name'), user.id, orgId).in('id', ids)
          if (error) throw error
          for (const job of data || []) jobNames[job.id] = job.name || 'Untitled job'
        }
        return { list, membersRes, activeJobs, jobNames }
      })
      if (revision !== loadRevision.current) return
      setTasks(list)
      setMembers(membersRes.members || [])
      setJobNames(jobNames)
      setAllJobs(activeJobs.map(job => ({ id: job.id, name: job.job_title || job.name || 'Untitled job' })))
    } catch (error: any) {
      if (revision === loadRevision.current && !silent) setError(plainError(error, 'Could not load tasks.'))
    } finally {
      if (revision === loadRevision.current && !silent) setLoading(false)
    }
  }, [user?.id, orgId, memLoading, canSeeAllJobs])

  // Back from the pocket: a task added from the office shows up (states-11).
  // Not over a first load in progress, and not under a half written task.
  useRefreshOnReturn(() => { if (!loading && !composerOpen) void load(!error) })

  useEffect(() => {
    const revision = loadRevision
    if (!memLoading) void load()
    // Invalidate every outstanding load when the company or route changes.
    return () => { revision.current++ }
  }, [memLoading, load])

  const memberById = useMemo(() => {
    const m: Record<string, OrgMember> = {}
    for (const x of members) m[x.user_id] = x
    return m
  }, [members])

  const filteredTasks = useMemo(() => {
    if (!filterAssignee) return tasks
    if (filterAssignee === '__unassigned__') return tasks.filter((t) => !t.assigned_to)
    if (filterAssignee === '__mine__') return tasks.filter((t) => t.assigned_to === user?.id)
    return tasks.filter((t) => t.assigned_to === filterAssignee)
  }, [tasks, filterAssignee, user?.id])

  // Bucket the filtered list.
  const grouped = useMemo(() => {
    const buckets: Record<Bucket, TaskRow[]> = { overdue: [], today: [], upcoming: [], none: [] }
    for (const t of filteredTasks) buckets[t.id === openId && openBucket ? openBucket : bucketFor(t.due_at)].push(t)
    return buckets
  }, [filteredTasks, openId, openBucket])

  // The copy kept for no signal follows each change the server took, so a
  // task done here never shows as open again offline (states-3).
  const keepTasks = (change: (list: TaskRow[]) => TaskRow[]) =>
    updateKept<{ list: TaskRow[] }>(['tasks', user?.id, orgId ?? null], (copy) => ({ ...copy, list: change(copy.list) }))

  // The tick goes through the same offline queue as a job's own task list
  // (states-4): with no signal it is kept on the phone and sent when the
  // signal is back, and the Undo after it is queued behind it.
  async function completeTask(rowId: string) {
    const snapshot = tasks.find(task => task.id === rowId)
    if (!snapshot) return
    setTasks((cur) => cur.filter((t) => t.id !== rowId))
    headingRef.current?.focus({ preventScroll: true })
    const { error, queued } = await resilientUpdate(
      'fh_job_todos',
      { id: rowId },
      { done: true, completed_at: new Date().toISOString() },
      { userId: user?.id }
    )
    if (error) {
      toastError("Couldn't complete", plainError(error, 'This task could not be updated. Refresh and try again.'))
      void load()
      return
    }
    keepTasks((list) => list.filter((t) => t.id !== rowId))
    toastUndo(queued ? 'Task saved offline' : 'Task completed', {
      description: queued ? `${snapshot.text}. Waiting to sync.` : snapshot.text,
      onUndo: async () => {
        const { error: restoreError, queued: restoreQueued } = await resilientUpdate(
          'fh_job_todos',
          { id: rowId },
          { done: snapshot.done, completed_at: snapshot.completed_at },
          { userId: user?.id }
        )
        if (restoreError) {
          toastError("Couldn't undo", plainError(restoreError, 'This task could not be restored. Refresh and try again.'))
          return
        }
        if (restoreQueued) {
          setTasks((cur) => cur.some((t) => t.id === rowId) ? cur : [...cur, snapshot])
          keepTasks((list) => list.some((t) => t.id === rowId) ? list : [...list, snapshot])
          return
        }
        await load()
      }
    })
  }

  // Reassign a task to another member (or unassign). Optimistic.
  async function reassignTask(rowId: string, assignee: string | null) {
    setTasks((cur) => cur.map((t) => t.id === rowId ? { ...t, assigned_to: assignee } : t))
    const { data, error } = await supabase.from('fh_job_todos').update({ assigned_to: assignee }).eq('id', rowId).select('id')
    if (error || !data?.length) { toastError("Couldn't reassign", plainError(error, 'This task could not be updated. Refresh and try again.')); void load() }
    else keepTasks((list) => list.map((t) => t.id === rowId ? { ...t, assigned_to: assignee } : t))
  }

  // A new due date from the open task. Optimistic, as the assignee is.
  async function changeDue(rowId: string, dueAt: string | null) {
    setTasks((cur) => cur.map((t) => t.id === rowId ? { ...t, due_at: dueAt } : t))
    const { data, error } = await supabase.from('fh_job_todos').update({ due_at: dueAt }).eq('id', rowId).select('id')
    if (error || !data?.length) { toastError("Couldn't change the due date", plainError(error, 'This task could not be updated. Refresh and try again.')); void load() }
    else keepTasks((list) => list.map((t) => t.id === rowId ? { ...t, due_at: dueAt } : t))
  }

  /** Back to a task's row, when its editor closes with Escape. */
  function focusRow(rowId: string) {
    document.querySelector<HTMLElement>(`[aria-controls="task-edit-${rowId}"]`)?.focus()
  }

  // Delete a task with Undo.
  async function deleteTask(rowId: string) {
    if (!tasks.some((t) => t.id === rowId)) return
    setTasks((cur) => cur.filter((t) => t.id !== rowId))
    headingRef.current?.focus({ preventScroll: true })
    const { data, error } = await supabase.from('fh_job_todos').delete().eq('id', rowId).select('*')
    if (error || !data?.length) { toastError("Couldn't delete", plainError(error, 'This task could not be deleted. Refresh and try again.')); void load(); return }
    keepTasks((list) => list.filter((t) => t.id !== rowId))
    const snapshot = data[0]
    toastUndo('Task deleted', {
      description: snapshot?.text || 'Tap Undo to restore',
      onUndo: async () => {
        if (!snapshot) return
        const { error: insErr } = await supabase.from('fh_job_todos').insert(snapshot)
        if (insErr) { toastError("Couldn't undo", plainError(insErr, 'Try again.')); return }
        load()
      }
    })
  }

  // Create a task. Needs a job (fh_job_todos.job_id is required).
  async function createTask(input: { text: string; jobId: string; assignedTo: string | null; dueAt: string | null }) {
    if (!input.text.trim() || !input.jobId || !user) return false
    const { error } = await supabase.from('fh_job_todos').insert({
      user_id: user.id,
      job_id: input.jobId,
      text: input.text.trim(),
      assigned_to: input.assignedTo,
      due_at: input.dueAt
    })
    if (error) { toastError("Couldn't add task", plainError(error, 'Try again.')); return false }
    toastSuccess('Task added', input.text.trim())
    load()
    return true
  }

  // KPIs use the unfiltered list so the headline numbers stay
  // meaningful regardless of the assignee filter.
  const kpi = useMemo(() => ({
    overdue: tasks.filter((t) => bucketFor(t.due_at) === 'overdue').length,
    today: tasks.filter((t) => bucketFor(t.due_at) === 'today').length,
    unassigned: tasks.filter((t) => !t.assigned_to).length,
    total: tasks.length,
    mine: tasks.filter((t) => t.assigned_to === user?.id).length,
    byPerson: tasks.reduce<Record<string, number>>((n, t) => { if (t.assigned_to) n[t.assigned_to] = (n[t.assigned_to] || 0) + 1; return n }, {}),
  }), [tasks, user?.id])
  // The filter carries its counts, so a phone needs no counter block above
  // the list (craft-phone-3).
  const counted = (label: string, n: number) => loading || error ? label : `${label} (${n})`

  // Role gate. Backend RLS already enforces; this is a UX rail.
  if (!memLoading && !canSeeAllJobs) {
    return (
      <div className="fh-build-page" data-build-screen="Tasks">
        <div className="fh-build-main">
          <section className="fh-build-hero-row fh-build-hero-row--page">
            <div>
              <div className="fh-build-good">Tasks</div>
              <h1 className="fh-build-title">Restricted access</h1>
            </div>
          </section>
          <div className="fh-build-table__empty">
            Your role ({role || 'unknown'}) can't see every task. Open <button type="button" className="fh-build-inline-link" onClick={() => navigate('/crew')}>your crew home</button> instead. That's your own task list.
          </div>
        </div>
      </div>
    )
  }

  // No open task at all: the counters and the person picker have nothing
  // to count or pick, so the shared empty state alone shows, with New task
  // once (craft-phone-m3, states-17).
  const noTasks = !loading && !error && tasks.length === 0

  return (
    <div className="fh-tasks" data-build-screen="Tasks" data-build-route="/tasks">
      <header className="fh-tasks-heading">
        <div><h1 ref={headingRef} tabIndex={-1}>Tasks</h1><p>Open work across your jobs.</p></div>
        {!composerOpen && !noTasks && <Button ref={newTaskRef} type="button" leftIcon={Plus} disabled={loading || Boolean(error)} onClick={() => setComposerOpen(true)}>New task</Button>}
      </header>

      {!noTasks && !error && <dl className="fh-tasks-summary" aria-label="Task summary">
        {[
          ['Total open', kpi.total], ['Overdue', kpi.overdue],
          ['Due today', kpi.today], ['Unassigned', kpi.unassigned]
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{loading ? <Skeleton width={28} height={24} /> : error ? 'Not available' : value}</dd></div>)}
      </dl>}

      {!noTasks && !error && <div className="fh-tasks-filter">
        <label htmlFor="task-assignee-filter">Show tasks for</label>
        <select id="task-assignee-filter" value={filterAssignee} onChange={e => setFilterAssignee(e.target.value)}>
          <option value="">{counted('Everyone', kpi.total)}</option><option value="__mine__">{counted('Just mine', kpi.mine)}</option><option value="__unassigned__">{counted('Unassigned', kpi.unassigned)}</option>
          {members.map(m => <option key={m.user_id} value={m.user_id}>{counted(memberName(m), kpi.byPerson[m.user_id] || 0)}</option>)}
        </select>
        {!loading && !error && <span role="status">{filteredTasks.length} {filteredTasks.length === 1 ? 'task' : 'tasks'}</span>}
      </div>}

      {error && <DataErrorState title="Couldn't load tasks" message={error} onRetry={load} />}
      {composerOpen && <TaskComposer jobs={allJobs} members={members} onCancel={closeComposer}
        onCreate={async input => { const ok = await createTask(input); if (ok) closeComposer() }} />}
      {loading && <SkeletonRows rows={4} label="Loading tasks" />}
      {noTasks && !composerOpen && <EmptyState icon={ClipboardCheck} title="No open tasks." action={<FhButton variant="primary" icon={Plus} onClick={() => setComposerOpen(true)}>New task</FhButton>} />}
      {!loading && !error && tasks.length > 0 && filteredTasks.length === 0 && <div className="fh-tasks-empty">
        <ClipboardCheck size={24} aria-hidden="true" />
        <p>No tasks match this assignee.</p>
        <Button type="button" variant="outline" onClick={() => setFilterAssignee('')}>Clear filter</Button>
      </div>}

      {!loading && !error && BUCKETS.map(bucket => grouped[bucket.key].length > 0 &&
        <TaskGroup key={bucket.key} bucket={bucket} rows={grouped[bucket.key]} windowName={`tasks:${user?.id || ''}:${bucket.key}`}>
          {rows => rows.map(task => {
            const member = task.assigned_to ? memberById[task.assigned_to] : null
            const who = !task.assigned_to ? 'Unassigned' : member ? memberName(member) : task.assigned_to === user?.id ? 'You' : 'Teammate'
            const isOpen = openId === task.id
            // The same row as a task on its job: the box completes it, the
            // rest opens it in the page (craft-phone-11).
            return <li key={task.id} className={`fh-task-row fh-work-task${isOpen ? ' is-open' : ''}`}>
              <button type="button" className="fh-work-check" role="checkbox" aria-checked={false} aria-label={`Complete ${task.text}`} onClick={() => completeTask(task.id)}><span aria-hidden="true" /></button>
              <button type="button" className="fh-work-task-open fh-task-row__open" aria-expanded={isOpen} aria-controls={`task-edit-${task.id}`}
                onClick={() => { deleteTap.disarm(); setOpenId(isOpen ? null : task.id); setOpenBucket(isOpen ? null : bucketFor(task.due_at)) }}>
                <span>
                  <strong className="fh-task-row__title">{task.text}</strong>
                  {/* Who, when, then the job: the job's name gives way first,
                      then the person's, and when it is due always shows. */}
                  <small className="fh-task-row__meta">
                    <span className="fh-task-row__who">{who}</span>
                    <span className="fh-task-row__sep"> · </span>
                    <span className={`fh-task-row__due${bucketFor(task.due_at) === 'overdue' ? ' is-overdue' : ''}`}>{dueWords(task.due_at)}</span>
                    <span className="fh-task-row__where"> · {jobNames[task.job_id] || 'Job'}</span>
                  </small>
                </span>
                <ChevronDown size={18} aria-hidden="true" />
              </button>
              {isOpen && <div className="fh-task-row__editor" id={`task-edit-${task.id}`}
                onKeyDown={(event) => { if (event.key === 'Escape') { setOpenId(null); focusRow(task.id) } }}>
                <label>Assigned to
                  <select value={task.assigned_to || ''} onChange={e => reassignTask(task.id, e.target.value || null)}>
                    <option value="">Unassigned</option>
                    {task.assigned_to && !member && <option value={task.assigned_to}>{who}</option>}
                    {members.map(m => <option key={m.user_id} value={m.user_id}>{memberName(m)}</option>)}
                  </select>
                </label>
                <label>Due date
                  <DueDateInput dueAt={task.due_at} onCommit={dueAt => changeDue(task.id, dueAt)} />
                </label>
                <div className="fh-task-row__actions">
                  <Link className="fh-task-row__job" to={`/jobs/${task.job_id}`}>Open job<ChevronRight size={16} aria-hidden="true" /></Link>
                  <button type="button" className={`fh-task-row__delete${deleteTap.armedId === task.id ? ' is-armed' : ''}`}
                    onClick={() => deleteTap.tap(task.id, () => { setOpenId(null); void deleteTask(task.id) })}>
                    <Trash2 size={16} aria-hidden="true" />{deleteTap.armedId === task.id ? 'Tap again to delete' : 'Delete task'}
                  </button>
                </div>
              </div>}
            </li>
          })}
        </TaskGroup>)}
    </div>
  )
}

/* The open task's due date. What is typed is a draft until it is done:
   Enter, leaving the field, or closing the task saves it once, and only
   when it differs from what is saved. A half typed date (a year still
   being typed reads as a whole date at every key) never saves, and Escape
   puts the saved date back. Saving on every input event wiped the date at
   the first key (craft-phone-11). An empty field, cleared on purpose,
   saves no date. */
function DueDateInput({ dueAt, onCommit }: { dueAt: string | null; onCommit: (dueAt: string | null) => void }) {
  const saved = timestampToDateInput(dueAt)
  const [draft, setDraft] = useState(saved)
  const latest = useRef({ draft: saved, saved, partial: false, onCommit })
  latest.current.onCommit = onCommit
  useEffect(() => {
    latest.current = { ...latest.current, draft: saved, saved, partial: false }
    setDraft(saved)
  }, [saved])
  const commit = useCallback(() => {
    const now = latest.current
    if (now.partial || now.draft === now.saved) return
    now.saved = now.draft
    now.onCommit(dateInputToTimestamp(now.draft))
  }, [])
  // Closing the task, ticking it or opening its job keeps a picked date.
  useEffect(() => () => commit(), [commit])
  return <input type="date" value={draft}
    onChange={e => {
      latest.current.draft = e.target.value
      latest.current.partial = e.target.validity.badInput
      setDraft(e.target.value)
    }}
    onBlur={commit}
    onKeyDown={e => {
      if (e.key === 'Enter') { e.preventDefault(); commit() }
      if (e.key === 'Escape') {
        latest.current.draft = latest.current.saved
        latest.current.partial = false
        setDraft(latest.current.saved)
      }
    }} />
}

/* One urgency group: its label with the full count, then 40 rows at a time
   with its own Load more (lib/useListWindow.ts), so a long Overdue never
   hides Due today behind a button (states-5). */
function TaskGroup({ bucket, rows, windowName, children }: {
  bucket: (typeof BUCKETS)[number]
  rows: TaskRow[]
  windowName: string
  children: (shown: TaskRow[]) => ReactNode
}) {
  const win = useListWindow(windowName)
  const shown = rows.slice(0, win.count)
  return <section className="fh-tasks-group" aria-labelledby={`tasks-${bucket.key}`}>
    <h2 id={`tasks-${bucket.key}`}>{bucket.label} <span>{rows.length}</span></h2>
    <ul className="fh-tasks-list">{children(shown)}</ul>
    <ListMore shown={shown.length} total={rows.length} noun={bucket.noun} onMore={win.showMore} />
  </section>
}

/* Inline new-task composer, text + job (required) + optional assignee
   and due date. */
type TaskInput = { text: string; jobId: string; assignedTo: string | null; dueAt: string | null }

function TaskComposer({ jobs, members, onCancel, onCreate }: {
  jobs: { id: string; name: string }[]
  members: OrgMember[]
  onCancel: () => void
  onCreate: (input: TaskInput) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [jobId, setJobId] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  // Add task stays live and a tap with something missing says what, on
  // the field, and moves there (forms-8). It was grey with no reason.
  const [missing, setMissing] = useState<'text' | 'job' | null>(null)
  const textRef = useRef<HTMLInputElement>(null)
  const jobRef = useRef<HTMLSelectElement>(null)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    const gap = !text.trim() ? 'text' : !jobId ? 'job' : null
    setMissing(gap)
    if (gap === 'text') { textRef.current?.focus(); return }
    if (gap === 'job') { jobRef.current?.focus(); return }
    setBusy(true)
    try {
      await onCreate({ text, jobId, assignedTo: assignedTo || null, dueAt: due ? new Date(`${due}T12:00:00`).toISOString() : null })
    } finally { setBusy(false) }
  }

  return (
    <form className="fh-task-composer" onSubmit={submit} aria-label="New task" noValidate>
      <h2>New task</h2>
      <div className="fh-task-composer__field fh-task-composer__field--task">
        <label htmlFor="task-new-text">Task</label>
        <input ref={textRef} id="task-new-text" type="text" value={text} onChange={e => { setText(e.target.value); if (missing === 'text') setMissing(null) }} placeholder="What needs doing?" required autoFocus
          aria-invalid={missing === 'text' || undefined} aria-describedby={missing === 'text' ? 'task-new-text-missing' : undefined} />
        {missing === 'text' && <p className="fh-task-composer__missing" id="task-new-text-missing">Type the task.</p>}
      </div>
      <div className="fh-task-composer__field">
        <label htmlFor="task-new-job">Job <small className="fh-task-composer__required" aria-hidden="true">Required</small></label>
        <select ref={jobRef} id="task-new-job" value={jobId} onChange={e => { setJobId(e.target.value); if (missing === 'job') setMissing(null) }} required
          aria-invalid={missing === 'job' || undefined} aria-describedby={missing === 'job' ? 'task-new-job-missing' : undefined}>
          <option value="">Choose a job</option>
          {jobs.map(job => <option key={job.id} value={job.id}>{job.name}</option>)}
        </select>
        {missing === 'job' && <p className="fh-task-composer__missing" id="task-new-job-missing">Choose a job.</p>}
      </div>
      <label>Assigned to<select value={assignedTo} onChange={e => setAssignedTo(e.target.value)}>
        <option value="">Unassigned</option>
        {members.map(member => <option key={member.user_id} value={member.user_id}>{memberName(member)}</option>)}
      </select></label>
      <div className="fhnew-dated">
        <label className="fh-task-composer__field">Due date<input type="date" value={due} onChange={e => setDue(e.target.value)} /></label>
        <DateChips label="Quick dates" value={due} onPick={setDue} />
      </div>
      {!jobs.length && <p>Add a job before creating tasks. <Link to="/jobs/new">New job</Link></p>}
      <div className="fh-task-composer__actions">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add task'}</Button>
      </div>
    </form>
  )
}
