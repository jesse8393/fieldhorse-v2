// src/screens/Privacy.tsx, public privacy policy.
// Reachable logged out at /privacy. It is the App Store and Play Store
// privacy policy URL, so it must match what the code does
// (docs/app-store/privacy-labels.md lists the files behind each line).
import LegalLayout, { H2, P, UL } from './LegalLayout.tsx'

const SUPPORT = 'support@fieldhorse.io'
const link = { color: 'var(--v3-primary-text)' }

export default function Privacy() {
  return (
    <LegalLayout title="Privacy policy" updated="November 30, 2026">
      <P>
        Fieldhorse ("we", "us") provides a job and customer management tool for
        contractors, on the web and as an iPhone, iPad and Android app. This
        policy explains what we collect, how we use it, and the choices you
        have. Questions: <a href={`mailto:${SUPPORT}`} style={link}>{SUPPORT}</a>.
      </P>

      <H2>Information we collect</H2>
      <UL items={[
        'Account information: your name, email address and password. Passwords are stored hashed by our authentication provider.',
        'Business profile: company name, phone, email, website, address, license, insurance and warranty text, logo, trades and brand color you enter.',
        'Customer and job data: the customers, jobs, leads, quotes, invoices, payments, schedule events, subcontractors, notes, messages and photos you create in the app.',
        'Photos: images you take or upload to attach to a job, or to scan a lead or estimate with our AI feature.',
        'Location: only with your permission and only while you use the app. We use it to pin your jobsite for the weather forecast, and, if your company uses the time clock, to record where you clock in and out. We never track your location in the background.',
        'Dictation: when you dictate a note or a message, your device turns your speech into text (on iPhone and iPad this is Apple\'s speech recognition). Fieldhorse receives only the text.',
        'Push notifications: if you turn them on, a push token for your device, so we can send alerts such as an approved quote or a new lead. Signing out or turning them off stops them on that device.',
        'Diagnostics: when the app crashes, a short report with the screen, the app version and the error message. It holds no record names or ids.',
        'Usage data: basic logs needed to operate and secure the service.'
      ]} />

      <H2>How we use it</H2>
      <UL items={[
        'To provide the app: store and show your jobs, customers and documents across your devices and your team.',
        'To power features you start: AI estimates, AI message drafting and photo scanning send the relevant text or image to our AI provider to produce a result.',
        'To show the weather for your jobsite and the name of the place you pinned.',
        'To send the email and text messages you or your company send to customers, and alerts to you.',
        'To keep your account secure and to fix problems.'
      ]} />
      <P>We do not use your data for advertising, we do not track you across other apps or websites, and we do not sell your personal information or your customers' information.</P>

      <H2>Service providers</H2>
      <P>We share data only with vendors that help us run the app, under their own security and privacy terms:</P>
      <UL items={[
        'Supabase: database, authentication, and file storage hosting.',
        'Our web host: serves the website and runs the server functions the app calls.',
        'Anthropic (Claude): processes the text or images you submit to AI features to return a result. It does not train its models on your data.',
        'Resend: delivers the emails you send, such as quotes, invoices and invites.',
        'Twilio: delivers text messages, only if your company turns on texting.',
        'DocuSign: collects electronic signatures, only when you send a document for signature.',
        'Apple and Google, through Expo\'s push service: deliver push notifications to your device.',
        'Open‑Meteo: receives only coordinates to return a weather forecast.',
        'BigDataCloud: receives only coordinates to return the name of the place.'
      ]} />

      <H2>Data retention and deletion</H2>
      <P>
        We keep your data while your account is active. You can permanently
        delete your account at any time in the app: tap your initials at the
        top of the screen, then <strong>Delete my account</strong>. Owners and
        admins also find it in <strong>Settings, Account</strong>. If you run
        Fieldhorse alone, this erases your account and every contact, job,
        quote, invoice, payment, photo and file. If you work on a team, your
        login and personal data are erased and the records you created stay
        with the team. You may also email
        <a href={`mailto:${SUPPORT}`} style={link}> {SUPPORT}</a> to ask us to delete your account.
      </P>

      <H2>Security</H2>
      <P>
        Data is encrypted in transit. Access to your records is limited to
        your company and your role by row level security. No method of
        transmission or storage is perfectly secure, but we work to protect
        your information.
      </P>

      <H2>Children</H2>
      <P>Fieldhorse is a business tool and is not directed to children under 13.</P>

      <H2>Changes</H2>
      <P>
        We may update this policy. Material changes are shown by the
        "Last updated" date above.
      </P>
    </LegalLayout>
  )
}
