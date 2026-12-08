import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import type { To } from 'react-router-dom'
import { cx } from './cx.ts'
import { stepTo } from './selection.ts'

// Tabs (the one look kit, craft-phone-8): the underline bar for the views
// of one list or one record, such as Jobs, Quotes and Closed, or a job's
// Overview, Visits and Money. The other way to choose is Segmented, for
// two to four modes or sorts. Nothing else draws a chosen option.
//
// The words are the label step (14 / 600), the chosen tab's in ink with a
// 2 px copper underline under its words, the others in the second ink.
// The bar draws the page gutter itself, so the first tab's words start on
// the page's left edge, and a hairline runs under it edge to edge. Inside
// a padded column pass flush. Each tab is at least 44 by 44.
//
// Two kinds:
//  * buttons (no `to`): a tablist. Left and Right move the choice round
//    the ends, Home and End go to the first and the last, and the chosen
//    tab is the bar's one stop for the Tab key. With panelId, every tab
//    names that panel and gets an id (tabId) for the panel to be labelled
//    by: <div role="tabpanel" id={panelId} aria-labelledby={tabId(panelId, value)}>.
//  * links (every item has `to`): a nav of links, the current one marked
//    aria-current="page", for views that are routes of their own.

export type TabItem = {
  id: string
  label: string
  /** A count after the words, such as how many jobs the view holds. */
  count?: number
  /** A route: the tabs are links, the current one is the value. */
  to?: To
}

export type TabsProps = {
  /** What the tabs choose between, for a screen reader: "Jobs views". */
  label: string
  items: TabItem[]
  /** The id of the chosen tab. */
  value: string
  /** The id of the tab chosen by a tap or a key. Buttons only. */
  onChange?: (id: string) => void
  /** The panel the tabs show. Buttons only. */
  panelId?: string
  /** No gutter of its own, inside a padded column. */
  flush?: boolean
  className?: string
}

/** The id Tabs gives a tab that shows panelId. */
export function tabId(panelId: string, id: string): string {
  return `${panelId}-tab-${id}`
}

function Words({ item }: { item: TabItem }) {
  return (
    <span className="fhc-tab__label">
      {item.label}
      {item.count != null && <span className="fhc-tab__count">{item.count}</span>}
    </span>
  )
}

export default function Tabs({ label, items, value, onChange, panelId, flush = false, className }: TabsProps) {
  const list = useRef<HTMLDivElement>(null)
  const classes = cx('fhc-tabs', flush && 'fhc-tabs--flush', className)

  if (items.length > 0 && items.every((item) => item.to !== undefined)) {
    return (
      <nav className={classes} aria-label={label}>
        <div className="fhc-tabs__list">
          {items.map((item) => (
            <Link key={item.id} to={item.to!} className="fhc-tab" aria-current={item.id === value ? 'page' : undefined}>
              <Words item={item} />
            </Link>
          ))}
        </div>
      </nav>
    )
  }

  const chosen = Math.max(0, items.findIndex((item) => item.id === value))

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = stepTo(event.key, chosen, items.length)
    if (next === null) return
    event.preventDefault()
    onChange?.(items[next].id)
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <div className={classes}>
      <div ref={list} className="fhc-tabs__list" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {items.map((item, index) => {
          const selected = index === chosen
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={panelId ? tabId(panelId, item.id) : undefined}
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              className="fhc-tab"
              onClick={() => onChange?.(item.id)}
            >
              <Words item={item} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
