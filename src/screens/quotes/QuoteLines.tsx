// The quote's lines, edited in place (Phase 9, Task 10, decision D57).
//
// The base lines are hairline rows with their money. Tapping one opens it
// into the editor where it stands; a plus row at the bottom adds one. The
// optional lines sit in a paper panel with a switch each, the excluded ones
// under "Not included". Nothing opens in a sheet. The writes go through
// useQuoteItems, the same addItem, updateItem, removeItem and reorderItem
// the desktop builder uses, scoped to the quote (quote_id) or, on the old
// job page, to the job (contact_id).
//
// The money comes from lib/quoteView.ts, the one rule the preview and the
// customer page use too (D31). The parent hears the lines as they stand on
// screen, an optional switch just flipped included, through onChange, and
// prints the total from them.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronDown, Plus, Receipt } from 'lucide-react'
import { Button, EmptyState, Field, Icon, Row, SkeletonRows } from '../../components/fh'
import { cx } from '../../components/fh/cx.ts'
import { formatMoney } from '../../components/fh/money.ts'
import DataErrorState from '../../components/DataErrorState.tsx'
import { Switch } from '@/components/ui/switch'
import { useQueryClient } from '@tanstack/react-query'
import { keepQuoteLines, keptQuoteLines } from './quoteLinesCache.ts'
import { keepFocusOnRetry } from '../../lib/retryFocus.ts'
import { readDraftEntry } from '../../lib/drafts.ts'
import { useEditDraft } from '../../lib/useEditDraft.ts'
import DraftRestored from '../../components/DraftRestored.tsx'
import { hapticTap } from '../../lib/haptics.ts'
import { createUuid } from '../../lib/uuid.ts'
import { buildQuoteView, type QuoteTerms } from '../../lib/quoteView.ts'
import { amountFollowsRate } from '../../lib/quoteMoney.ts'
import { selectOnFocus } from './selectOnFocus.ts'
import {
  applySuggestion,
  draftFromRow,
  emptyDraft,
  matchSuggestions,
  normalizeForDB,
  patchDraft,
  SECTION_SUGGESTIONS,
  useItemSuggestions,
  useQuoteItems
} from '../ContactDetail/sections/QuoteItems.tsx'
import type { ItemSuggestion } from '../ContactDetail/sections/QuoteItems.tsx'
import './quotes.css'

export type QuoteItemsApi = ReturnType<typeof useQuoteItems>

/** What the parent hears about the lines as they stand on screen. */
export type QuoteLinesChange = {
  /** The rows with any optional switch flip applied at once. */
  effective: any[]
  /** A switch save is out: Send, Approve and the share rows wait for it. */
  switchSaving: boolean
  /** A line is still being added and is not in the database yet. */
  lineSaving?: boolean
}

export type QuoteLinesProps = {
  items: QuoteItemsApi
  /** The quote the lines belong to: a line being edited is kept per quote. */
  quoteId: string
  userId: string | undefined
  /** What the customer is called ("Optional for Taylor"). */
  who: string
  /** The terms the money reads besides the lines (the quote's amount, its payment terms). */
  money: QuoteTerms
  /** The heading focus returns to when Try again reads the lines again. */
  focusRef?: React.RefObject<HTMLElement | null>
  /** Start with the add editor open (the create screen lands here with ?lines=new). */
  startAdding?: boolean
  /** The quote is approved: the lines read, and nothing opens an editor. */
  locked?: boolean
  /** The line editor just closed: the rows below it move under the thumb. */
  onEditorClosed?: () => void
  onChange?: (change: QuoteLinesChange) => void
}

type Editing = { key: number; id: string | null }

// The line being added or edited is kept on the device per quote (D23),
// with the saved line it started from, so a reload opens it again.
function lineDraftKind(quoteId: string) {
  return `edit:quote-line:${quoteId}`
}
const NEW_LINE = 'new line'

// Each line's row carries its id in a class, so focus can find it again.
function lineClass(id: string) {
  return `fhqt-at-${String(id).replace(/[^\w-]/g, '_')}`
}

export default function QuoteLines({ items, quoteId, userId, who, money, focusRef, startAdding = false, locked = false, onEditorClosed, onChange }: QuoteLinesProps) {
  const { rows, loading, loaded, failed, fetchRows, addItem, updateItem, removeItem, reorderItem } = items
  // No read of the lines has worked yet and the last one failed: the lines
  // are unknown, so nothing may say there are none.
  const linesFailed = !loading && failed && !loaded
  const suggestions = useItemSuggestions(userId)
  const queryClient = useQueryClient()
  // The lines this quote showed when it was last read (quoteLinesCache.ts).
  // While the first read of this visit is out they show as they were, and
  // nothing on them can be tapped until it lands, so nothing below them
  // moves once the screen has painted (states-15).
  const [lastRead] = useState(() => keptQuoteLines(queryClient, quoteId) ?? null)
  const rereading = loading && !loaded && Boolean(lastRead?.length)
  const fixed = locked || rereading
  useEffect(() => {
    if (!loaded || loading || failed) return
    keepQuoteLines(queryClient, quoteId, rows)
  }, [queryClient, quoteId, rows, loaded, loading, failed])

  // Optional switches flip here at once (is_optional by line id), then save
  // through updateItem. An entry leaves when the saved row catches up, or
  // when the save fails. `toggled` remembers the lines a switch moved, so
  // they stay in the optional panel (and can flip back) for this visit.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({})
  const [toggled, setToggled] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setOptimistic((prev) => {
      let next = prev
      for (const id of Object.keys(prev)) {
        const saved = rows.find((r) => r.id === id)
        if (!saved || Boolean(saved.is_optional) === prev[id]) {
          if (next === prev) next = { ...prev }
          delete next[id]
        }
      }
      return next
    })
  }, [rows])

  const effective = useMemo(
    () => rows.map((r) => (r.id in optimistic ? { ...r, is_optional: optimistic[r.id] } : r)),
    [rows, optimistic]
  )
  // What the screen draws: the lines from last time while they are read again.
  const shown = useMemo(() => (rereading && lastRead ? lastRead : effective), [rereading, lastRead, effective])
  const live = useMemo(() => buildQuoteView(shown, money), [shown, money])
  const byId = useMemo(
    () => new Map([...live.lines, ...live.optional, ...live.excluded].map((l) => [l.id, l])),
    [live]
  )
  const pending = (id: string) => Boolean(rows.find((r) => r.id === id)?._pending)
  const lines = live.lines.filter((l) => !toggled.has(l.id))
  const optionalRows = shown.filter((r) => !r.is_excluded && (r.is_optional || toggled.has(r.id)))

  // Switch saves in flight, by line id. While one is out, its switch waits
  // with aria-disabled, not disabled: a disabled control that has focus
  // drops it to the page, so a keyboard or switch access user would lose
  // their place on every toggle. The ref turns away the taps meanwhile.
  const switchSavesRef = useRef<Set<string>>(new Set())
  const [switchSaves, setSwitchSaves] = useState<ReadonlySet<string>>(() => new Set())
  const switchSaving = switchSaves.size > 0

  const lineSaving = rows.some((r) => r._pending)

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  useEffect(() => { onChangeRef.current?.({ effective, switchSaving, lineSaving }) }, [effective, switchSaving, lineSaving])

  function toggleOptional(id: string, include: boolean) {
    if (locked || switchSavesRef.current.has(id)) return
    switchSavesRef.current.add(id)
    setSwitchSaves(new Set(switchSavesRef.current))
    hapticTap()
    setToggled((s) => new Set(s).add(id))
    setOptimistic((o) => ({ ...o, [id]: !include }))
    void updateItem(id, { is_optional: !include })
      .then((ok) => {
        if (ok) return
        setOptimistic((o) => {
          const { [id]: _gone, ...rest } = o
          return rest
        })
      })
      .finally(() => {
        switchSavesRef.current.delete(id)
        setSwitchSaves(new Set(switchSavesRef.current))
      })
  }

  // One editor at a time. It remounts on every opening (a new key), so each
  // starts from what is saved and a cancelled edit never leaks into the next.
  const [editing, setEditing] = useState<Editing | null>(startAdding && !locked ? { key: 0, id: null } : null)
  // An approval that lands while an editor is open closes it.
  useEffect(() => { if (locked) setEditing(null) }, [locked])
  const editKey = useRef(0)
  // The id of the line the add editor is making, minted once per line: a
  // save whose answer was lost, tapped again, is the same line (DATA-12).
  const newLineId = useRef(createUuid())
  const root = useRef<HTMLDivElement>(null)
  // The section and unit the last added line used carry to the next one.
  const lastSection = useRef('')
  const lastUnit = useRef('')

  // Whatever opened the editor gets focus back when it closes, so a
  // keyboard user lands where they were and not at the top of the page.
  const opener = useRef<HTMLElement | null>(null)
  function open(id: string | null) {
    if (locked) return
    hapticTap()
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!id) newLineId.current = createUuid()
    editKey.current += 1
    setEditing({ key: editKey.current, id })
  }
  // The row or the plus row that opened the editor leaves while it is open,
  // so when it comes back the new one takes the focus: the line that was
  // edited, else Add a line (a11y-4). It is looked for once the closed
  // editor has left the page: a save closes it after its write, outside the
  // tap, when the rows are drawn a moment later.
  const refocus = useRef<{ lineId: string | null; back: HTMLElement | null } | null>(null)
  const [closings, setClosings] = useState(0)
  useEffect(() => {
    const wanted = refocus.current
    if (!wanted) return
    refocus.current = null
    const scope = root.current
    const line = wanted.lineId ? scope?.querySelector<HTMLElement>(`.${lineClass(wanted.lineId)} :is(.fhc-row__main, .fhqt-opt__main)`) : null
    const target = wanted.back && wanted.back.isConnected ? wanted.back : line ?? scope?.querySelector<HTMLElement>('.fhqt-add, .fhqt-add-first')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [closings])
  const close = () => {
    refocus.current = { lineId: editing?.id ?? null, back: opener.current }
    opener.current = null
    setEditing(null)
    setClosings((n) => n + 1)
    onEditorClosed?.()
  }
  // A line left open with typing in it opens again once the lines are in.
  const reopenChecked = useRef(false)
  useEffect(() => {
    if (reopenChecked.current || !loaded || locked) return
    reopenChecked.current = true
    if (editing) return
    const from = readDraftEntry(lineDraftKind(quoteId))?.base as { line?: string } | string | undefined
    const id = from === NEW_LINE ? null : typeof from === 'object' && from?.line && rows.some((r) => r.id === from.line) ? from.line : undefined
    if (id === undefined) return
    editKey.current += 1
    setEditing({ key: editKey.current, id })
  }, [loaded, locked, editing, rows, quoteId])
  const editRow = editing?.id ? effective.find((r) => r.id === editing.id) ?? null : null
  const editIndex = editRow ? rows.findIndex((r) => r.id === editRow.id) : -1
  const editPending = editRow ? pending(editRow.id) : false

  async function save(values: ReturnType<typeof normalizeForDB>) {
    if (!editing) return false
    if (!editing.id) {
      lastSection.current = values.section || ''
      lastUnit.current = values.unit || ''
      // Wait for the insert: a line that fails stays in the editor as typed.
      const row = await addItem({ ...values, id: newLineId.current })
      if (row) newLineId.current = createUuid()
      return Boolean(row)
    }
    const id = editing.id
    const ok = await updateItem(id, values)
    if (ok) {
      // The editor's kind picker decides now; drop any switch memory.
      setToggled((s) => { const next = new Set(s); next.delete(id); return next })
      setOptimistic((o) => { const { [id]: _gone, ...rest } = o; return rest })
    }
    return ok
  }

  const editor = editing && !locked ? (
    <LineEditor
      key={editing.key}
      draftKind={lineDraftKind(quoteId)}
      row={editRow}
      defaultSection={lastSection.current}
      defaultUnit={lastUnit.current}
      suggestions={suggestions}
      onSave={save}
      onClose={close}
      onDelete={editRow ? () => { close(); void removeItem(editRow.id) } : undefined}
      onMove={editRow ? (direction) => { void reorderItem(editRow.id, direction) } : undefined}
      canMoveUp={editIndex > 0 && !editPending}
      canMoveDown={editIndex >= 0 && editIndex < rows.length - 1 && !editPending}
    />
  ) : null
  const adding = !!editing && !editing.id
  const editorFor = (id: string) => (editing?.id === id ? editor : null)

  return (
    <div className="fhqt-lines" ref={root}>
      {loading && !rereading ? (
        <div className="fhqt-loading"><SkeletonRows rows={4} label="Loading the quote lines" /></div>
      ) : linesFailed ? (
        <div className="fhqt-loading">
          <DataErrorState
            title="Couldn't load the lines"
            message="Check your connection and try again."
            actionLabel="Try again"
            onRetry={() => {
              keepFocusOnRetry(focusRef?.current ?? null)
              void fetchRows()
            }}
          />
        </div>
      ) : lines.length === 0 && !adding ? (
        <EmptyState
          icon={Receipt}
          title="No lines yet."
          sub={Number(money.contactAmount) > 0 ? 'Quoted as one amount.' : undefined}
          action={locked ? undefined : <Button variant="secondary" icon={Plus} className="fhqt-add-first" onClick={() => open(null)}>Add a line</Button>}
        />
      ) : (
        <>
          <ul className="fhqt-list" aria-label="Line items" aria-busy={rereading || undefined}>
            {lines.map((line) => (
              editorFor(line.id) ?? (
                fixed ? (
                  <Row key={line.id} as="li" title={line.title} subline={wholeFigures(line.detail)} money={line.amount} />
                ) : (
                  <Row
                    key={line.id}
                    as="li"
                    className={lineClass(line.id)}
                    title={line.title}
                    subline={wholeFigures(line.detail)}
                    money={line.amount}
                    next={pending(line.id) ? 'Saving' : undefined}
                    disabled={pending(line.id)}
                    onClick={() => open(line.id)}
                  />
                )
              )
            ))}
            {adding && editor}
          </ul>
          {!adding && !locked && (
            <Button variant="quiet" icon={Plus} className="fhqt-add" disabled={rereading} onClick={() => open(null)}>Add a line</Button>
          )}
        </>
      )}

      {optionalRows.length > 0 && (
        <section className="fhqt-optional" aria-labelledby="fhqt-optional-title">
          <h2 className="fhqt-optional__title" id="fhqt-optional-title">Optional for {who}</h2>
          <ul className="fhqt-optional__list">
            {optionalRows.map((r) => {
              const line = byId.get(r.id)
              if (!line) return null
              const inline = editorFor(r.id)
              if (inline) return inline
              const included = !r.is_optional
              const showDetail = line.detail && line.detail !== formatMoney(line.amount)
              return (
                <li className={cx('fhqt-opt', lineClass(r.id))} key={r.id}>
                  <button type="button" className="fhqt-opt__main" onClick={() => open(r.id)} disabled={fixed || pending(r.id)}>
                    <span className="fhqt-opt__title">{line.title}</span>
                    {showDetail && <span className="fhqt-opt__sub">{wholeFigures(line.detail)}</span>}
                    <span className="fhqt-opt__sub">{wholeFigures(`Adds ${formatMoney(line.amount)}`)}</span>
                  </button>
                  <Switch
                    className="fhqt-switch"
                    checked={included}
                    disabled={fixed || pending(r.id)}
                    aria-disabled={switchSaves.has(r.id) || undefined}
                    aria-label={`Include ${line.title} in the total`}
                    onCheckedChange={(on: boolean) => toggleOptional(r.id, on)}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {live.excluded.length > 0 && (
        <section className="fhqt-excluded" aria-labelledby="fhqt-excluded-title">
          <h2 className="fhqt-excluded__title" id="fhqt-excluded-title">Not included</h2>
          <ul className="fhqt-list" aria-label="Lines that are not included">
            {live.excluded.map((line) => (
              editorFor(line.id) ?? (
                fixed ? (
                  <Row key={line.id} as="li" title={line.title} subline={wholeFigures(line.detail)} money={line.amount} />
                ) : (
                  <Row
                    key={line.id}
                    as="li"
                    className={lineClass(line.id)}
                    title={line.title}
                    subline={wholeFigures(line.detail)}
                    money={line.amount}
                    onClick={() => open(line.id)}
                  />
                )
              )
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/* ================================================================
   One line, edited where it stands
   ================================================================ */

type LineDraft = ReturnType<typeof emptyDraft>
type LineValues = ReturnType<typeof normalizeForDB>
type LineErrors = Partial<Record<'description' | 'qty' | 'rate' | 'amount', string>>

// An edit keeps an amount that was set by hand (it is not quantity times
// rate), and otherwise lets the amount follow quantity and rate. A rate
// rounded to the cent still counts as quantity times rate: the estimator
// saves 3 at $333.33 for $1,000.00 (M-09).
// A line's detail ("1 at $1,234,567.89") may wrap between words, but a
// money figure in it never breaks inside the number. The word before the
// figure stays with it ("at $950.00"), so the figure alone never repeats
// the line's amount as a separate piece of text.
function wholeFigures(text: string) {
  if (!text) return undefined
  return text.split(/((?:\S+ )?-?\$[\d,]+(?:\.\d+)?)/).map((part, i) => (i % 2 ? <span key={i} className="fhqt-figure">{part}</span> : part))
}

function seedFromRow(row: any): LineDraft {
  const draft = draftFromRow(row)
  return { ...draft, amountOverridden: !amountFollowsRate(row) }
}

const KINDS = [
  { id: 'base', label: 'In the total' },
  { id: 'optional', label: 'Optional' },
  { id: 'excluded', label: 'Not included' }
] as const

type LineEditorProps = {
  /** Where the typing is kept on the device until it is saved. */
  draftKind: string
  /** null adds a line; a row edits it. */
  row: any | null
  /** The section the last added line used, carried to the next one. */
  defaultSection: string
  /** The unit the last added line used, carried the same way. */
  defaultUnit: string
  suggestions: ItemSuggestion[]
  /** Saves the line. Resolves true when it went through. */
  onSave: (values: LineValues) => Promise<boolean> | boolean
  onClose: () => void
  onDelete?: () => void
  onMove?: (direction: -1 | 1) => void
  canMoveUp?: boolean
  canMoveDown?: boolean
}

// A confirming tap this soon after the arming one is the same double tap.
const CONFIRM_AFTER_MS = 500

function LineEditor({ draftKind, row, defaultSection, defaultUnit, suggestions, onSave, onClose: close, onDelete, onMove, canMoveUp = false, canMoveDown = false }: LineEditorProps) {
  const adding = !row
  // Delete line asks with a second tap on the same button (rule 2, S18).
  const [deleteArmed, setDeleteArmed] = useState(false)
  const deleteArmedAt = useRef(0)
  useEffect(() => {
    if (!deleteArmed) return
    const t = window.setTimeout(() => setDeleteArmed(false), 4000)
    return () => window.clearTimeout(t)
  }, [deleteArmed])
  function tapDelete() {
    if (!onDelete) return
    if (!deleteArmed) { hapticTap(); deleteArmedAt.current = Date.now(); setDeleteArmed(true); return }
    if (Date.now() - deleteArmedAt.current < CONFIRM_AFTER_MS) return
    line.discard()
    onDelete()
  }
  const seed = row ? seedFromRow(row) : { ...emptyDraft(), section: defaultSection, unit: defaultUnit }
  const line = useEditDraft<LineDraft>(draftKind, seed, { from: row ? { line: row.id, ...seed } : NEW_LINE })
  const draft = line.form
  const setDraft = (next: LineDraft | ((d: LineDraft) => LineDraft)) => line.update(typeof next === 'function' ? next : () => next)
  // Cancel and Escape forget what was typed; a save forgets it once it lands.
  const onClose = () => {
    line.discard()
    close()
  }
  const [errors, setErrors] = useState<LineErrors>({})
  const [saving, setSaving] = useState(false)
  const [descFocused, setDescFocused] = useState(false)
  const descRef = useRef<HTMLInputElement | null>(null)
  const qtyRef = useRef<HTMLInputElement | null>(null)
  const formRef = useRef<HTMLFormElement | null>(null)
  // The whole editor comes into view where it opened, its Add buttons clear
  // of the dock, and the description takes the focus.
  const bringIntoView = () => {
    descRef.current?.focus({ preventScroll: true })
    formRef.current?.scrollIntoView?.({ block: 'nearest' })
  }
  useEffect(bringIntoView, [])

  // Where it counts, Section and Notes are rarely changed, so they wait
  // behind one row that opens in place (flows-sales-6). A line that already
  // uses one of them opens with them showing.
  const [more, setMore] = useState(() => Boolean(draft.section || draft.notes || draft.is_optional || draft.is_excluded) && !adding)
  const moreId = useId()

  const matches = descFocused ? matchSuggestions(suggestions, draft.description) : []
  const kind = draft.is_excluded ? 'excluded' : draft.is_optional ? 'optional' : 'base'
  const title = adding ? 'Add a line' : 'Edit line'
  const moreSummary = [
    KINDS.find((k) => k.id === kind)?.label,
    draft.section.trim(),
    draft.notes.trim() && 'with a note'
  ].filter(Boolean).join(', ')

  function change(key: string, value: unknown) {
    patchDraft(setDraft, key, value)
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit(again: boolean) {
    const next: LineErrors = {}
    if (!draft.description.trim()) next.description = 'Add a description, such as Excavate and grade.'
    for (const key of ['qty', 'rate', 'amount'] as const) {
      const n = Number(draft[key])
      if (String(draft[key]).trim() === '' || !Number.isFinite(n) || n < 0) next[key] = 'Enter a number, 0 or more.'
    }
    setErrors(next)
    if (Object.keys(next).length > 0 || saving) return
    setSaving(true)
    const ok = await onSave(normalizeForDB(draft))
    setSaving(false)
    if (!ok) return
    line.done()
    if (again) {
      // Quotes are usually entered a section at a time, often in one unit,
      // so the section and the unit stay.
      setDraft({ ...emptyDraft(), section: draft.section, unit: draft.unit })
      requestAnimationFrame(bringIntoView)
    } else {
      onClose()
    }
  }

  // Return moves on to the next field, as the keyboard's Next key says,
  // so a line is never added half typed (flows-sales-9). Only the last
  // field, or the button, adds the line.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return
    const field = e.target as HTMLElement
    if (field.tagName !== 'INPUT') return
    e.preventDefault()
    const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]):not(:disabled)')]
    const next = fields[fields.indexOf(field as HTMLInputElement) + 1]
    if (next) { next.focus(); return }
    void submit(false)
  }

  return (
    <li className="fhqt-edit">
      <form ref={formRef} aria-label={title} className="fhqt-form" noValidate onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); void submit(false) }}>
        <h3 className="fhqt-form__title">{title}</h3>
        {line.restored && <DraftRestored onDiscard={line.discard} />}
        <div className="fhqt-form__suggest">
          <Field
            ref={descRef}
            label="Description"
            value={draft.description}
            error={errors.description}
            placeholder="What is this line for?"
            autoComplete="off"
            enterKeyHint="next"
            onChange={(e) => change('description', e.target.value)}
            onFocus={() => setDescFocused(true)}
            onBlur={() => window.setTimeout(() => setDescFocused(false), 180)}
          />
          {matches.length > 0 && (
            <ul className="fhqt-suggest" aria-label="Suggestions from your rate card and past quotes">
              {matches.map((s) => (
                <li key={`${s.source}-${s.description}`}>
                  <button
                    type="button"
                    className="fhqt-suggest__item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      applySuggestion(setDraft, s)
                      setDescFocused(false)
                      // The description is done: the quantity is next, ready to type over.
                      qtyRef.current?.focus()
                    }}
                  >
                    <span className="fhqt-suggest__name">{s.description}</span>
                    <span className="fhqt-suggest__rate">
                      {formatMoney(s.rate)}{s.unit ? ` per ${s.unit}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="fhqt-form__pair">
          <Field
            ref={qtyRef}
            label="Quantity"
            enterKeyHint="next"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={draft.qty}
            error={errors.qty}
            {...selectOnFocus}
            onChange={(e) => change('qty', e.target.value)}
          />
          <Field
            label="Unit"
            enterKeyHint="next"
            value={draft.unit}
            placeholder="sq ft, hr, ea"
            autoComplete="off"
            {...selectOnFocus}
            onChange={(e) => change('unit', e.target.value)}
          />
        </div>

        <div className="fhqt-form__pair">
          <Field
            label="Rate"
            enterKeyHint="next"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            money
            value={draft.rate}
            error={errors.rate}
            {...selectOnFocus}
            onChange={(e) => change('rate', e.target.value)}
          />
          <Field
            label="Amount"
            enterKeyHint={more ? 'next' : 'done'}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            money
            value={draft.amount}
            error={errors.amount}
            {...selectOnFocus}
            onChange={(e) => change('amount', e.target.value)}
          />
        </div>

        <div className="fhqt-form__actions">
          {adding ? (
            <>
              <Button variant="secondary" block loading={saving} onClick={() => void submit(true)}>
                Add and start another
              </Button>
              <Button type="submit" variant="quiet" block disabled={saving}>Add line</Button>
            </>
          ) : (
            <Button type="submit" variant="secondary" block loading={saving}>Save changes</Button>
          )}
        </div>

        <div className="fhqt-more">
          <button
            type="button"
            className="fhqt-more__toggle"
            aria-expanded={more}
            aria-controls={moreId}
            onClick={() => setMore((open) => !open)}
          >
            <span className="fhqt-more__body">
              <span className="fhqt-more__title">Where it counts, section and notes</span>
              <span className="fhqt-more__sub">{moreSummary}</span>
            </span>
            <Icon icon={ChevronDown} size={18} className={cx('fhqt-more__chevron', more && 'is-open')} />
          </button>
          {more && (
            <div className="fhqt-more__panel" id={moreId}>
              <div className="fhqt-kind">
                <span className="fhqt-kind__label" id="fhqt-kind-label">Where it counts</span>
                <div className="fhqt-seg" role="radiogroup" aria-labelledby="fhqt-kind-label">
                  {KINDS.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      role="radio"
                      aria-checked={kind === k.id}
                      className={cx('fhqt-seg__option', kind === k.id && 'is-on')}
                      onClick={() => change('kind', k.id)}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
                <p className="fhqt-kind__help">
                  Lines in the total make up the price. Optional and not included lines show on the quote and never add up.
                </p>
              </div>

              <Field
                label="Section"
                enterKeyHint="next"
                value={draft.section}
                placeholder="Labor, Materials, Subs"
                autoComplete="off"
                list="fhqt-section-suggestions"
                onChange={(e) => change('section', e.target.value)}
              />
              <datalist id="fhqt-section-suggestions">
                {SECTION_SUGGESTIONS.map((s) => <option key={s} value={s} />)}
              </datalist>

              <Field
                label="Notes"
                enterKeyHint="done"
                value={draft.notes}
                placeholder="Such as broom finish"
                autoComplete="off"
                onChange={(e) => change('notes', e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="fhqt-form__actions">
          {!adding && onMove && (
            <div className="fhqt-form__pair">
              <Button variant="quiet" block disabled={!canMoveUp} onClick={() => onMove(-1)}>Move up</Button>
              <Button variant="quiet" block disabled={!canMoveDown} onClick={() => onMove(1)}>Move down</Button>
            </div>
          )}
          {!adding && onDelete && (
            <Button variant="destructive" block onClick={tapDelete}>{deleteArmed ? 'Tap again to delete line' : 'Delete line'}</Button>
          )}
          <Button variant="quiet" block onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </li>
  )
}
