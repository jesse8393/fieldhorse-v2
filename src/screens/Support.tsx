// src/screens/Support.tsx, public support page.
// Reachable logged out at /support. It is the App Store support URL, so it
// says how to reach a person, how to delete an account and where the
// policies are.
import { Link } from 'react-router-dom'
import LegalLayout, { H2, P, UL } from './LegalLayout.tsx'

const SUPPORT = 'support@fieldhorse.io'
const link = { color: 'var(--v3-primary-text)' }

export default function Support() {
  return (
    <LegalLayout title="Support" updated="November 30, 2026">
      <P>
        Need a hand with Fieldhorse? Email <a href={`mailto:${SUPPORT}`} style={link}>{SUPPORT}</a> and
        a person will answer, usually within one business day. Tell us what you
        were doing and what you saw, and add a screenshot if you can.
      </P>

      <H2>Common questions</H2>
      <UL items={[
        'Signing in: use the email and password you made your workspace with. Forgot password on the sign in screen sends a reset link.',
        'Notifications: owners and admins open Settings, Preferences, then Notifications, and allow them when the phone asks. You can turn them off there or in your phone\'s settings.',
        'Photos and the camera: allow camera and photo access when your phone asks. You can change it later in your phone\'s settings under Fieldhorse.',
        'Sharing a PDF: Share the PDF on a quote, or PDF on an invoice, opens your phone\'s share sheet, so you can save it to Files, email it or print it.',
        'Joining a team: open the invite link your company sent you and sign in or create your account.'
      ]} />

      <H2>Deleting your account</H2>
      <P>
        Tap your initials at the top of the screen, then Delete my account, and
        type DELETE to confirm. Owners and admins also find it in Settings,
        Account. You can also email us and we will delete it for you.
      </P>

      <H2>Policies</H2>
      <P>
        Read our <Link to="/privacy" style={link}>privacy policy</Link> and
        our <Link to="/terms" style={link}>terms of service</Link>.
      </P>
    </LegalLayout>
  )
}
