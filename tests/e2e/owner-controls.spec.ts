import { expect, test } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

test('job forecast survives reload without changing billing', async ({ context, page }) => {
  await signIn(context)
  const writes: string[] = []
  page.on('request', request => {
    if (request.method() !== 'GET' && /\/rest\/v1\/fh_(payments|invoices|contacts|expenses)\b/.test(request.url())) writes.push(request.method())
  })
  await page.goto('/jobs/c-job1?tab=financials')
  const forecast = page.getByRole('region', { name: 'Profit forecast' })
  await forecast.getByRole('button', { name: 'Estimate' }).click()
  await forecast.getByLabel(/Total job cost budget/).fill('23500')
  await forecast.getByLabel(/Costs so far/).fill('19500')
  await forecast.getByLabel(/Labor/).fill('2500')
  await forecast.getByLabel(/Materials/).fill('2000')
  await expect(forecast).toContainText('$500.00 over budget')
  await expect(forecast).toContainText('$9,100.00')
  await nothingRunsOffTheSide(page, 'cost forecast editor')
  await forecast.getByRole('button', { name: 'Save forecast' }).click()
  await page.reload()
  await expect(forecast).toContainText('$9,100.00')
  await expect(forecast).toContainText('27.5%')
  expect(writes).toEqual([])
})

test('rate card items require review after editing quantities or pricing', async ({ context, page }) => {
  await signIn(context)
  await page.goto('/bid')
  await page.getByRole('button', { name: 'Concrete', exact: true }).click()
  await page.getByRole('button', { name: 'Build from rate card' }).click()
  const send = page.getByRole('button', { name: /Push to quote/ })
  await expect(send).toBeDisabled()
  await page.getByLabel('Quantity', { exact: true }).fill('100')
  await page.getByLabel('Low unit cost').fill('10')
  await page.getByLabel('High unit cost').fill('15')
  await page.getByRole('button', { name: 'Update price' }).click()
  await page.getByLabel('Price from').selectOption('high')
  await expect(page.locator('.fh-cost-check')).toContainText('25.0%')
  await page.getByRole('checkbox', { name: 'I checked these items' }).check()
  await expect(send).toBeEnabled()
  await page.getByLabel('Price from').selectOption('midpoint')
  await expect(send).toBeDisabled()
  await nothingRunsOffTheSide(page, 'quote cost review')
})
