import { parseDateOnly, timeOfDay, todayYmd } from './dates.ts'
import { assessTrade } from './forecastAssessment.ts'
import { moneyCents } from './format.ts'
import type { HomeTodayOnSite, HomeWaitingQuote } from './homeDashboard.ts'
import { recordRoute } from './records.ts'
import type { TodayView } from './todayView.ts'

export type BriefInput = {
  view: Pick<TodayView, 'day' | 'tomorrow' | 'waiting' | 'seeAll'>
  quotes?: HomeWaitingQuote[]
  now: Date
  forecast?: unknown
  services?: string[] | null
  teamSize?: number | null
}

type Prompt = {
  kind: 'weather' | 'prep' | 'quote'
  title: string
  detail: string
  path: string
}

const HOUR = 3_600_000
const editVisit = (visit: HomeTodayOnSite) => `/schedule/${encodeURIComponent(visit.id)}/edit`

// Open Meteo hours belong to the pinned location. Compare in that zone,
// but show the same local clock as the visit list on this device.
function forecastClock(zone: unknown) {
  if (typeof zone !== 'string') return (at: Date) => ({
    key: todayYmd(at) + 'T' + String(at.getHours()).padStart(2, '0'), minute: at.getMinutes()
  })
  try {
    const clock = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    })
    return (at: Date) => {
      const parts = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, value]))
      return { key: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}`, minute: Number(parts.minute) }
    }
  } catch {
    return null
  }
}

function weatherPrompt(visits: HomeTodayOnSite[], { forecast, services, now }: BriefInput): Prompt | null {
  const { hourly, timezone } = (forecast ?? {}) as { hourly?: Record<string, unknown>; timezone?: unknown }
  if (!hourly || !Array.isArray(hourly.time) || !visits.length) return null
  const clock = forecastClock(timezone)
  if (!clock) return null
  const hours = new Map<string, number>()
  hourly.time.forEach((time, index) => {
    if (typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00$/.test(time)) hours.set(time.slice(0, 13), index)
  })
  const trades = (services?.length ? services : ['gc']).filter(s => typeof s === 'string').map(s => s.trim().toLowerCase())
  const horizon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2).getTime()
  let caution: Prompt | null = null
  for (const visit of visits) {
    const start = Date.parse(visit.startAt ?? '')
    // A visit without a duration only counts in its starting hour.
    const end = visit.endAt ? Date.parse(visit.endAt) : start + 1
    const from = Math.max(start, now.getTime())
    const until = Math.min(end, horizon)
    let ms = from
    while (ms < until) {
      const at = new Date(ms)
      const { key, minute } = clock(at)
      ms += HOUR - minute * 60_000 - ms % 60_000
      const index = hours.get(key)
      if (index === undefined) continue
      const read = (key: string) => {
        const values = hourly[key]
        return Array.isArray(values) ? values[index] : undefined
      }
      const snapshot = {
        temperature_2m: read('temperature_2m'), precipitation: read('precipitation'),
        wind_speed_10m: read('wind_speed_10m'), relative_humidity_2m: read('relative_humidity_2m')
      }
      const risks = trades.map(trade => ({ trade, ...assessTrade(trade, snapshot) }))
      const cause = risks.find(row => row.status === 'stop') ?? risks.find(row => row.status === 'warn')
      if (!cause) continue
      const day = todayYmd(at) === todayYmd(now) ? 'Today' : 'Tomorrow'
      const trade = cause.trade === 'gc' ? '' : cause.trade + ' · '
      const prompt: Prompt = {
        kind: 'weather',
        title: `Weather check for ${visit.clientName || visit.title}`,
        detail: `${day} at ${timeOfDay(at)} · ${trade}${cause.reasons[0]}`,
        path: editVisit(visit)
      }
      if (cause.status === 'stop') return prompt
      caution ??= prompt
    }
  }
  return caution
}

// One optional check in before the existing seven day follow up. Never
// repeat a quote already surfaced in Today or booked for a visit.
function quotePrompt({ quotes, view, now }: BriefInput): Prompt | null {
  const shown = new Set(view.waiting.map(q => q.id))
  for (const action of view.seeAll) if (action.recordKind === 'quote') shown.add(action.recordId)
  for (const visit of [...view.day, ...view.tomorrow]) if (visit.quoteId) shown.add(visit.quoteId)
  const dayNumber = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / (24 * HOUR)
  const today = dayNumber(now)
  const age = (q: HomeWaitingQuote) => {
    const sent = parseDateOnly(q.sentAt)
    return sent ? today - dayNumber(sent) : Number.NaN
  }
  const quote = quotes?.filter(q => q.id?.trim() && q.viewed && !shown.has(q.id) && age(q) >= 3 && age(q) < 7)
    .sort((a, b) => age(b) - age(a))[0]
  if (!quote) return null
  const amount = Number.isFinite(quote.amount) && quote.amount > 0 ? moneyCents(quote.amount) + ' · ' : ''
  return {
    kind: 'quote',
    title: `Check in with ${quote.clientName?.trim() || 'your customer'}`,
    detail: `${amount}Quote opened · Sent ${age(quote)} days ago`,
    path: recordRoute('quote', encodeURIComponent(quote.id))
  }
}

/** At most one scheduling decision and one sales suggestion. */
export function todayBrief(input: BriefInput): Prompt[] {
  const { view, teamSize } = input
  const jobs = [...view.day, ...view.tomorrow].filter(v => v.id?.trim() && v.contactId?.trim() && v.stage === 'job' && (v.clientName?.trim() || v.title?.trim()))
  let plan = weatherPrompt(jobs, input)
  const first = jobs.find(v => view.tomorrow.includes(v) && timeOfDay(v.startAt))
  if (!plan && first) {
    plan = {
      kind: 'prep',
      title: teamSize && teamSize > 1 ? 'Confirm crew and materials' : 'Check job materials',
      detail: `Tomorrow at ${timeOfDay(first.startAt)} · ${first.clientName || first.title}`,
      path: editVisit(first)
    }
  }
  return [plan, quotePrompt(input)].filter((row): row is Prompt => row !== null)
}
