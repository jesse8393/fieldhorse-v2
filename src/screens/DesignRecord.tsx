import { Chip, PageHeader, Row, SectionHead } from '../components/fh/index.ts'

// Development only (/design/record, registered in App.tsx under
// import.meta.env.DEV, inside the app shell). A record screen drawn on
// PageHeader with invented data, long enough to scroll, so the shell's app
// bar can be checked on a pushed screen: Back in the bar on a phone, and
// the title in the bar once the large title has scrolled under it
// (native-feel-10).

const VISITS = [
  'Forms and rebar',
  'Pour slab, crew A',
  'Strip forms',
  'Saw cut joints',
  'Seal and cure',
  'Final walk',
  'Haul off',
  'Punch list'
]

export default function DesignRecord() {
  return (
    <div className="v3-screen">
      <PageHeader
        back="/jobs"
        backLabel="Back to jobs"
        title="Whitcomb garage slab"
        status={<><Chip tone="success" label="On site" /><span>Pour Friday at 7</span></>}
      />
      <div style={{ padding: '0 var(--fh-page-gutter) 48px' }}>
        <SectionHead title="Visits" />
        {VISITS.map((name, i) => (
          <Row key={name} to="/design/record" title={name} subline={`Day ${i + 1}, 7 am to 3 pm`} next="Scheduled" />
        ))}
        <SectionHead title="Money" />
        {[12_375, 4_200, 980, 15_000].map((amount, i) => (
          <Row key={amount} title={`Invoice ${i + 1}`} subline="Sent Oct 12" money={amount} />
        ))}
      </div>
    </div>
  )
}
