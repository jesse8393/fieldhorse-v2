import { expect, test } from '@playwright/test'
import { renderQuoteHtml } from '../../netlify/functions/send-quote.js'
import { renderInviteHtml } from '../../netlify/functions/partner-invite.js'
import { renderTeamInviteHtml } from '../../netlify/functions/org-invite-create.js'
import { renderInvoiceHtml } from '../../netlify/functions/send-invoice.js'
import { renderCertificateHtml } from '../../netlify/functions/send-certificate.js'
import { renderMessageHtml } from '../../netlify/functions/send-message.js'
import { renderStatementHtml } from '../../netlify/functions/send-statement.js'
import { contrastOf } from './helpers/contrast.ts'

// Every email the app sends, built by the function's own renderer and
// opened at phone widths: it must fit the screen with no sideways scroll
// (first-impression-24). The partner invite was a fixed 560 px table with
// no viewport head, 592 px wide on a 390 px phone. Set UX_EMAIL_SHOTS=1 to
// keep a screenshot of each at 320, 390 and 700 px in the test output.

const company = 'Oak and Stone Builders'
const link = 'https://app.example.test/p/9f2c1e7ab04d4c6f8a1b2c3d4e5f6a7b'
const emails: Record<string, string> = {
  quote: renderQuoteHtml({
    greeting: 'Hi Dana,', customMessage: '', jobTitle: 'Deck rebuild', approveUrl: link,
    senderLine: company, totalLabel: '$20,458.00', validUntil: 'December 28', phone: '(512) 555-0142'
  }),
  'partner invite': renderInviteHtml({
    senderLine: company, jobName: 'Deck rebuild', inviteUrl: 'https://app.example.test/partner-invite/4b7e0c9d2a1f4e6b8c3d5a7f9e1b2c4d4b7e0c9d2a1f4e6b',
    companyName: company, partnerName: 'Riley', partnerRole: 'Estimator'
  }),
  'team invite': renderTeamInviteHtml({ orgName: company, role: 'foreman', acceptUrl: 'https://app.example.test/invite/4b7e0c9d2a1f4e6b8c3d5a7f9e1b2c4d' }),
  invoice: renderInvoiceHtml({
    greeting: 'Hi Dana,', customMessage: '', jobTitle: 'Deck rebuild', descriptionText: '', amountLabel: '$10,229.00',
    senderLine: company, companyName: company, payLink: 'https://pay.example.test/oakstone', payInstructions: ''
  }),
  certificate: renderCertificateHtml({ greeting: 'Hi Dana,', customMessage: '', jobLabel: 'Deck rebuild', senderLine: company, companyName: company }),
  message: renderMessageHtml({ body: 'The crew starts Monday at 7.\n\nPlease leave the side gate open.', senderLine: company, companyName: company }),
  statement: renderStatementHtml({ greeting: 'Hi Dana,', clientLabel: 'Dana Whitfield', amountLabel: '$15,229.00', senderLine: company, payLink: '', payInstructions: '' })
}

for (const [name, html] of Object.entries(emails)) {
  test(`the ${name} email fits a phone screen`, async ({ page }, testInfo) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await page.setContent(html, { waitUntil: 'load' })
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(scrollWidth, `${name} at ${width} px`).toBeLessThanOrEqual(width)
    }
    if (process.env.UX_EMAIL_SHOTS) {
      for (const width of [320, 390, 700]) {
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await page.setViewportSize({ width, height: 800 })
          await page.setContent(html, { waitUntil: 'load' })
          await page.screenshot({ path: testInfo.outputPath(`${name.replace(/ /g, '-')}-${width}-${colorScheme}.png`), fullPage: true })
        }
      }
    }
  })
}

// Every word in every email reads at 4.5 to 1 or better against what is
// behind it. The partner invite printed the job name in its heading and
// the partner's role in gold on cream, 2.3 to 1.
for (const [name, html] of Object.entries(emails)) {
  test(`the ${name} email text meets 4.5 to 1 contrast`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.setContent(html, { waitUntil: 'load' })
    const count = await page.evaluate(() => {
      let n = 0
      for (const el of Array.from(document.body.querySelectorAll('*'))) {
        if (Array.from(el.childNodes).some((c) => c.nodeType === Node.TEXT_NODE && c.textContent!.trim())) el.setAttribute('data-text', String(n++))
      }
      return n
    })
    expect(count).toBeGreaterThanOrEqual(3)
    const low: string[] = []
    for (let i = 0; i < count; i++) {
      const el = page.locator(`[data-text="${i}"]`)
      const ratio = await contrastOf(el)
      if (ratio < 4.5) low.push(`${(await el.innerText()).slice(0, 40)}: ${ratio.toFixed(2)}`)
    }
    expect(low).toEqual([])
  })
}

// The quote email on a phone (first-impression-22): the total, the valid
// until date and the phone a customer can tap, each tap target at least
// 44 px tall. Since wave 2 it opens with the company (its logo, or its
// name when there is none) and names it once more in the sign off, below
// the button.
test('the quote email states the quote and is easy to act on at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.setContent(emails.quote, { waitUntil: 'load' })
  const text = await page.evaluate(() => document.body.innerText)
  expect(text).toContain('$20,458.00')
  expect(text).toContain('Valid until December 28')
  expect(text.split(company).length - 1).toBe(2)
  expect(text.trim().startsWith(company)).toBe(true)
  for (const name of ['View and approve', '(512) 555-0142']) {
    const box = await page.getByRole('link', { name, exact: true }).boundingBox()
    expect(box!.height, name).toBeGreaterThanOrEqual(44)
  }
  const button = await page.getByRole('link', { name: 'View and approve' }).boundingBox()
  const signOff = await page.getByText(`From ${company}`).boundingBox()
  expect(signOff!.y).toBeGreaterThan(button!.y)
})
