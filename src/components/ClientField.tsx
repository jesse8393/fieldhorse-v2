// ClientField (PHASE9_PLAN Task 8, SPEC D58, D59): one field on every
// create screen. Type a name, see the clients that match under the field,
// tap one to pick it, or keep typing and the screen saves the typed name
// as a new client when it saves. Nothing opens over the page: the matches
// are a list under the input and go away once a client is picked.
//
// With nothing typed, the field lists the three most recently active
// clients as soon as it has focus, so a repeat customer is one tap. A pick
// moves straight on to the next field, inside the same tap, so a phone
// keeps its keyboard up (forms-18). A screen where most names are new (New
// lead) turns that off, and its list waits for the first letter.
//
// The list never reaches under the form's Save band: it ends above the
// band, with or without a keyboard, and scrolls inside itself when it holds
// more than fits (forms-r1).
//
// The company's 200 most recently active clients are read once and
// matched here, so the list answers every keystroke without a request.
// Older clients are found by a server search as the person types (as
// ClientPicker does), so a client outside those 200 is still suggested.

import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Field } from './fh'
import DataErrorState from './DataErrorState.tsx'
import { supabase } from '../lib/supabase.ts'
import { useOrgScope } from '../lib/orgScope.ts'
import { findOrCreateClient } from '../lib/clients.ts'
import { escapeLikeText, ilikeAnyOf, phoneMatches } from '../lib/searchFilter.ts'
import { formatPhone } from '../lib/utils.ts'
import { fieldAfter } from '../screens/new/returnKey.ts'
import { isTouched, useDiscards } from '../screens/new/draftSession.ts'

export type ClientPick = {
  id: string
  name: string
  company_name?: string | null
  phone?: string | null
  email?: string | null
  address?: string | null
}

export type ClientFieldValue = {
  /** What is typed. The new client's name when nothing is picked. */
  text: string
  /** The picked client, or null while the name is new or still being typed. */
  picked: ClientPick | null
}

/** Preserve a draft's selected identity even when customers share a name. */
export function restoredClientValue(text: string, id: string): ClientFieldValue {
  return { text, picked: id ? { id, name: text } : null }
}

const COLUMNS = 'id, name, company_name, phone, email, address'
const LIMIT = 200
const SHOWN = 6
const RECENT = 3
// The fade over the fields above the Save band (new.css). The list ends
// above it, so no row is half hidden or covered by the band.
const BAND_FADE = 16
// Less room than this under the field, and the page moves up to make it,
// so the list is never a sliver.
const LIST_ROOM = 136
// How near the top of what shows the field may go when the page moves up:
// clear of the app's header, as the create forms keep their fields
// (scroll-margin-block in new.css).
const FIELD_TOP = 96
const SEARCH_COLUMNS = ['name', 'company_name', 'email', 'phone']
const SEARCH_LIMIT = 25
const SEARCH_DELAY_MS = 250

function clientRows(userId: string, orgScope: string | null) {
  const q = supabase.from('fh_clients').select(COLUMNS)
  return orgScope ? q.eq('org_id', orgScope) : q.eq('user_id', userId)
}

function norm(s: string | null | undefined) {
  return (s || '').trim().toLowerCase()
}

/**
 * The line under a client's name in the list: company, phone or email, and
 * address. A phone number is kept whole on its line, never (615) on one
 * line and 555-0142 on the next (forms-18).
 */
function subParts(c: ClientPick): { text: string; whole: boolean }[] {
  const phone = formatPhone(c.phone)
  return [
    { text: c.company_name || '', whole: false },
    phone ? { text: phone, whole: true } : { text: c.email || '', whole: false },
    { text: c.address || '', whole: false }
  ].filter((part) => part.text)
}

/** The clients whose name, company, phone or email contain the typed text. */
export function matchClients(rows: ClientPick[], typed: string, limit = SHOWN): ClientPick[] {
  const t = norm(typed)
  if (!t) return []
  const starts: ClientPick[] = []
  const contains: ClientPick[] = []
  for (const r of rows) {
    const name = norm(r.name)
    if (name.startsWith(t)) starts.push(r)
    else if (name.includes(t) || norm(r.company_name).includes(t) || norm(r.email).includes(t) || norm(r.phone).includes(t) || phoneMatches(r.phone, t)) contains.push(r)
  }
  return [...starts, ...contains].slice(0, limit)
}

/** True when the typed text is the exact name of one of the rows. */
export function exactClient(rows: ClientPick[], typed: string): ClientPick | null {
  const t = norm(typed)
  if (!t) return null
  return rows.find((r) => norm(r.name) === t) ?? null
}

/**
 * The client a create screen saves against: the picked client, else the
 * client whose name, phone or email already matches what was typed, else a
 * new fh_clients row from the typed name (D59). Null when there is no name.
 */
export async function resolveClientId(
  value: ClientFieldValue,
  ids: { userId: string; orgId: string | null },
  extra: { phone?: string | null; email?: string | null; address?: string | null; company?: string | null } = {}
): Promise<ClientPick | null> {
  const name = value.text.trim()
  if (!name) return null
  const id = value.picked?.id || await findOrCreateClient(ids.userId, {
    name,
    phone: extra.phone?.trim() || null,
    email: extra.email?.trim() || null,
    address: extra.address?.trim() || null,
    company: extra.company?.trim() || null
  }, ids.orgId)
  if (!id) throw new Error('Could not save the customer. Check your connection and try again.')
  // Matching a typed name returns an existing id, not the existing contact
  // details. Read that row before copying it to a job. The same read checks
  // that a restored selection still belongs to this workspace and is visible.
  const { data, error } = await clientRows(ids.userId, ids.orgId).eq('id', id).maybeSingle()
  if (error) throw new Error('Could not load this customer. Check your connection and try again.')
  if (!data) throw new Error('This customer no longer belongs to this workspace or cannot be accessed. Choose a customer again.')
  return data as ClientPick
}

/**
 * The clients anywhere in the book whose name, company, email or phone
 * contain the typed text, plus an exact name match. Throws when the read fails.
 */
export async function searchClientRows(userId: string, orgScope: string | null, typed: string): Promise<ClientPick[]> {
  const t = typed.trim()
  if (!t) return []
  const [matches, exact] = await Promise.all([
    clientRows(userId, orgScope).or(ilikeAnyOf(SEARCH_COLUMNS, t))
      .order('last_activity_at', { ascending: false, nullsFirst: false }).limit(SEARCH_LIMIT),
    clientRows(userId, orgScope).ilike('name', escapeLikeText(t)).limit(5)
  ])
  if (matches.error || exact.error) throw new Error('Customer search failed')
  const exactRows = ((exact.data || []) as ClientPick[]).filter((r) => norm(r.name) === norm(t))
  return [...exactRows, ...((matches.data || []) as ClientPick[])]
}

function mergeRows(a: ClientPick[], b: ClientPick[]): ClientPick[] {
  const seen = new Set<string>()
  const out: ClientPick[] = []
  for (const r of [...a, ...b]) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    out.push(r)
  }
  return out
}

/** Reads one client by id, for a screen opened with ?client=. */
export async function fetchClientPick(id: string): Promise<ClientPick | null> {
  const { data, error } = await supabase.from('fh_clients').select(COLUMNS).eq('id', id).maybeSingle()
  if (error || !data) return null
  return data as ClientPick
}

type Props = {
  userId: string | undefined
  value: ClientFieldValue
  onChange: (next: ClientFieldValue) => void
  /** The label above the field: "Customer" on most screens, "Name" on a lead. */
  label?: string
  placeholder?: string
  error?: string
  autoFocus?: boolean
  /** The form cannot save without it: Field says Required beside the label and marks the input. */
  required?: boolean
  /** Called with the picked client, so a screen can fill its own fields from it. */
  onPick?: (client: ClientPick) => void
  /** Told whether matching clients are listed under the field. */
  onListed?: (listed: boolean) => void
  /** List the recent customers before anything is typed. On by default. */
  recent?: boolean
}

export default function ClientField({ userId, value, onChange, label = 'Customer', placeholder = 'Type a name', error, autoFocus, required, onPick, onListed, recent: listRecent = true }: Props) {
  const orgScope = useOrgScope(userId)
  const scope = JSON.stringify([userId, orgScope === undefined ? 'unresolved' : orgScope])
  const [read, setRead] = useState<{ scope: string; retry: number; rows: ClientPick[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const current = read?.scope === scope && read.retry === retry ? read : null
  const rows = current?.rows
  const [activeIndex, setActiveIndex] = useState(-1)
  const [dismissed, setDismissed] = useState(false)
  // The recent clients show while the field has focus and nothing is
  // typed, until focus or a press goes somewhere else on the page.
  const [browsing, setBrowsing] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState<{ scope: string; retry: number; term: string; rows: ClientPick[]; failed: boolean } | null>(null)
  const listId = useId()

  // The client the screen itself put in the field (a quote opened from a
  // client's page), as against one the person typed or picked, or one a
  // draft brought back. Discard on the create screen returns to it, or to
  // an empty field when there is none.
  const fromScreen = useRef<ClientFieldValue>({ text: '', picked: null })
  const opened = useRef(value)
  const lastSent = useRef<ClientFieldValue | null>(null)
  function send(next: ClientFieldValue) {
    lastSent.current = next
    onChange(next)
  }
  useEffect(() => {
    if (value !== opened.current && value !== lastSent.current && !isTouched()) fromScreen.current = value
  }, [value])
  const discards = useDiscards()
  const discardsSeen = useRef(discards)
  useEffect(() => {
    if (discards === discardsSeen.current) return
    discardsSeen.current = discards
    setActiveIndex(-1)
    setDismissed(false)
    send(fromScreen.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discards])

  useEffect(() => {
    if (!userId || orgScope === undefined) return
    let alive = true
    void (async () => {
      try {
        const { data, error } = await clientRows(userId, orgScope)
          .order('last_activity_at', { ascending: false, nullsFirst: false }).limit(LIMIT)
        if (alive) setRead({ scope, retry, rows: (data || []) as ClientPick[], failed: !!error })
      } catch {
        if (alive) setRead({ scope, retry, rows: [], failed: true })
      }
    })()
    return () => { alive = false }
  }, [userId, orgScope, scope, retry])

  const typed = value.text
  const term = typed.trim()
  // Search the whole book once typing pauses; the recent rows answer at once.
  useEffect(() => {
    if (!userId || orgScope === undefined || value.picked || !term) return
    let alive = true
    const timer = setTimeout(() => {
      void searchClientRows(userId, orgScope, term).then(
        (found) => { if (alive) setSearch({ scope, retry, term, rows: found, failed: false }) },
        () => { if (alive) setSearch({ scope, retry, term, rows: [], failed: true }) }
      )
    }, SEARCH_DELAY_MS)
    return () => { alive = false; clearTimeout(timer) }
  }, [userId, orgScope, scope, retry, term, value.picked])
  const searched = search && search.scope === scope && search.retry === retry && search.term === term ? search : null
  const known = useMemo(() => mergeRows(searched?.rows || [], rows || []), [searched, rows])
  const typedMatches = useMemo(() => (value.picked ? [] : matchClients(known, typed)), [known, typed, value.picked])
  const exact = useMemo(() => (value.picked ? null : exactClient(known, typed)), [known, typed, value.picked])
  const isNew = !value.picked && typed.trim() !== '' && !exact
  const recent = listRecent && !value.picked && !term && browsing
  const matches = recent ? (rows || []).slice(0, RECENT) : typedMatches
  const showList = matches.length > 0 && !dismissed
  const listRef = useRef<HTMLUListElement>(null)
  const room = useListRoom(showList, listRef, boxRef)
  const activeClient = showList ? matches[activeIndex] : undefined
  // The list scrolls inside itself, so the customer the arrow keys mark is
  // brought into it, never left out of sight under its edge. Only the list
  // moves; the page moves too only when the list itself is out of view.
  const activeId = activeClient ? `${listId}-${activeClient.id}` : null
  useEffect(() => {
    const list = listRef.current
    const option = activeId ? document.getElementById(activeId) : null
    if (!list || !option) return
    const at = option.getBoundingClientRect()
    const top = list.getBoundingClientRect().top + list.clientTop
    const bottom = top + list.clientHeight
    if (at.top < top) list.scrollTop -= top - at.top
    else if (at.bottom > bottom) list.scrollTop += at.bottom - bottom
    const shown = option.getBoundingClientRect()
    const vv = window.visualViewport
    const viewTop = vv?.offsetTop ?? 0
    if (shown.top < viewTop || shown.bottom > viewTop + (vv?.height ?? window.innerHeight)) option.scrollIntoView({ block: 'nearest' })
  }, [activeId, room])
  const listedRef = useRef(onListed)
  listedRef.current = onListed
  useEffect(() => { listedRef.current?.(showList) }, [showList])

  // The list goes once a press elsewhere has landed, or another field takes
  // focus. Not as the press starts: the form would shrink under it and the
  // press could miss the button it was meant for, Save included.
  useEffect(() => {
    if (!browsing) return
    function elsewhere(e: Event) {
      const target = e.target
      if (!(target instanceof Element) || boxRef.current?.contains(target)) return
      if (e.type === 'focusin' && !target.matches('input, textarea, select')) return
      setBrowsing(false)
    }
    document.addEventListener('focusin', elsewhere)
    document.addEventListener('click', elsewhere)
    return () => {
      document.removeEventListener('focusin', elsewhere)
      document.removeEventListener('click', elsewhere)
    }
  }, [browsing])

  function pick(c: ClientPick) {
    setActiveIndex(-1)
    setBrowsing(false)
    send({ text: c.name, picked: c })
    onPick?.(c)
  }

  // Typing again after a pick clears it, so "Saves to" is the one sign
  // of a picked client and the field stays one control.
  const helper = value.picked
    ? `Saves to ${value.picked.name}.`
    : isNew && !showList
      ? 'Checks for an existing customer when saving. Adds a customer only if no match exists.'
      : isNew && showList
        ? 'Pick a matching customer below, or keep typing. Existing customers are checked when saving.'
        : undefined

  return (
    <div className="fhnew-client" ref={boxRef}>
      <Field
        ref={inputRef}
        label={label}
        required={required}
        value={typed}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="words"
        autoFocus={autoFocus}
        error={error}
        helper={helper}
        role="combobox"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeClient ? `${listId}-${activeClient.id}` : undefined}
        onFocus={() => { setDismissed(false); setBrowsing(true) }}
        onClick={() => { setDismissed(false); setBrowsing(true) }}
        onChange={(e) => {
          setDismissed(false)
          setActiveIndex(-1)
          send({ text: e.target.value, picked: null })
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!matches.length) return
            e.preventDefault()
            setDismissed(false)
            setActiveIndex(index => e.key === 'ArrowDown'
              ? (index + 1) % matches.length
              : (index <= 0 ? matches.length - 1 : index - 1))
          } else if (e.key === 'Escape' && showList) {
            e.preventDefault()
            setDismissed(true)
            setActiveIndex(-1)
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && showList && (term || activeClient)) {
            // Return or Enter never saves a name that is still being typed
            // while matches are showing, on a phone or a desk keyboard: it
            // picks the one match, or marks the first of several so the
            // next press picks it, and a pick moves on to the next field,
            // as a tap on a match does. A new client is made from Enter
            // only when no match is on screen.
            const chosen = activeClient || exact || (matches.length === 1 ? matches[0] : null)
            e.preventDefault()
            if (chosen) {
              const next = fieldAfter(e.currentTarget)
              pick(chosen)
              next?.focus()
            } else {
              setActiveIndex(0)
            }
          }
        }}
      />
      {/* Said only when nothing is listed: customers that did load (the
          recent ones, with no signal for the search of older ones) are
          what the person needs, not a failure above them (states-x3). */}
      {(current?.failed || searched?.failed) && !showList && (
        <DataErrorState
          compact
          className="fhnew-client__error"
          title="Couldn't load customer suggestions"
          message="Type the name. It is checked against your customers when you save."
          onRetry={() => {
            inputRef.current?.focus({ preventScroll: true })
            setRetry(attempt => attempt + 1)
          }}
        />
      )}
      {showList && (
        <ul ref={listRef} id={listId} className="fhnew-client__list" role="listbox" aria-label={recent ? 'Recent customers' : 'Matching customers'}
          style={room != null ? { maxHeight: room } : undefined}>
          {matches.map((c, index) => (
            <li key={c.id} className="fhnew-client__item" role="presentation">
              <button id={`${listId}-${c.id}`} type="button" role="option" tabIndex={-1} aria-selected={activeIndex === index} className="fhnew-client__pick" onClick={() => {
                const next = inputRef.current ? fieldAfter(inputRef.current) : null
                pick(c)
                next?.focus()
              }}>
                <span className="fhnew-client__name">{c.name}</span>
                {(c.company_name || c.phone || c.email || c.address) && (
                  <span className="fhnew-client__sub">{subParts(c).map((part, i) => (
                    <Fragment key={i}>{i > 0 && ' · '}<span className={part.whole ? 'fhnew-client__whole' : undefined}>{part.text}</span></Fragment>
                  ))}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * The height the list may take: from its top to the top of the form's Save
 * band, less the band's fade, so no row sits behind the band where a press
 * would land on Save (forms-r1). Measured again as the page scrolls and as
 * a phone keyboard opens or closes and moves the band. With too little room
 * under the field, the page moves up once to make some, as far as the field
 * itself can go up. Null when there is no band to keep clear of.
 */
function useListRoom(shown: boolean, listRef: RefObject<HTMLUListElement | null>, boxRef: RefObject<HTMLDivElement | null>): number | null {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!shown) { setRoom(null); return }
    const list = listRef.current
    const box = boxRef.current
    const band = box?.closest('form')?.querySelector<HTMLElement>('.fhnew-save, .fhedit-save')
    if (!list || !box || !band) return
    let frame = 0
    let moved = false
    const measure = () => {
      const space = Math.floor(band.getBoundingClientRect().top - list.getBoundingClientRect().top - BAND_FADE)
      if (space < LIST_ROOM && !moved) {
        // The field's label stays in view, clear of the app's header.
        const top = (window.visualViewport?.offsetTop ?? 0) + FIELD_TOP
        const by = Math.min(LIST_ROOM - space, Math.floor(box.getBoundingClientRect().top - top))
        if (by > 0) {
          moved = true
          window.scrollBy({ top: by, behavior: 'instant' })
          frame = requestAnimationFrame(measure)
          return
        }
      }
      setRoom(Math.max(space, 0))
    }
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
    measure()
    const vv = window.visualViewport
    // The band is lifted onto a keyboard, or set down again, by a change
    // to its own style once the screen has drawn the keyboard's height.
    const lifted = new MutationObserver(later)
    lifted.observe(band, { attributes: true, attributeFilter: ['style', 'class'] })
    window.addEventListener('scroll', later, { passive: true })
    window.addEventListener('resize', later)
    vv?.addEventListener('resize', later)
    vv?.addEventListener('scroll', later)
    return () => {
      cancelAnimationFrame(frame)
      lifted.disconnect()
      window.removeEventListener('scroll', later)
      window.removeEventListener('resize', later)
      vv?.removeEventListener('resize', later)
      vv?.removeEventListener('scroll', later)
    }
  }, [shown, listRef, boxRef])
  return room
}
