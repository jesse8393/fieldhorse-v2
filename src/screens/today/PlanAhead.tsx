import { ChevronRight, CloudSun, MessagesSquare, PackageCheck } from 'lucide-react'
import { Icon, Row } from '../../components/fh/index.ts'
import { todayBrief, type BriefInput } from '../../lib/todayBrief.ts'
import { SectionHead } from './todayParts.tsx'

const icons = { weather: CloudSun, prep: PackageCheck, quote: MessagesSquare }

export default function PlanAhead(input: BriefInput) {
  const rows = todayBrief(input)
  if (!rows.length) return null
  return (
    <section className="fht-section fht-plan" aria-labelledby="fht-plan">
      <SectionHead id="fht-plan" title="Plan ahead" />
      <ul className="fht-list">
        {rows.map(row => (
          <Row
            key={row.kind}
            as="li"
            to={row.path}
            leading={<span className="fht-decision"><Icon icon={icons[row.kind]} size={18} /></span>}
            title={row.title}
            subline={row.detail}
            next={<Icon icon={ChevronRight} size={18} />}
          />
        ))}
      </ul>
    </section>
  )
}
