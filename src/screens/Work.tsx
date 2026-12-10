// One inventory for every viewport. From 744 px the list is a table with
// the job's own actions on its rows (craft-wide-2), but membership,
// filters, counts and source records stay shared.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import JobsPhone from './jobs/JobsPhone.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { reopen } from '../lib/pipeline.ts'
import { prefetchJobDetail } from './ContactDetail/hooks/useJobData.ts'
import { toastError } from '../lib/toast.ts'
import { canHover } from '../lib/hover.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { useJobs, useJobsRealtime, useJobSearch, jobsKey, type JobRow } from '../lib/queries.ts'
import { searchWorkJobs } from '../lib/workList.ts'
import { plainError } from '../lib/serviceErrors.ts'

export default function Work() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // isPending, not isLoading: with no signal a read that has never landed
  // is paused, not loading, and the list then counted 0 jobs (states-3).
  const { data: contacts = [], isPending: loading, isError, error, refetch, isFetching } = useJobs()
  useJobsRealtime(user?.id, queryClient)
  const { canCreateFinancialDocs, canSeeFinancials, loading: membershipLoading } = useMembership()
  const isMoneyRole = !membershipLoading && canCreateFinancialDocs
  const showMoney = !membershipLoading && canSeeFinancials
  // The tablet tier and up draw the table (craft-wide-2, craft-wide-4).
  const wide = useMediaQuery('(min-width: 744px)')
  // The search lives in ?q= (D18), so Back from a job and a reload keep it.
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearchState] = useState(() => searchParams.get('q') ?? '')
  const setSearch = useCallback((value: string) => {
    setSearchState(value)
    // From the address as it is now, not as this screen last drew it: a sort
    // or the lost switch written a moment ago may not be drawn yet, and
    // starting from the drawn address would drop it.
    setSearchParams(() => {
      const next = new URLSearchParams(window.location.search)
      if (value) next.set('q', value)
      else next.delete('q')
      return next
    }, { replace: true })
  }, [setSearchParams])
  const [debouncedSearch, setDebouncedSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])
  const { data: serverHits = [], isError: searchDegraded, isPlaceholderData: searchPlaceholder } = useJobSearch(debouncedSearch)
  const searchCurrent = !searchPlaceholder && search.trim().toLowerCase() === debouncedSearch.trim().toLowerCase()
  const rows = useMemo(() => searchWorkJobs(contacts, searchCurrent ? serverHits : [], search), [contacts, serverHits, search, searchCurrent])
  const contactsById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const byIdRef = useRef(contactsById)
  byIdRef.current = contactsById
  const [busyId, setBusyId] = useState<string | null>(null)
  const loadError = isError ? plainError(error, 'The job list could not load.') : ''
  // Guards concurrent stage moves without making `run` depend on the
  // busyId state (which would re-create every row's handler on each busy
  // toggle and defeat the table rows' memoization). busyId state stays
  // for the `busy` render prop only.
  const busyRef = useRef(false)

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: jobsKey(user?.id) })
  }, [queryClient, user?.id])

  // Optimistic single-column moves, the row responds the instant the
  // thumb lifts; refresh() reconciles (and rolls back on error).
  const patchJobsCache = useCallback((id: string, patch: Partial<JobRow>) => {
    queryClient.setQueryData(jobsKey(user?.id), (prev: unknown) =>
      Array.isArray(prev) ? prev.map((r: any) => (r.id === id ? { ...r, ...patch } : r)) : prev
    )
  }, [queryClient, user?.id])

  const run = useCallback(async (c: JobRow, fn: (c: JobRow) => Promise<any>, optimistic: Partial<JobRow> | null, failMsg: string, after?: () => void) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyId(c.id)
    if (optimistic) patchJobsCache(c.id, optimistic)
    try {
      const res: any = await fn(c)
      if (res?.error) throw res.error
      await refresh()
      after?.()
    } catch (e: any) {
      toastError(failMsg, plainError(e, 'Try again.'))
      await refresh()
    } finally {
      busyRef.current = false
      setBusyId(null)
    }
  }, [patchJobsCache, refresh])

  // Stable per-row handlers (they take the job's id instead of closing
  // over it) so the table rows' props keep their identity across search
  // keystrokes and memo can skip the rows that did not change.
  const handleHover = useCallback((id: string) => { if (canHover) prefetchJobDetail(queryClient, id, user?.id) }, [queryClient, user?.id])
  // Reopen asks first, like Mark lost on the job page: the row arms a
  // "Tap again to reopen" button, and this runs on that second tap (D57).
  const handleReopen = useCallback((id: string) => {
    const c = byIdRef.current.get(id)
    if (c) void run(c, reopen, null, "Couldn't reopen")
  }, [run])

  return (
    <JobsPhone
      jobs={rows}
      loading={loading || membershipLoading}
      loadError={loadError}
      retrying={isFetching}
      onRetry={() => { void refetch() }}
      search={search}
      onSearchChange={setSearch}
      searchDegraded={searchDegraded}
      searchSettled={searchCurrent}
      showMoney={showMoney}
      fieldView={!isMoneyRole}
      onNewLead={isMoneyRole ? () => navigate('/leads/new') : undefined}
      wide={wide}
      canReopen={isMoneyRole}
      busyId={busyId}
      onReopen={handleReopen}
      onHover={handleHover}
    />
  )
}
