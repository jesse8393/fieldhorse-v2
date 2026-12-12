import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, Icon } from '../../components/fh/index.ts'
import { todayYmd } from '../../lib/dates.ts'
import { scheduleWeekPath, stopTime, type TodayView } from '../../lib/todayView.ts'

// Only show real upcoming work. Local noon keeps each date inside its
// own calendar day even across a daylight saving change.
export default function OpenDay({ view, now, mayPlan }: { view: TodayView; now: Date; mayPlan: boolean }) {
  if (!view.planWeek || view.evening || view.day.length) return null
  const first = view.tomorrow[0]
  const time = stopTime(first?.startAt)
  const days = Array.from({ length: 5 }, (_, n) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12))
  return (
    <section className="fht-open-day fh-onyx-scope" aria-labelledby="fht-clear">
      <h2 id="fht-clear">Nothing scheduled today</h2>
      {first && (
        <Link to={'/schedule?d=' + todayYmd(days[1])} className="fht-open-day__tomorrow">
          <span>Tomorrow{time && ' at ' + time.time + ' ' + time.suffix} · {first.title || first.clientName || 'Site visit'}</span>
          <Icon icon={ArrowUpRight} size={18} />
        </Link>
      )}
      <nav aria-label="Next five days">
        {days.map((day, index) => (
          <Link key={todayYmd(day)} to={'/schedule?d=' + todayYmd(day)}
            aria-current={index === 0 ? 'date' : undefined}
            aria-label={'Open schedule for ' + day.toLocaleDateString('en-US', { dateStyle: 'full' })}>
            <span>{day.toLocaleDateString('en-US', { weekday: 'short' })}</span>
            <strong>{day.getDate()}</strong>
          </Link>
        ))}
      </nav>
      <div className="fht-open-day__actions">
        <Button variant="primary" to={scheduleWeekPath()} trailingIcon={ArrowRight}>Plan the week</Button>
        {mayPlan && <Button variant="secondary" to="/schedule/new">Add visit</Button>}
      </div>
    </section>
  )
}
