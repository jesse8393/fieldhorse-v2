import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, Camera, FileText, HardHat, Play, Wallet, type LucideIcon } from 'lucide-react'
import BrandMark from '../components/experience/BrandMark.tsx'
import { QUICK_GUIDES } from '../lib/quickGuides.ts'
import './landing.css'

// Each quick guide's own picture, so the cards do not repeat one icon.
const GUIDE_ICONS: Record<string, LucideIcon> = { job: HardHat, day: CalendarDays, update: Camera, quote: FileText, billing: Wallet }

export default function Landing() {
  return (
    <main className="fh-landing">
      <a className="fh-experience-skip" href="#landing-title">Skip to content</a>
      <header className="fh-landing-header">
        <BrandMark />
        <nav aria-label="Welcome navigation">
          <Link className="fh-landing-guide-link" to="/learn">Quick guides</Link>
          <Link className="fh-landing-secondary" to="/login">Sign in<ArrowRight size={16} aria-hidden="true" /></Link>
        </nav>
      </header>
      <section className="fh-landing-hero" aria-labelledby="landing-title">
        <div className="fh-landing-hero__copy">
          <p className="fh-landing-eyebrow">For contractors and their crews</p>
          <h1 id="landing-title" tabIndex={-1}>From first quote<br /> to final payment<span>.</span></h1>
          <p className="fh-landing-intro">Check your crew’s schedule, pull up job photos and send invoices from the field.</p>
          <div className="fh-landing-actions">
            <Link className="fh-landing-primary" to="/login?mode=signup">Create account<ArrowRight size={18} aria-hidden="true" /></Link>
            <Link className="fh-landing-text-link" to="/learn">See how it works<Play size={15} aria-hidden="true" /></Link>
          </div>
          <p className="fh-landing-note">Free during early access.</p>
        </div>
        <figure className="fh-landing-phone">
          <img src="/media/app-today-phone.webp" alt="Fieldhorse Today on a phone showing a sample garage pour at 7:30 am, directions and a request to revise a quote." width="600" height="1222" fetchPriority="high" decoding="async" />
        </figure>
      </section>
      <section className="fh-landing-workspace" aria-labelledby="landing-workspace-title">
        <div className="fh-landing-workspace__copy">
          <p className="fh-landing-eyebrow">Today</p>
          <h2 id="landing-workspace-title">Who needs a call back?</h2>
          <p>Find overdue calls and quote requests beside your schedule. Open a job to check details before you call.</p>
          <Link className="fh-landing-text-link" to="/learn?guide=day">Plan a visit<ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
        <figure className="fh-landing-product-frame">
          <picture>
            <source srcSet="/media/app-today-answers-phone.webp" media="(max-width: 699px)" width="536" height="611" />
            <img src="/media/fieldhorse-today.webp" alt="In this sample workspace, Taylor requested a quote change and Robin needs a call." width="1265" height="809" loading="lazy" decoding="async" />
          </picture>
          <figcaption>Sample workspace</figcaption>
        </figure>
      </section>
      <section className="fh-landing-guides" aria-labelledby="landing-guides-title">
        <div className="fh-landing-section-heading">
          <h2 id="landing-guides-title">Quick guides</h2>
          <p>Watch a walkthrough or follow the written steps.</p>
        </div>
        <div className="fh-landing-guide-grid">
          {QUICK_GUIDES.map(guide => {
            const Icon = GUIDE_ICONS[guide.id] ?? FileText
            return <Link className="fh-landing-guide-card" to={`/learn?guide=${guide.id}`} key={guide.id}>
              <span className="fh-landing-guide-card__top"><Icon size={21} aria-hidden="true" /></span>
              <div><h3>{guide.title}</h3><p>{guide.description}</p></div>
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          })}
        </div>
      </section>
      <footer className="fh-landing-footer">
        <BrandMark />
        <nav aria-label="Legal and help"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/support">Support</Link></nav>
      </footer>
    </main>
  )
}
