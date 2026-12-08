import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './helpers/signIn.ts'
import { nothingRunsOffTheSide } from './helpers/overflow.ts'

const original = { id: 'cl-1', org_id: 'org-1', user_id: 'qa-user-1', name: 'Jeff Roy', phone: '555-0101', email: 'jeff@example.test', address: '12 Original Lane' }
const replacement = { ...original, id: 'cl-replacement', name: 'Jordan Reed', phone: '555-0182', email: 'jordan@example.test', address: '82 Replacement Lane' }
const job = {
  id: 'c-job1', org_id: 'org-1', user_id: 'qa-user-1', stage: 'job', client_id: original.id,
  name: 'Saved job contact', job_title: 'Customer link audit', amount: 33100,
  phone: '', email: '', address: 'Keep this site address', notes: '', scope_text: '', milestones: [],
  created_at: '2026-10-01T12:00:00Z', updated_at: '2026-10-31T12:00:00Z',
}

async function savedJob(context: BrowserContext) {
  let row = { ...job }
  const writes: Record<string, unknown>[] = []
  await context.route(/\/rest\/v1\/fh_contacts(?:\?|$)/, async route => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const change = request.postDataJSON()
      writes.push(change)
      row = { ...row, ...change }
    }
    return route.fulfill({ json: [row] })
  })
  return { writes }
}

async function edit(page: Page) {
  await page.goto('/jobs/c-job1?edit=1')
  const form = page.getByRole('form', { name: 'Edit job details', exact: true })
  await expect(form).toBeVisible()
  await expect(form.getByRole('heading', { name: 'Edit job details', exact: true })).toBeFocused()
  return form
}

// Edit job details is New job's form in place (forms-11): Customer is the
// same customer field, so a pick replaces the job's customer, its name and
// any empty contact details, and a job cannot be left with no customer.
test('customer replacement persists without overwriting typed job details', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: [original, replacement] } })
  const { writes } = await savedJob(context)
  await page.setViewportSize({ width: 320, height: 844 })
  let form = await edit(page)
  const input = form.getByRole('combobox', { name: 'Customer', exact: true })
  for (const width of [320, 844]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
    await nothingRunsOffTheSide(page)
  }
  await page.setViewportSize({ width: 320, height: 844 })
  await input.fill('Jordan')
  await form.getByRole('option', { name: /Jordan Reed 555-0182/ }).click()
  await expect(form.getByText('Saves to Jordan Reed.')).toBeVisible()
  await expect(form.getByLabel('Address', { exact: true })).toHaveValue(job.address)
  await expect(form.getByLabel('Phone', { exact: true })).toHaveValue('555-0182')
  await form.getByLabel('Price', { exact: true }).fill('33100.75')
  await nothingRunsOffTheSide(page)
  await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: job.job_title })).toBeFocused()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ client_id: replacement.id, name: replacement.name, phone: replacement.phone, email: replacement.email, amount: 33100.75 })
  expect(writes[0]).not.toHaveProperty('address')
  form = await edit(page)
  await expect(form.getByRole('combobox', { name: 'Customer', exact: true })).toHaveValue(replacement.name)
  await expect(form.getByText('Saves to Jordan Reed.')).toBeVisible()
  await expect(form.getByLabel('Price', { exact: true })).toHaveValue('33,100.75')
  // A job keeps a customer: clearing it is refused at the field.
  await form.getByRole('combobox', { name: 'Customer', exact: true }).fill('')
  await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(form.getByText('Enter a customer.')).toBeVisible()
  await expect(form.getByRole('combobox', { name: 'Customer', exact: true })).toBeFocused()
  expect(writes).toHaveLength(1)
  await form.getByRole('button', { name: 'Cancel edit', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: job.job_title })).toBeFocused()
})

test('keyboard customer selection wraps through the matches without losing focus', async ({ context, page }) => {
  const clients = Array.from({ length: 20 }, (_, index) => ({
    ...original, id: `keyboard-client-${index}`, name: `Customer ${String(index + 1).padStart(2, '0')}`,
    last_activity_at: new Date(Date.UTC(2026, 9, 31, 12, 0, 20 - index)).toISOString(),
  }))
  await signIn(context, { tables: { fh_clients: clients } })
  await page.setViewportSize({ width: 320, height: 480 })
  const form = await edit(page)
  const input = form.getByRole('combobox', { name: 'Customer', exact: true })
  await input.fill('Customer')
  const choices = form.getByRole('listbox', { name: 'Matching customers' })
  await expect(choices.getByRole('option')).toHaveCount(6)
  const active = choices.getByRole('option', { selected: true })
  for (const [key, name] of [['ArrowUp', 'Customer 06'], ['ArrowDown', 'Customer 01'], ['ArrowUp', 'Customer 06']]) {
    await input.press(key)
    await expect(active).toContainText(name)
    await expect(input).toBeFocused()
    // toBeVisible does not account for clipping by the scrolling list.
    await expect.poll(() => active.evaluate(option => {
      const bounds = option.getBoundingClientRect()
      const list = option.closest('.fhnew-client__list')!.getBoundingClientRect()
      const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
      return bounds.top >= list.top && bounds.bottom <= list.bottom + 1 && option.contains(hit)
    })).toBe(true)
  }
  await input.press('Enter')
  await expect(form.getByText('Saves to Customer 06.')).toBeVisible()
  await expect(form.getByLabel('Title', { exact: true })).toBeFocused()
})

test('failed client reads never masquerade as an empty customer book or make a customer', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: [original, replacement] } })
  let refuse = true
  const creates: unknown[] = []
  await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'POST') creates.push(request.postDataJSON())
    if (refuse && !url.searchParams.has('id')) return route.fulfill({ status: 403, json: { message: 'Read refused' } })
    return route.fallback()
  })
  const form = await edit(page)
  const input = form.getByRole('combobox', { name: 'Customer', exact: true })
  await input.fill('Jordan')
  // The shared error card, under the field (states-x3).
  const suggestionsFailed = form.getByRole('alert').filter({ hasText: "Couldn't load customer suggestions" })
  await expect(suggestionsFailed).toBeVisible()
  await expect(form.getByRole('listbox')).toHaveCount(0)
  // Saving cannot check the book either, so it says so and makes no customer.
  await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(form.getByRole('alert').filter({ hasText: 'Could not save the customer.' })).toBeVisible()
  expect(creates).toHaveLength(0)
  refuse = false
  await suggestionsFailed.getByRole('button', { name: 'Try again', exact: true }).press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Jordan')
  await expect(form.getByRole('option', { name: /Jordan Reed/ })).toBeVisible()
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(form.getByText('Saves to Jordan Reed.')).toBeVisible()
})

test('a delayed original client response cannot undo manual replacement', async ({ context, page }) => {
  // Empty contact fields may hydrate; existing job contact details must stay.
  await signIn(context, { tables: { fh_contacts: [job], fh_clients: [original, replacement] } })
  let held = false
  let finished = false
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('id') === `eq.${original.id}` && url.searchParams.get('select')?.includes('address')) {
      held = true
      await gate
      await route.fallback()
      finished = true
    } else await route.fallback()
  })
  const form = await edit(page)
  await expect.poll(() => held).toBe(true)
  await form.getByRole('combobox', { name: 'Customer', exact: true }).fill('Jordan')
  await form.getByRole('option', { name: /Jordan Reed/ }).click()
  release()
  await expect.poll(() => finished).toBe(true)
  await expect(form.getByText('Saves to Jordan Reed.')).toBeVisible()
  await expect(form.getByLabel('Phone', { exact: true })).toHaveValue(replacement.phone)
})

test('exact matching searches beyond recent customers before offering a new record', async ({ context, page }) => {
  const oldCustomer = { ...replacement, last_activity_at: '2020-01-01T12:00:00Z' }
  const recent = Array.from({ length: 205 }, (_, i) => ({ ...original, id: `recent-${i}`, name: `Recent customer ${i}`, last_activity_at: '2026-10-30T12:00:00Z' }))
  await signIn(context, { tables: { fh_clients: [original, ...recent, oldCustomer] } })
  // The shared fixture implements order/limit but deliberately ignores LIKE
  // filters. Model their server response here, while retaining the real
  // recent-page limit and asserting a scoped whole-book lookup was issued.
  const searches: URL[] = []
  await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, route => {
    const url = new URL(route.request().url())
    if (url.searchParams.has('or') || url.searchParams.get('name')?.startsWith('ilike.')) {
      searches.push(url)
      expect(url.searchParams.get('org_id')).toBe('eq.org-1')
      expect(url.searchParams.get('or') || url.searchParams.get('name')).toContain(replacement.name)
      return route.fulfill({ json: [oldCustomer] })
    }
    return route.fallback()
  })
  const form = await edit(page)
  const input = form.getByRole('combobox', { name: 'Customer', exact: true })
  await input.fill(replacement.name)
  await expect(form.getByRole('option', { name: /Jordan Reed/ })).toBeVisible()
  await input.press('Enter')
  await expect(form.getByText('Saves to Jordan Reed.')).toBeVisible()
  expect(searches.some(url => url.searchParams.get('name') === `ilike.${replacement.name}`)).toBe(true)
})

test('job save refusal retains edits and focus across retry without premature success', async ({ context, page }) => {
  await signIn(context, { tables: { fh_contacts: [job], fh_clients: [original] } })
  const { writes } = await savedJob(context)
  let attempts = 0
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await context.route(/\/rest\/v1\/fh_contacts(?:\?|$)/, async route => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    attempts += 1
    if (attempts <= 2) return route.fulfill({ status: 403, json: { message: 'Update refused' } })
    if (attempts === 3) return route.fulfill({ json: [] })
    await gate
    return route.fallback()
  })
  await page.setViewportSize({ width: 320, height: 640 })
  const form = await edit(page)
  await form.getByLabel('Title', { exact: true }).fill('Keep this work')
  const save = form.getByRole('button', { name: 'Save changes', exact: true })
  for (let attempt = 0; attempt < 3; attempt++) {
    await save.click()
    await expect(form.getByRole('alert')).toContainText('Your edits remain here.')
    await expect(form.getByRole('alert')).toBeFocused()
    await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Keep this work')
    await expect(page.getByText('Changes synced', { exact: true })).toHaveCount(0)
  }
  await save.click()
  await expect(save).toHaveAttribute('aria-busy', 'true')
  await expect(form.getByLabel('Title', { exact: true })).toBeDisabled()
  await expect(form.getByRole('button', { name: 'Cancel edit', exact: true })).toBeDisabled()
  await expect(form.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
  await expect.poll(() => attempts).toBe(4)
  release()
  await expect(form).toHaveCount(0)
  expect(writes).toEqual([{ job_title: 'Keep this work' }])
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Keep this work' })).toBeVisible()
})

test('a malformed email is refused at the field while cents and Enter remain valid', async ({ context, page, isMobile }) => {
  await signIn(context, { tables: { fh_clients: [original] } })
  const { writes } = await savedJob(context)
  const form = await edit(page)
  const email = form.getByLabel('Email', { exact: true })
  await email.fill('broken-address')
  await form.getByLabel('Price', { exact: true }).fill('1200.75')
  await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(form.getByText('Enter an email like name@example.com.')).toBeVisible()
  await expect(email).toBeFocused()
  expect(writes).toHaveLength(0)
  await email.fill('correct@example.test')
  // A desk keyboard's Enter saves; a phone's Return moves on to Notes.
  if (isMobile) await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  else await email.press('Enter')
  await expect(form).toHaveCount(0)
  expect(writes).toEqual([{ email: 'correct@example.test', amount: 1200.75 }])
})

test('a typed new customer is added once on save, with a retryable failure', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: [original] } })
  const { writes } = await savedJob(context)
  let attempts = 0
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  // The mock keeps no rows it is sent: the new customer is answered here,
  // to the create and to the read that follows it.
  const created = { ...replacement, id: 'cl-created', name: 'New customer', phone: null, email: null, address: null }
  await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, async route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).searchParams.get('id') === `eq.${created.id}`) {
      return route.fulfill({ json: request.headers()['accept']?.includes('vnd.pgrst.object') ? created : [created] })
    }
    if (request.method() !== 'POST') return route.fallback()
    attempts += 1
    if (attempts === 1) return route.fulfill({ status: 403, json: { message: 'Create refused' } })
    await gate
    return route.fulfill({ json: request.headers()['accept']?.includes('vnd.pgrst.object') ? { id: created.id } : [{ id: created.id }] })
  })
  const form = await edit(page)
  const input = form.getByRole('combobox', { name: 'Customer', exact: true })
  await input.fill('New customer')
  await expect(form.getByText('Checks for an existing customer when saving. Adds a customer only if no match exists.')).toBeVisible()
  const save = form.getByRole('button', { name: 'Save changes', exact: true })
  await save.click()
  await expect(form.getByRole('alert').filter({ hasText: 'Could not save the customer.' })).toBeFocused()
  await expect(input).toHaveValue('New customer')
  expect(writes).toHaveLength(0)
  await save.click()
  await expect(save).toHaveAttribute('aria-busy', 'true')
  await expect(input).toBeDisabled()
  await save.click({ force: true })
  await expect.poll(() => attempts).toBe(2)
  release()
  await expect(form).toHaveCount(0)
  expect(attempts).toBe(2)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ client_id: created.id, name: 'New customer' })
})

for (const role of ['crew', 'foreman']) {
  test(`${role} edits never offer the customer book or contract amount`, async ({ context, page }) => {
    await signIn(context, { role, tables: { fh_contacts: [job], fh_clients: [original] } })
    const form = await edit(page)
    await expect(form.getByRole('combobox', { name: 'Customer', exact: true })).toHaveCount(0)
    await expect(form.getByRole('textbox', { name: 'Customer', exact: true })).toHaveValue(job.name)
    await expect(form.getByRole('button', { name: /^Use customer info/ })).toHaveCount(0)
    await expect(form.getByLabel('Price', { exact: true })).toHaveCount(0)
    await expect(form.getByLabel('Title', { exact: true })).toBeVisible()
  })
}

test('new job client suggestions recover without claiming an unread customer is new', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: [replacement] } })
  let refuse = true
  await context.route(/\/rest\/v1\/fh_clients(?:\?|$)/, route => refuse
    ? route.fulfill({ status: 403, json: { message: 'Client suggestions refused' } })
    : route.fallback())
  await page.goto('/jobs/new')
  const input = page.getByRole('combobox', { name: 'Customer', exact: true })
  await input.fill('Jordan')
  // The shared error card, under the field (states-x3).
  const suggestionsFailed = page.getByRole('alert').filter({ hasText: "Couldn't load customer suggestions" })
  await expect(suggestionsFailed).toBeVisible()
  await expect(page.getByText('Checks for an existing customer when saving. Adds a customer only if no match exists.')).toBeVisible()
  refuse = false
  await suggestionsFailed.getByRole('button', { name: 'Try again', exact: true }).press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Jordan')
  await page.getByRole('option', { name: /Jordan Reed/ }).click()
  await expect(page.getByText('Saves to Jordan Reed.')).toBeVisible()
})

test('a reload right after Save shows what was saved, not the copy the device kept from before', async ({ context, page }) => {
  await signIn(context, { tables: { fh_clients: [original, replacement] } })
  const { writes } = await savedJob(context)
  let form = await edit(page)
  // The device writes its offline copy at most every two seconds: let the
  // copy from before the save land first, as it does for anyone who looks
  // at a job before editing it.
  await page.waitForTimeout(2_500)
  await form.getByLabel('Title', { exact: true }).fill('Saved just now')
  await form.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(form).toHaveCount(0)
  expect(writes).toEqual([{ job_title: 'Saved just now' }])
  // Reload before the next offline copy is written.
  form = await edit(page)
  await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Saved just now')
})
