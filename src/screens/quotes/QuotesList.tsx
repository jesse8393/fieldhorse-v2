import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, Plus, Search, SearchX, X } from 'lucide-react'
import { Button, Chip, EmptyState, Row, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import ListMore from '../../components/ListMore.tsx'
import WorkspaceHelp from '../../components/experience/WorkspaceHelp.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useQuotes } from '../../lib/queries.ts'
import { useNow } from '../../lib/useNow.ts'
import { useListWindow } from '../../lib/useListWindow.ts'
import { QUOTE_FILTERS, quoteListView } from '../../lib/quoteListView.ts'
import { newRecordRoute, recordRoute } from '../../lib/records.ts'
import { statusChip } from '../ContactDetail/lib/quoteStatus.ts'
import { quoteStatusView } from './quoteShape.ts'
import QuoteRowSubline from './QuoteRowSubline.tsx'
import { warmQuoteLines } from './quoteLinesCache.ts'
import './quotes.css'

export default function QuotesList() {
  const { user } = useAuth()
  const quotes = useQuotes(user?.id)
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const filter = QUOTE_FILTERS.find(item => item.id === params.get('status'))?.id ?? 'all'
  const titleRef = useRef<HTMLHeadingElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const now = useNow()
  // Focus on arrival, and on Back the row the person came from, is the
  // shell's (lib/screenArrival.ts, a11y-5).
  const view = useMemo(() => quoteListView(quotes.data ?? [], query, filter, now.getTime()), [quotes.data, query, filter, now])
  function update(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (!value || value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }
  function clear() {
    const next = new URLSearchParams(params)
    next.delete('q'); next.delete('status')
    setParams(next, { replace: true })
    searchRef.current?.focus()
  }
  const known = !quotes.isPending && !quotes.isError
  // No quote yet at all: the totals, search and filters have nothing to
  // work on, so the empty state alone shows, with New quote once
  // (craft-phone-m3).
  const noQuotes = known && !quotes.data?.length
  // Long lists draw 40 rows at a time.
  const { count, showMore } = useListWindow(`quotes:${user?.id || ''}`)
  const shown = view.visible.slice(0, count)
  // The shown quotes' lines are read ahead, so a quote opened from here
  // draws its lines at once and its Send button never moves (states-15).
  const queryClient = useQueryClient()
  const shownIds = shown.map(q => q.id).join(',')
  useEffect(() => {
    if (shownIds) void warmQuoteLines(queryClient, shownIds.split(','))
  }, [queryClient, shownIds])
  return <div className="fhqt-page fhqt-page--list fh-quote-workspace">
    <header className="fhqt-list-head">
      <div><p className="fh-workspace-eyebrow">From scope to approval</p><h1 className="fhqt-list-title" ref={titleRef} tabIndex={-1}>Quotes</h1><p className="fh-workspace-subtitle">Clear quotes. Confident next steps.</p></div>
      {!noQuotes && <Button variant="primary" size="mini" icon={Plus} to={newRecordRoute('quote')}>New quote</Button>}
    </header>
    {!noQuotes && <>
    <div className="fh-quote-metrics" aria-label="Quote summary">{(['draft', 'waiting', 'approved'] as const).map(id => <div key={id}><span>{id === 'draft' ? 'Drafts to finish' : id === 'waiting' ? 'Awaiting reply' : 'Approved'}</span><strong>{known ? view.counts[id] : <span aria-label={quotes.isError ? 'Unavailable' : 'Loading'}>…</span>}</strong></div>)}</div>
    <div className="fh-quote-search"><Search size={18} aria-hidden="true" /><input ref={searchRef} type="search" aria-label="Search quotes" placeholder="Search quotes" value={query} onChange={event => update('q', event.target.value)} />{query && <button type="button" aria-label="Clear quote search" onClick={() => { update('q', ''); searchRef.current?.focus() }}><X size={18} aria-hidden="true" /></button>}</div>
    <div className="fh-quote-filters" role="group" aria-label="Filter quotes">{QUOTE_FILTERS.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => update('status', item.id)}>{item.label}{known && <span>{view.counts[item.id]}</span>}</button>)}</div>
    </>}
    {quotes.isError && <DataErrorState compact={Boolean(quotes.data?.length)} title={quotes.data?.length ? "Couldn't refresh quotes" : "Couldn't load quotes"} message={quotes.data?.length ? 'Showing saved results.' : undefined} onRetry={() => { void quotes.refetch() }} />}
    {quotes.isPending ? <div className="fhqt-loading"><SkeletonRows rows={5} label="Loading quotes" away /></div> : quotes.isError && !quotes.data?.length ? null : !quotes.data?.length ? <EmptyState icon={FileText} title="No quotes yet." sub="Start with scope, pricing, and your customer." action={<Button variant="primary" icon={Plus} to={newRecordRoute('quote')}>New quote</Button>} /> : <>
      <p className="fh-quote-result-count" role="status">{view.visible.length} {view.visible.length === 1 ? 'quote' : 'quotes'}{query ? ' matching your search' : ''}</p>
      {view.visible.length ? <><ul className="fhqt-rows" aria-label="Quotes">{shown.map(q => {
        const chip = statusChip(quoteStatusView(q, now.getTime()))
        // Who first, then the work, as the Jobs list reads (craft-phone-17);
        // under it how long it has waited and when it runs out (flows-sales-13).
        return <Row key={q.id} as="li" title={q.fh_clients?.name || 'No customer'} subline={<QuoteRowSubline quote={q} now={now.getTime()} />} money={Number(q.amount) || 0} next={<Chip tone={chip.tone} label={chip.label} />} to={recordRoute('quote', q.id)} />
      })}</ul><ListMore shown={shown.length} total={view.visible.length} noun="quotes" onMore={showMore} /></> : <EmptyState icon={SearchX} title="No matching quotes" sub="Try another status or customer name." action={<Button variant="secondary" onClick={clear}>Clear filters</Button>} />}
    </>}
    <WorkspaceHelp topic="quotes" />
  </div>
}
