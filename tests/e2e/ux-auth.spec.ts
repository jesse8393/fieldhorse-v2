// UI and UX audit, lane auth: sign up, sign in, joining a team, and the
// public pages around them (Privacy, Terms, Support, Quick guides).
//
// Signed out pages here never reach a real server: every Supabase auth call
// and every invite function is answered by a stub below, which records it.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { installMock, queryRows, restResponse, rpcResponse, session, USER } from '../../scripts/qa-mock.mjs'
import { signIn } from './helpers/signIn'
import { contrastOf } from './helpers/contrast'

type AuthCall = { method: string; path: string; url: string; body: string }
type SignupAnswer = 'session' | 'confirm'

// Supabase auth answered here: sign up gives a session or asks for the
// email to be confirmed, sign in with any password fails, and resend and
// recover go out. Everything else on the mock project comes from qa-mock.
async function stubAuth(context: BrowserContext, signup: SignupAnswer = 'session') {
  const calls: AuthCall[] = []
  await installMock(context, { supabaseHosts: ['qa-mock.supabase.co'] })
  await context.route('**/auth/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    calls.push({ method: request.method(), path: url.pathname, url: request.url(), body: request.postData() || '' })
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname.endsWith('/signup')) {
      return signup === 'session'
        ? json(200, sessionFor(emailIn(request.postData() || '')))
        : json(200, { id: USER.id, email: 'new@example.com', aud: 'authenticated', role: 'authenticated', confirmation_sent_at: new Date().toISOString(), identities: [{ id: 'i1' }] })
    }
    if (url.pathname.endsWith('/token') && url.searchParams.get('grant_type') === 'password') {
      return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
    }
    if (url.pathname.endsWith('/resend') || url.pathname.endsWith('/recover')) return json(200, {})
    if (url.pathname.endsWith('/user')) return json(200, USER)
    if (url.pathname.endsWith('/token')) return json(200, session)
    return json(200, {})
  })
  await context.route('**/welcome.jpg', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  return calls
}

// The session a sign up or sign in brings, for the address it was made with.
function sessionFor(email: string) {
  return { ...session, user: { ...USER, email, email_confirmed_at: new Date().toISOString() } }
}

function emailIn(body: string) {
  try { return String(JSON.parse(body).email || USER.email) } catch { return USER.email }
}

const posts = (calls: AuthCall[], ending: string) => calls.filter((call) => call.method === 'POST' && call.path.endsWith(ending))

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box, 'the element is on screen').not.toBeNull()
  return box!
}

// Whether the element's own message names what is wrong, tied to it the
// way a screen reader finds it.
async function describedText(page: Page, field: Locator) {
  const ids = (await field.getAttribute('aria-describedby')) || ''
  const parts: string[] = []
  for (const id of ids.split(/\s+/).filter(Boolean)) parts.push((await page.locator(`[id="${id}"]`).innerText()).trim())
  return parts.join(' ')
}

test.describe('first-impression-20: the sign up screen', () => {
  for (const width of [360, 390]) {
    test(`at ${width} px every button holds one line, the act has one name, and the rule is stated first`, async ({ context, page }) => {
      const calls = await stubAuth(context)
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/login?mode=signup')

      // One name for the act: the heading and the button say Create account.
      await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
      const create = page.getByRole('button', { name: 'Create account', exact: true })
      const other = page.getByRole('button', { name: 'Sign in instead', exact: true })
      await expect(create).toBeVisible()
      await expect(other).toBeVisible()
      expect((await boxOf(other)).height, 'the second button is as tall as the first, one line').toBe((await boxOf(create)).height)
      expect((await boxOf(other)).height).toBe(52)

      // The rule is on screen, and tied to the field, before anything is typed.
      const password = page.getByLabel('Password', { exact: true })
      await expect(page.getByText('At least 6 characters')).toBeVisible()
      expect(await describedText(page, password)).toContain('At least 6 characters')
      expect(await contrastOf(page.getByText('At least 6 characters'))).toBeGreaterThanOrEqual(4.5)
      expect(await contrastOf(page.getByRole('button', { name: 'Show password' }))).toBeGreaterThanOrEqual(4.5)

      // Terms and Privacy are one tap away from the place you agree to them.
      await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
      await expect(page.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy')
      expect(await contrastOf(page.locator('.fha-agree'))).toBeGreaterThanOrEqual(4.5)
      for (const name of ['Terms', 'Privacy policy']) expect((await boxOf(page.getByRole('link', { name }))).height).toBeGreaterThanOrEqual(44)
      // And a way to ask, as on sign in.
      const help = page.getByRole('link', { name: 'Get help', exact: true })
      await expect(help).toHaveAttribute('href', '/support')
      expect((await boxOf(help)).height).toBeGreaterThanOrEqual(44)

      // A 3 character password is caught here, at the field, and nothing goes out.
      await page.getByLabel('Email').fill('riley@oakandstone.example')
      await password.fill('abc')
      await create.click()
      await expect(password).toBeFocused()
      await expect(password).toHaveAttribute('aria-invalid', 'true')
      expect(await describedText(page, password)).toContain('Use at least 6 characters.')
      expect(await contrastOf(page.getByText('Use at least 6 characters.'))).toBeGreaterThanOrEqual(4.5)
      await page.waitForTimeout(300)
      expect(posts(calls, '/signup')).toEqual([])
    })
  }

  test('on a 1366 by 657 desktop, Create account with its help link still fits the window', async ({ context, page }) => {
    await stubAuth(context)
    await page.setViewportSize({ width: 1366, height: 657 })
    await page.goto('/login?mode=signup')
    await expect(page.getByRole('link', { name: 'Get help', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(657)
  })

  test('the landing page names the act the same way', async ({ context, page }) => {
    await stubAuth(context)
    await page.goto('/')
    const create = page.getByRole('link', { name: 'Create account' })
    await expect(create).toHaveAttribute('href', '/login?mode=signup')
    await expect(page.getByRole('link', { name: /create a free account/i })).toHaveCount(0)
  })

  test('sign in offers Create account by that name, and a way to get help', async ({ context, page }) => {
    await stubAuth(context)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create a workspace' })).toHaveCount(0)
    const help = page.getByRole('link', { name: 'Get help' })
    await expect(help).toHaveAttribute('href', '/support')
    expect((await boxOf(help)).height).toBeGreaterThanOrEqual(44)
  })
})

test.describe('forms-17 and a11y-15: show the password, and errors at their field', () => {
  test('the password field has a Show password button that shows and hides it', async ({ context, page }) => {
    await stubAuth(context)
    await page.goto('/login')
    const password = page.getByLabel('Password', { exact: true })
    await expect(password).toHaveAttribute('type', 'password')
    await expect(password).toHaveAttribute('autocomplete', 'current-password')
    // No row of dots that looks like a saved password.
    expect(await password.getAttribute('placeholder')).toBeNull()

    const show = page.getByRole('button', { name: 'Show password' })
    const box = await boxOf(show)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.width).toBeGreaterThanOrEqual(44)
    // Inside the field's box, not a control that floats somewhere else.
    const field = await boxOf(password)
    expect(box.y).toBeGreaterThanOrEqual(field.y - 1)
    expect(box.y + box.height).toBeLessThanOrEqual(field.y + field.height + 1)
    expect(box.x + box.width).toBeLessThanOrEqual(field.x + field.width + 1)

    await password.fill('abcdef12')
    await show.click()
    await expect(password).toHaveAttribute('type', 'text')
    await expect(password).toHaveAttribute('autocomplete', 'current-password')
    await page.getByRole('button', { name: 'Hide password' }).click()
    await expect(password).toHaveAttribute('type', 'password')
    await expect(password).toHaveValue('abcdef12')
  })

  test('an empty sign in marks Email, ties the message to it and moves focus there', async ({ context, page }) => {
    const calls = await stubAuth(context)
    await page.goto('/login')
    const email = page.getByLabel('Email')
    const password = page.getByLabel('Password', { exact: true })
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(email).toBeFocused()
    await expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, email)).toBe('Enter your email.')

    await email.fill('riley@oakandstone.example')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(password).toBeFocused()
    await expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, password)).toBe('Enter your password.')
    await expect(email).not.toHaveAttribute('aria-invalid', 'true')

    await email.fill('riley at oakandstone')
    await password.fill('abcdef12')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(email).toBeFocused()
    await expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(posts(calls, '/token')).toEqual([])
  })

  test('a wrong password puts the message at Password and selects it to retype', async ({ context, page }) => {
    const calls = await stubAuth(context)
    await page.goto('/login')
    const password = page.getByLabel('Password', { exact: true })
    await page.getByLabel('Email').fill('riley@oakandstone.example')
    await password.fill('wrong-password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(password).toBeFocused()
    await expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, password)).toBe('Wrong email or password.')
    expect(await password.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([0, 'wrong-password'.length])
    expect(posts(calls, '/token')).toHaveLength(1)
  })

  test('reset password shows each password, states the rule, and marks the field that is wrong', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/reset-password')
    const next = page.getByLabel('New password', { exact: true })
    const confirm = page.getByLabel('Confirm password', { exact: true })
    await expect(next).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show password' })).toHaveCount(2)
    expect(await next.getAttribute('placeholder')).toBeNull()
    expect(await describedText(page, next)).toContain('At least 6 characters')

    await next.fill('abc')
    await confirm.fill('abd')
    await page.getByRole('button', { name: 'Update password' }).click()
    await expect(next).toBeFocused()
    await expect(next).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, next)).toBe('Use at least 6 characters.')

    await next.fill('abcdef12')
    await confirm.fill('abcdef13')
    await page.getByRole('button', { name: 'Update password' }).click()
    await expect(confirm).toBeFocused()
    await expect(confirm).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, confirm)).toBe('The two passwords do not match.')
    await expect(next).not.toHaveAttribute('aria-invalid', 'true')
  })
})

test.describe('first-impression-10: check your email is a state of its own', () => {
  test('sign up that needs a confirmed email says so, names the address and can send it again', async ({ context, page }) => {
    const calls = await stubAuth(context, 'confirm')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/login?mode=signup')
    await page.getByLabel('Email').fill('riley@oakandstone.example')
    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()

    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible()
    await expect(page.getByText('riley@oakandstone.example')).toBeVisible()
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: 'Send it again' }).click()
    await expect(page.getByRole('status')).toContainText('Sent again')
    expect(posts(calls, '/resend')).toHaveLength(1)
    expect(posts(calls, '/resend')[0].body).toContain('riley@oakandstone.example')

    await page.getByRole('button', { name: 'Use a different email' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
    await expect(page.getByLabel('Email')).toBeFocused()
  })

  test('at 320 px a long address wraps inside the column instead of running off the screen', async ({ context, page }) => {
    await stubAuth(context, 'confirm')
    await page.setViewportSize({ width: 320, height: 844 })
    await page.goto('/login?mode=signup')
    const address = 'jesse.longname@oakandstonebuilders.example'
    expect(address.length).toBeGreaterThanOrEqual(40)
    await page.getByLabel('Email').fill(address)
    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible()
    const strong = page.locator('.fha-lede strong', { hasText: 'jesse.longname' })
    const edges = await strong.evaluate((el) => {
      const col = el.closest('.fha-lede')!.getBoundingClientRect()
      const rects = [...el.getClientRects()]
      return { right: Math.max(...rects.map((r) => r.right)), col: col.right, screen: document.documentElement.clientWidth }
    })
    expect(edges.right, JSON.stringify(edges)).toBeLessThanOrEqual(edges.col + 0.5)
    expect(edges.right).toBeLessThanOrEqual(edges.screen - 16)
  })

  test('the email sent again lands where the first one would', async ({ context, page }) => {
    const calls = await stubAuth(context, 'confirm')
    await page.goto('/login?mode=signup&next=%2Finvite%2Ftok123')
    await page.getByLabel('Email').fill('riley@oakandstone.example')
    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await page.getByRole('button', { name: 'Send it again' }).click()
    await expect(page.getByRole('status')).toContainText('Sent again')
    expect(decodeURIComponent(posts(calls, '/signup')[0].url)).toContain('/invite/tok123')
    expect(decodeURIComponent(posts(calls, '/resend')[0].url)).toContain('/invite/tok123')
  })

  test('a reset link sent reads the same way', async ({ context, page }) => {
    const calls = await stubAuth(context)
    await page.goto('/login')
    await page.getByLabel('Email').fill('riley@oakandstone.example')
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible()
    await expect(page.getByText('riley@oakandstone.example')).toBeVisible()
    expect(posts(calls, '/recover')).toHaveLength(1)
    await page.getByRole('button', { name: 'Send it again' }).click()
    await expect(page.getByRole('status')).toContainText('Sent again')
    expect(posts(calls, '/recover')).toHaveLength(2)
    await page.getByRole('button', { name: 'Back to sign in' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  })
})

const INVITE = {
  email: 'riley@example.com', role: 'crew', expires_at: '2026-12-14T00:00:00Z', accepted: false, expired: false,
  org_id: 'org-1', org_name: 'Oak and Stone Builders', inviter_name: 'Jesse Parker'
}

async function stubInvite(context: BrowserContext, invite: Record<string, unknown> = INVITE) {
  const accepts: string[] = []
  await context.route('**/api/org-invite-info', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, invite }) }))
  await context.route('**/api/org-invite-accept', (route) => {
    accepts.push(route.request().postData() || '')
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, org_id: 'org-1', role: invite.role }) })
  })
  return accepts
}

test.describe('first-impression-8: an invited teammate joins in one pass', () => {
  test('signed out, the invite is the sign up: the email is fixed, and Accept happens once by itself', async ({ context, page }) => {
    const calls = await stubAuth(context, 'session')
    const accepts = await stubInvite(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/invite/tok123')

    await expect(page.getByRole('heading', { level: 1, name: 'Join Oak and Stone Builders as crew' })).toBeVisible()
    const email = page.getByLabel('Email')
    await expect(email).toHaveValue('riley@example.com')
    await expect(email).toHaveAttribute('readonly', '')
    // Fixed, but still a field: its edge holds 3 to 1 on the onyx stage.
    expect(await contrastOf(email, 'border')).toBeGreaterThanOrEqual(3)
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'new-password')
    await expect(page.getByRole('button', { name: 'Accept invite' })).toHaveCount(0)

    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Create account and join' }).click()
    await expect(page).not.toHaveURL(/\/invite\//, { timeout: 15_000 })
    expect(posts(calls, '/signup')).toHaveLength(1)
    expect(posts(calls, '/signup')[0].body).toContain('riley@example.com')
    expect(accepts).toEqual([JSON.stringify({ token: 'tok123' })])
    await expect(page.getByRole('button', { name: 'Accept invite' })).toHaveCount(0)
  })

  for (const width of [320, 360, 390]) {
    test(`at ${width} px both invite buttons hold one line`, async ({ context, page }) => {
      await stubAuth(context, 'session')
      await stubInvite(context)
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/invite/tok123')
      const create = page.getByRole('button', { name: 'Create account and join', exact: true })
      const have = page.getByRole('button', { name: 'I have an account', exact: true })
      await expect(create).toBeVisible()
      await expect(have).toBeVisible()
      expect((await boxOf(create)).height).toBe(52)
      expect((await boxOf(have)).height, 'the second button is one line, as tall as the first').toBe(52)
      await have.click()
      for (const name of ['Sign in and join', 'Create account instead']) {
        expect((await boxOf(page.getByRole('button', { name, exact: true }))).height, name).toBe(52)
      }
    })
  }

  test('someone with an account signs in on the same screen and joins', async ({ context, page }) => {
    const calls = await stubAuth(context, 'session')
    // This time the password is right.
    await context.route('**/auth/v1/token**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(emailIn(route.request().postData() || ''))) }))
    const accepts = await stubInvite(context, { ...INVITE, role: 'foreman' })
    await page.goto('/invite/tok123')
    await expect(page.getByRole('heading', { level: 1, name: 'Join Oak and Stone Builders as a foreman' })).toBeVisible()
    await page.getByRole('button', { name: 'I have an account', exact: true }).click()
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password')
    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Sign in and join' }).click()
    await expect(page).not.toHaveURL(/\/invite\//, { timeout: 15_000 })
    expect(posts(calls, '/signup')).toEqual([])
    expect(accepts).toHaveLength(1)
  })

  test('when the email must be confirmed, the link comes back to the invite to join', async ({ context, page }) => {
    const calls = await stubAuth(context, 'confirm')
    const accepts = await stubInvite(context)
    await page.goto('/invite/tok123')
    await page.getByLabel('Password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Create account and join' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible()
    await expect(page.getByText('riley@example.com')).toBeVisible()
    const signup = posts(calls, '/signup')[0]
    expect(decodeURIComponent(signup.url)).toContain('/invite/tok123?join=1')
    expect(accepts).toEqual([])

    // Someone who already had an account and tapped Create by mistake has
    // a way on: sign in and join, on the same screen, with the same email.
    const back = page.getByRole('button', { name: 'I have an account', exact: true })
    await expect(back).toBeVisible()
    expect((await boxOf(back)).height).toBeGreaterThanOrEqual(44)
    await back.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Join Oak and Stone Builders as crew' })).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue('riley@example.com')
    const password = page.getByLabel('Password', { exact: true })
    await expect(password).toHaveAttribute('autocomplete', 'current-password')
    await expect(password).toBeFocused()
    await expect(page.getByRole('button', { name: 'Sign in and join', exact: true })).toBeVisible()
  })

  test('back from that link, signed in, the invite is accepted without another tap', async ({ context, page }) => {
    await signIn(context)
    const accepts = await stubInvite(context, { ...INVITE, email: USER.email })
    await page.goto('/invite/tok123?join=1')
    await expect(page).not.toHaveURL(/\/invite\//, { timeout: 15_000 })
    expect(accepts).toHaveLength(1)
  })

  test('signed in without that link, the invite still asks once before joining', async ({ context, page }) => {
    await signIn(context)
    const accepts = await stubInvite(context, { ...INVITE, email: USER.email })
    await page.goto('/invite/tok123')
    await expect(page.getByRole('heading', { level: 1, name: 'Join Oak and Stone Builders as crew' })).toBeVisible()
    await page.waitForTimeout(500)
    expect(accepts).toEqual([])
    await page.getByRole('button', { name: 'Accept invite' }).click()
    await expect(page).not.toHaveURL(/\/invite\//, { timeout: 15_000 })
    expect(accepts).toHaveLength(1)
  })

  test('signed in as someone else, it says so before trying, and Switch account shows the invite sign in', async ({ context, page }) => {
    await signIn(context)
    const accepts = await stubInvite(context)
    await page.goto('/invite/tok123?join=1')
    await expect(page.getByRole('heading', { level: 1, name: 'Wrong account' })).toBeVisible()
    await page.getByRole('button', { name: 'Switch account' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Join Oak and Stone Builders as crew' })).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue('riley@example.com')
    await expect(page.getByRole('button', { name: 'Sign in and join' })).toBeVisible()
    expect(accepts).toEqual([])
  })

  test('Forgot password on the invite sends a link that comes back to the invite', async ({ context, page }) => {
    const calls = await stubAuth(context)
    await stubInvite(context)
    await page.goto('/invite/tok123')
    await page.getByRole('button', { name: 'I have an account', exact: true }).click()
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible()
    await page.getByRole('button', { name: 'Send it again' }).click()
    await expect(page.getByRole('status')).toContainText('Sent again')
    const recovers = posts(calls, '/recover')
    expect(recovers).toHaveLength(2)
    for (const call of recovers) {
      const to = new URL(new URL(call.url).searchParams.get('redirect_to') || '')
      expect(to.pathname).toBe('/reset-password')
      expect(to.searchParams.get('next')).toBe('/invite/tok123?join=1')
    }
    expect(posts(calls, '/recover')[0].body).toContain('riley@example.com')
  })

  test('after a new password, the reset goes on to the invite and joins', async ({ context, page }) => {
    await signIn(context)
    const accepts = await stubInvite(context, { ...INVITE, email: USER.email })
    await page.goto(`/reset-password?next=${encodeURIComponent('/invite/tok123?join=1')}`)
    await page.getByLabel('New password', { exact: true }).fill('abcdef12')
    await page.getByLabel('Confirm password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Update password' }).click()
    await expect.poll(() => accepts.length, { timeout: 15_000 }).toBe(1)
    await expect(page).not.toHaveURL(/\/(invite|reset-password)/, { timeout: 15_000 })
  })

  test('a reset link with a next path off this site still goes home', async ({ context, page }) => {
    await signIn(context)
    await page.goto(`/reset-password?next=${encodeURIComponent('//evil.example/steal')}`)
    await page.getByLabel('New password', { exact: true }).fill('abcdef12')
    await page.getByLabel('Confirm password', { exact: true }).fill('abcdef12')
    await page.getByRole('button', { name: 'Update password' }).click()
    await expect(page).toHaveURL((url) => url.origin === new URL(page.url()).origin && url.pathname === '/', { timeout: 15_000 })
  })

  test('signed in as someone else, Not now leaves without signing out', async ({ context, page }) => {
    // The owner checking the link they just made, for example.
    await signIn(context)
    const accepts = await stubInvite(context)
    const signOuts: string[] = []
    page.on('request', (request) => { if (new URL(request.url()).pathname.endsWith('/auth/v1/logout')) signOuts.push(request.url()) })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/invite/tok123')
    await expect(page.getByRole('heading', { level: 1, name: 'Wrong account' })).toBeVisible()
    const notNow = page.getByRole('link', { name: 'Not now', exact: true })
    await expect(notNow).toBeVisible()
    expect((await boxOf(notNow)).height).toBeGreaterThanOrEqual(44)
    await notNow.click()
    await expect(page).toHaveURL((url) => url.pathname === '/')
    await expect(page.locator('#fh-main')).toBeVisible()
    expect(await page.evaluate(() => Boolean(localStorage.getItem('sb-qa-mock-auth-token'))), 'still signed in').toBe(true)
    expect(signOuts).toEqual([])
    expect(accepts).toEqual([])
  })

  test('the owner is told what the link does', async ({ context, page }) => {
    await signIn(context)
    await page.goto('/team/invite')
    await expect(page.getByText('They get a link to make their account and join with the role you pick.')).toBeVisible()
    await expect(page.getByText(/signs them in/)).toHaveCount(0)
  })
})

test.describe('a11y-18: the legal pages', () => {
  for (const path of ['/privacy', '/terms', '/support']) {
    test(`${path} has one main landmark and a 44 px Back to Fieldhorse, in Day and Night`, async ({ context, page }) => {
      for (const mode of ['day', 'night']) {
        await context.addInitScript((value) => localStorage.setItem('fh:theme-mode', value), mode)
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await expect(page.getByRole('main')).toHaveCount(1)
        await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveCount(1)
        const back = page.getByRole('link', { name: 'Back to Fieldhorse', exact: true })
        const box = await boxOf(back)
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.width).toBeGreaterThanOrEqual(44)
        expect(await contrastOf(back), `${path} in ${mode}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})

test.describe('native-feel-17: pages with no app header keep clear of the status bar', () => {
  test('Quick guides, Privacy, Terms, Support and the welcome page start below a 47 px status bar', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'The status bar is a phone matter')
    await stubAuth(context)
    await page.setViewportSize({ width: 390, height: 844 })
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: 47, bottom: 34, left: 0, right: 0 } })
    for (const path of ['/', '/learn', '/privacy', '/terms', '/support']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const under = await page.evaluate(() => [...document.querySelectorAll('a, button, h1, h2, .fh-landing-wordmark')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < 47)
        .map(({ el, r }) => `${el.tagName.toLowerCase()} "${(el.textContent || '').trim().slice(0, 30)}" at ${Math.round(r.top)}`))
      expect(under, `${path}: nothing starts under the status bar`).toEqual([])
    }
    for (const path of ['/privacy', '/terms', '/support']) {
      await page.goto(path)
      const box = await boxOf(page.getByRole('link', { name: 'Back to Fieldhorse', exact: true }))
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
    }
    await page.goto('/learn')
    await expect(page.getByRole('link', { name: 'Back to Fieldhorse', exact: true })).toBeVisible()
  })
})

// ---------------------------------------------------------------------
// Part 2: onboarding, sample data, import and the landing page.
// ---------------------------------------------------------------------

type Rows = Record<string, any>[]
type StatefulOptions = {
  /** Called before a write is answered; await something here to hold it. */
  beforeWrite?: (method: string, table: string) => Promise<void> | void
}

// What each foreign key column points at, for the embedded selects.
const TO_ONE: Record<string, string> = { client_id: 'fh_clients', contact_id: 'fh_contacts', quote_id: 'fh_quotes', lead_id: 'fh_leads', job_id: 'fh_contacts', invoice_id: 'fh_invoices' }
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

// A brand new account on the mock where writes stay written: inserts,
// upserts, updates and deletes persist for this browser context, so the
// first run can be walked from onboarding to Today. Every REST request is
// logged in order as "METHOD table", with "done" once it is answered.
async function newAccount(context: BrowserContext, mode: 'day' | 'night' = 'day', options: StatefulOptions = {}) {
  const tables: Record<string, Rows> = {
    profiles: [{ user_id: USER.id, full_name: null, company_name: null, onboarded_at: null, logo_url: null, location_lat: null, location_lon: null, services: [], preferences: {} }],
    org_members: [], organizations: [], fh_contacts: [], fh_leads: [], fh_quotes: [], fh_quote_items: [], fh_clients: [], fh_payments: [],
    fh_invoices: [], fh_change_orders: [], fh_schedule: [], fh_notes: [], fh_expenses: [], fh_job_todos: [], fh_notifications: [],
    fh_v_inbox: [], fh_messages: [], fh_agent_runs: [], fh_org_settings: []
  }
  const log: string[] = []
  let seq = 0
  await installMock(context, { supabaseHosts: ['qa-mock.supabase.co'], tables: {} })
  const embed = (table: string, select: string | null) => {
    if (!select) return
    const names = [...select.matchAll(/(?:^|,)\s*(?:[A-Za-z_]+:)?([A-Za-z_]+)(?:![A-Za-z_]+)?\(/g)].map((m) => m[1])
    for (const name of names) {
      if (!tables[name]) continue
      const fk = Object.keys(TO_ONE).find((k) => TO_ONE[k] === name && (tables[table] ?? []).some((r) => k in r))
      for (const row of tables[table] ?? []) {
        if (fk) row[name] = tables[name].find((x) => x.id === row[fk]) ?? null
        else {
          const back = Object.keys(TO_ONE).find((k) => TO_ONE[k] === table && tables[name].some((x) => k in x))
          row[name] = back ? tables[name].filter((x) => x[back] === row.id) : []
        }
      }
    }
  }
  await context.route((u) => u.hostname === 'qa-mock.supabase.co' && u.pathname.startsWith('/rest/v1/'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    if (url.pathname.includes('/rpc/')) {
      const name = url.pathname.split('/rpc/')[1]
      let body: any = {}
      try { body = request.postDataJSON() ?? {} } catch { /* no body */ }
      if (name === 'create_own_org') {
        if (!tables.organizations.length) {
          const at = new Date().toISOString()
          tables.organizations.push({ id: 'org-1', name: body.p_name, slug: 'org-1', created_at: at })
          tables.org_members.push({ id: 'm1', org_id: 'org-1', user_id: USER.id, role: 'owner', revoked_at: null, joined_at: at, status: 'active' })
        }
        return json(200, 'org-1')
      }
      const r = rpcResponse(name, body, tables as any)
      return route.fulfill({ status: r.status, contentType: 'application/json', body: r.body })
    }
    const table = url.pathname.split('/rest/v1/')[1]
    tables[table] ??= []
    const headers = request.headers()
    const prefer = headers.prefer || ''
    const wantsObject = (headers.accept || '').includes('vnd.pgrst.object')
    const entry = `${method} ${table}`
    log.push(entry)
    if (method === 'GET' || method === 'HEAD') {
      embed(table, url.searchParams.get('select'))
      const r = restResponse(request.url(), { method, headers, tables })
      await route.fulfill({ status: r.status, contentType: 'application/json', body: r.body, headers: r.headers })
      log.push(`done ${entry}`)
      return
    }
    await options.beforeWrite?.(method, table)
    let body: any = null
    try { body = request.postDataJSON() } catch { /* no body */ }
    const check = restResponse(request.url(), { method, headers, tables, body })
    if (check.status >= 400 && check.status !== 406 && check.status !== 501) {
      await route.fulfill({ status: check.status, contentType: 'application/json', body: check.body })
      log.push(`done ${entry} ${check.status}`)
      return
    }
    const at = new Date().toISOString()
    const filters = new URLSearchParams([...url.searchParams].filter(([k]) => !RESERVED.has(k)))
    let out: Rows = []
    if (method === 'POST') {
      const keys = (url.searchParams.get('on_conflict') || 'id').split(',')
      for (const row of Array.isArray(body) ? body : [body]) {
        const existing = prefer.includes('resolution=merge-duplicates') ? tables[table].find((x) => keys.every((k) => x[k] === row[k])) : null
        if (existing) { Object.assign(existing, row, { updated_at: at }); out.push(existing) }
        else {
          const made = { id: `${table.replace(/^fh_/, '')}-${++seq}`, org_id: 'org-1', user_id: USER.id, created_at: at, updated_at: at, ...row }
          tables[table].push(made)
          out.push(made)
        }
      }
    } else if (method === 'PATCH') {
      out = queryRows(tables[table], filters).rows
      for (const row of out) Object.assign(row, body, { updated_at: at })
    } else if (method === 'DELETE') {
      out = queryRows(tables[table], filters).rows
      tables[table] = tables[table].filter((r) => !out.includes(r))
    }
    embed(table, url.searchParams.get('select'))
    if (!prefer.includes('return=representation')) await route.fulfill({ status: method === 'POST' ? 201 : 204, body: '' })
    else if (wantsObject) await (out.length ? json(200, out[0]) : json(406, { code: 'PGRST116', message: 'no rows' }))
    else await route.fulfill({ status: method === 'POST' ? 201 : 200, contentType: 'application/json', body: JSON.stringify(out), headers: { 'content-range': `0-${Math.max(0, out.length - 1)}/${out.length}` } })
    log.push(`done ${entry}`)
  })
  await context.addInitScript(([saved, theme]) => {
    localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify(saved))
    localStorage.setItem('fh:theme-mode', theme)
    localStorage.setItem('fh-onboarding-seen', '1')
  }, [session, mode] as const)
  return { tables, log }
}

// Eight in the morning in Murfreesboro: the day's visits are still ahead.
const MORNING = new Date('2026-12-01T14:00:00Z')

test.describe('first-impression-1: Start with sample data lands on a Today that shows the samples', () => {
  test('the visits, the quote waiting and the invoice past due are there on arrival', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    // The seed's visits take a moment to answer, as on a phone signal.
    const { tables, log } = await newAccount(context, 'day', {
      beforeWrite: (method, table) => (method === 'POST' && table === 'fh_schedule' ? new Promise((r) => setTimeout(r, 800)) : undefined)
    })
    await page.clock.setFixedTime(MORNING)
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Framing', exact: true }).click()
    await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/')

    const hero = page.locator('#fht-title')
    await expect(hero).toContainText(/visits?\./)
    await expect(hero).not.toContainText('Clear day')
    const main = page.locator('#fh-main')
    await expect(main).toContainText('Site visit (sample)')
    await expect(main).toContainText(/invoice is \d+ days overdue/)
    await expect(main).toContainText(/quiet for \d+ days/)

    // Today read the schedule only after the seed's visits were saved.
    const saved = log.indexOf('done POST fh_schedule')
    const firstRead = log.findIndex((entry) => entry === 'GET fh_schedule')
    expect(saved, 'the seed saved its visits').toBeGreaterThan(-1)
    expect(firstRead, 'Today read the schedule after the visits were saved').toBeGreaterThan(saved)
    expect(tables.profiles[0].onboarded_at).toBeTruthy()

    // The note says what happened in plain words.
    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toBeVisible()
    await expect(toast).not.toContainText(/Seeded/i)
    await expect(toast).toContainText(/sample/i)
  })
})

// A client export as Jobber writes it, with invented people.
const JOBBER_CSV = [
  'J-ID,Display Name,Title,First Name,Last Name,Company Name,Main Phone #s,E-mails,Billing Street 1,Billing City,Billing State,Billing Zip code,Tags,Created Date',
  '1,Dana Whitfield,Mrs.,Dana,Whitfield,,(615) 555-0101,dana@example.com,1150 Cherry Blossom Ln,La Vergne,TN,37086,deck,2024-03-11',
  '2,Marcus Lee,Mr.,Marcus,Lee,Lee Rentals LLC,(615) 555-0102,marcus@example.com,88 Poplar Ave,Smyrna,TN,37167,rental,2024-05-02',
  '3,Priya Raman,Ms.,Priya,Raman,,(615) 555-0103,priya@example.com,402 Stonecrest Dr,Murfreesboro,TN,37128,,2025-01-19',
  '4,Tom Becker,Mr.,Tom,Becker,,(615) 555-0104,tom@example.com,19 Ridgeview Ct,Nolensville,TN,37135,fence,2025-06-30'
].join('\n')

test.describe('first-impression-9: the sign up promise and the import keep to what a client export holds', () => {
  test('sign up promises the customer list, not jobs', async ({ context, page }) => {
    await stubAuth(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/login?mode=signup')
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
    const text = await page.locator('main').innerText()
    expect(text).not.toMatch(/jobs over from Jobber/i)
    expect(text).toMatch(/customer list/i)
  })

  test('a Jobber client export makes customers with their company and whole address, and no untitled leads', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(context, { tables: { fh_clients: [], fh_leads: [] } })
    const writes: { table: string; body: any }[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (request.method() !== 'POST' || !url.pathname.startsWith('/rest/v1/fh_')) return
      writes.push({ table: url.pathname.split('/rest/v1/')[1], body: request.postDataJSON() })
    })
    await page.goto('/import')
    await page.locator('input[type="file"]').setInputFiles({ name: 'jobber-clients.csv', mimeType: 'text/csv', buffer: Buffer.from(JOBBER_CSV) })
    const button = page.getByRole('button', { name: 'Import 4 customers', exact: true })
    await expect(button).toBeEnabled()

    // Each preview line starts with a word, never a stray dot.
    const preview = page.getByText(/^Customer · /)
    await expect(preview).toHaveCount(4)
    await expect(page.getByText('Customer · Lee Rentals LLC · (615) 555-0102', { exact: true })).toBeVisible()

    await button.click()
    await expect(page.getByText('Added 4 customers.', { exact: true })).toBeVisible()
    const clients = writes.filter((w) => w.table === 'fh_clients').flatMap((w) => w.body)
    expect(clients.find((c: any) => c.name === 'Marcus Lee')).toMatchObject({ company_name: 'Lee Rentals LLC', address: '88 Poplar Ave, Smyrna, TN 37167' })
    expect(clients.find((c: any) => c.name === 'Dana Whitfield')).toMatchObject({ company_name: null, address: '1150 Cherry Blossom Ln, La Vergne, TN 37086' })
    expect(writes.filter((w) => w.table === 'fh_leads'), 'no lead for a plain contact').toEqual([])
    await expect(page.getByRole('link', { name: 'View customers', exact: true })).toHaveAttribute('href', '/clients')
  })
})

// A brand new owner: signed in, no company yet.
const NEW_OWNER = { profiles: [{ user_id: 'qa-user-1', full_name: null, company_name: null, onboarded_at: null, logo_url: null, location_lat: null, location_lon: null, services: [], preferences: {} }] }

// Every write and function call the page sends, in order.
async function writesOf(page: Page) {
  const names: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.includes('/rest/v1/rpc/')) names.push(url.pathname.split('/rpc/')[1])
    else if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) && url.pathname.startsWith('/rest/v1/')) names.push(`${request.method()} ${url.pathname.split('/rest/v1/')[1]}`)
  })
  return names
}

test.describe('first-impression-12 and nav-copy-m2: onboarding is short and in plain words', () => {
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    test(`at ${size.width} by ${size.height} the main button is on the first screen and bigger than the other`, async ({ context, page }) => {
      await signIn(context, { tables: NEW_OWNER })
      await page.setViewportSize(size)
      await page.goto('/onboarding')
      const main = page.getByRole('button', { name: 'Start with sample data', exact: true })
      const own = page.getByRole('button', { name: 'Start with my own data', exact: true })
      await expect(main).toBeVisible()
      await expect(own).toBeVisible()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      const box = await boxOf(main)
      expect(box.y + box.height, 'the main button ends inside the first screen').toBeLessThanOrEqual(size.height)
      // The main action is the bar primary, 52 tall (craft-phone-15).
      expect(box.height).toBeGreaterThanOrEqual(52)
      const ownBox = await boxOf(own)
      expect(ownBox.y + ownBox.height).toBeLessThanOrEqual(size.height)
      expect(ownBox.height).toBeGreaterThanOrEqual(44)
      expect(ownBox.height).toBeLessThan(box.height)
      await expect(page.getByRole('button', { name: /skip/i })).toHaveCount(0)
    })
  }

  // nav-copy-m2: the tab named only the app, so two open tabs read alike.
  test('the tab names the step, as its heading does', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.goto('/onboarding')
    await expect(page.getByRole('heading', { level: 1, name: 'Set up your company' })).toBeVisible()
    await expect(page).toHaveTitle('Set up your company · Fieldhorse')
  })

  test('at 375 by 667 each trade the keyboard reaches is clear of the pinned buttons and their fade', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/onboarding')
    const name = page.getByLabel('Company name', { exact: true })
    await name.fill('Oak and Stone Builders')
    await name.focus()
    const chips = page.getByRole('group', { name: 'What you do' }).getByRole('button')
    const count = await chips.count()
    expect(count).toBe(16)
    const hidden: string[] = []
    for (let i = 0; i < count; i++) {
      await page.keyboard.press('Tab')
      await expect(chips.nth(i)).toBeFocused()
      const where = await page.evaluate(() => {
        const chip = document.activeElement!.getBoundingClientRect()
        const bar = document.querySelector('.fho-cta')!.getBoundingClientRect()
        // The fade is drawn in the 16 px above a pinned bar.
        return { label: document.activeElement!.textContent, bottom: Math.round(chip.bottom), clear: Math.round(bar.top) - 16 }
      })
      if (where.bottom > where.clear) hidden.push(`${where.label} ends at ${where.bottom}, clear above ${where.clear}`)
    }
    expect(hidden).toEqual([])
  })

  test('at 320 by 568 the chip a tap sends focus to is clear of the pinned buttons', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
    const first = page.getByRole('group', { name: 'What you do' }).getByRole('button').first()
    await expect(first).toBeFocused()
    const where = await first.evaluate((el) => ({ bottom: Math.round(el.getBoundingClientRect().bottom), clear: Math.round(document.querySelector('.fho-cta')!.getBoundingClientRect().top) - 16 }))
    expect(where.bottom, JSON.stringify(where)).toBeLessThanOrEqual(where.clear)
    await expect(page.getByText('Pick what you do', { exact: true })).toBeInViewport()
  })

  for (const size of [{ width: 1440, height: 900 }, { width: 820, height: 1180 }]) {
    test(`at ${size.width} by ${size.height}, where the form fits, no box shows behind the two buttons`, async ({ context, page }) => {
      await signIn(context, { tables: NEW_OWNER, mode: 'night' })
      await page.setViewportSize(size)
      await page.goto('/onboarding')
      const bar = page.locator('.fho-cta')
      await expect(bar).toBeVisible()
      await expect.poll(() => bar.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, fade: getComputedStyle(el, '::before').content })))
        .toEqual({ fill: 'rgba(0, 0, 0, 0)', fade: 'none' })
    })
  }

  test('the trades include a general choice, and the words are plain', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/onboarding')
    const trades = page.getByRole('group', { name: 'What you do' })
    for (const name of ['General contracting', 'Remodeling', 'Handyman', 'Other']) {
      await expect(trades.getByRole('button', { name, exact: true })).toBeVisible()
    }
    const text = await page.locator('main').innerText()
    expect(text).not.toMatch(/Onboarding|three steps|bids|pour condition|rate card|Setup|Skip/i)
    // Sentence case and no symbol standing in for a word.
    expect(text).not.toMatch(/ \+ |·/)
  })
})

test.describe('a11y-6: the onboarding Start buttons are never dead', () => {
  test('a tap with something missing says what at the field and moves focus there', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.setViewportSize({ width: 390, height: 844 })
    const writes = await writesOf(page)
    await page.goto('/onboarding')
    const main = page.getByRole('button', { name: 'Start with sample data', exact: true })
    const own = page.getByRole('button', { name: 'Start with my own data', exact: true })
    await expect(main).toBeEnabled()
    await expect(own).toBeEnabled()

    await main.click()
    const name = page.getByLabel('Company name', { exact: true })
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(await describedText(page, name)).toContain('Add your company name')

    await name.fill('Oak and Stone Builders')
    await own.click()
    const trades = page.getByRole('group', { name: 'What you do' })
    expect(await describedText(page, trades)).toContain('Pick what you do')
    await expect(trades.getByRole('button').first()).toBeFocused()
    await expect(page.getByLabel('Company name', { exact: true })).not.toHaveAttribute('aria-invalid', 'true')
    expect(writes, 'nothing was sent while something was missing').toEqual([])

    // The keyboard reaches both buttons.
    await expect(main).not.toHaveAttribute('aria-disabled', 'true')
  })

  // On a short phone the message must show where the tap left the person,
  // not under the chips behind the pinned buttons.
  for (const size of [{ width: 375, height: 667 }, { width: 320, height: 568 }]) {
    test(`at ${size.width} by ${size.height} a tap with no trade shows its message on screen, clear of the buttons`, async ({ context, page }) => {
      await signIn(context, { tables: NEW_OWNER })
      await page.setViewportSize(size)
      await page.goto('/onboarding')
      await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
      await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
      const message = page.getByText('Pick what you do', { exact: true })
      await expect(message).toBeVisible()
      await expect(page.getByRole('group', { name: 'What you do' }).getByRole('button').first()).toBeFocused()
      const seen = await message.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        const hit = y >= 0 && y <= window.innerHeight ? document.elementFromPoint(x, y) : null
        return { y: Math.round(y), inView: y >= 0 && y <= window.innerHeight, onTop: Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el))), underBar: Boolean(hit?.closest('.fho-cta')) }
      })
      expect(seen, JSON.stringify(seen)).toMatchObject({ inView: true, onTop: true, underBar: false })
    })
  }

  test('the pinned buttons draw their fade only over what scrolls under them, never over the trade message', async ({ context, page }) => {
    await signIn(context, { tables: NEW_OWNER })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Start with my own data', exact: true }).click()
    await expect(page.getByText('Pick what you do', { exact: true })).toBeVisible()
    const bar = page.locator('.fho-cta')
    const paint = () => bar.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, fade: getComputedStyle(el, '::before').content }))
    // Pinned over the chips at the top of the page: an onyx fill and the fade.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(paint).toEqual({ fill: 'rgb(20, 20, 20)', fade: '""' })
    // Scrolled to the end, the bar is in its place below the form: neither.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(paint).toEqual({ fill: 'rgba(0, 0, 0, 0)', fade: 'none' })
    for (const text of ['Pick what you do', 'Shows on your quotes, invoices and visit reminders.']) {
      const gap = await page.getByText(text, { exact: true }).evaluate((el) => document.querySelector('.fho-cta')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom)
      expect(gap, text).toBeGreaterThanOrEqual(16)
    }
  })
})

test.describe('a11y-3: the onboarding field edges hold 3 to 1', () => {
  for (const mode of ['day', 'night'] as const) {
    test(`Company name has a full edge of 3 to 1 or better and a readable placeholder in ${mode}`, async ({ context, page }) => {
      await signIn(context, { tables: NEW_OWNER, mode })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/onboarding')
      const name = page.getByLabel('Company name', { exact: true })
      await expect(name).toBeVisible()
      const edges = await name.evaluate((el) => {
        const s = getComputedStyle(el)
        return ['Top', 'Right', 'Bottom', 'Left'].map((side) => ({
          style: s.getPropertyValue(`border-${side.toLowerCase()}-style`),
          width: parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`))
        }))
      })
      for (const edge of edges) {
        expect(edge.style).toBe('solid')
        expect(edge.width).toBeGreaterThanOrEqual(1)
      }
      expect(await contrastOf(name, 'border')).toBeGreaterThanOrEqual(3)
      if (await name.getAttribute('placeholder')) expect(await contrastOf(name, 'placeholder')).toBeGreaterThanOrEqual(4.5)
    })
  }
})

test.describe('native-feel-m1: onboarding keeps clear of the status bar', () => {
  for (const shell of [{ width: 390, height: 844, top: 47 }, { width: 430, height: 932, top: 59 }]) {
    test(`nothing starts under a ${shell.top} px status bar at ${shell.width} by ${shell.height}`, async ({ context, page }, testInfo) => {
      test.skip(!testInfo.project.name.startsWith('mobile'), 'The status bar is a phone matter')
      await signIn(context, { tables: NEW_OWNER })
      await page.setViewportSize({ width: shell.width, height: shell.height })
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: shell.top, bottom: 34, left: 0, right: 0 } })
      await page.goto('/onboarding')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const under = await page.evaluate((top) => [...document.querySelectorAll('main a, main button, main h1, main h2, main input, main [role="img"], main p, main span')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < top)
        .map(({ el, r }) => `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" at ${Math.round(r.top)}`), shell.top)
      expect(under).toEqual([])
    })
  }
})

test.describe('first-impression-m3: samples say they are samples, and come out from Today', () => {
  test('sample records are marked where they show, and two taps on Today remove only them', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { tables } = await newAccount(context)
    await page.clock.setFixedTime(MORNING)
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Remodeling', exact: true }).click()
    await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/')

    const main = page.locator('#fh-main')
    await expect(main).toContainText('Site visit (sample)')
    // Every sample customer and job carries the word, so it shows wherever
    // the record does.
    for (const row of [...tables.fh_clients, ...tables.fh_contacts]) expect(row.name, row.name).toMatch(/\(sample\)$/)
    await expect(page.locator('#fht-title + *, .fht-card, .fht-body').getByText(/\(sample\)/).first()).toBeVisible()

    // A real customer added beside the samples.
    tables.fh_clients.push({ id: 'real-1', org_id: 'org-1', user_id: USER.id, name: 'Rivera Homes', source: null, created_at: new Date().toISOString() })

    const remove = page.getByRole('button', { name: 'Remove sample data', exact: true })
    await expect(remove).toBeVisible()
    expect((await boxOf(remove)).height).toBeGreaterThanOrEqual(44)
    // Samples seeded before the marker have no "(sample)" in their names,
    // so the row says what they are without pointing at it.
    const row = page.getByRole('region', { name: /sample data/i })
    await expect(row).toContainText(/made up/)
    await expect(row).not.toContainText('marked (sample)')
    await remove.click()
    const confirm = page.getByRole('button', { name: 'Tap again to remove', exact: true })
    await expect(confirm).toBeVisible()
    await page.waitForTimeout(600)
    await confirm.click()
    await expect(page.getByRole('button', { name: /Remove sample data|Tap again to remove/ })).toHaveCount(0)
    await expect(main).not.toContainText('Site visit (sample)')
    expect(tables.fh_clients.map((c) => c.name)).toEqual(['Rivera Homes'])
    for (const table of ['fh_contacts', 'fh_leads', 'fh_quotes', 'fh_schedule', 'fh_invoices']) expect(tables[table], table).toEqual([])
  })

  test('on a 390 px phone the row is one compact line, and the arrival note does not cover Remove', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await newAccount(context)
    await page.clock.setFixedTime(MORNING)
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Framing', exact: true }).click()
    await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/')
    const row = page.getByRole('region', { name: /sample data/i })
    const remove = row.getByRole('button', { name: 'Remove sample data', exact: true })
    await expect(remove).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
    const box = await boxOf(row)
    expect(box.height, 'about one line with its button').toBeLessThanOrEqual(80)
    const button = await boxOf(remove)
    expect(button.y + button.height).toBeLessThanOrEqual(box.y + box.height)
    expect(button.y - box.y, 'the button sits beside the words, not under them').toBeLessThanOrEqual(16)
    const onTop = await remove.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return Boolean(hit && (hit === el || el.contains(hit)))
    })
    expect(onTop, 'Remove is not under the arrival note').toBe(true)
    // What the row explains is still read out.
    await expect(row).toContainText(/made up/)
  })

  test('the desktop week grid marks every sample visit, whole, at 1280 px', async ({ context, page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'The week grid is the desktop Schedule')
    await page.setViewportSize({ width: 1280, height: 900 })
    await newAccount(context)
    await page.clock.setFixedTime(MORNING)
    await page.goto('/onboarding')
    await page.getByLabel('Company name', { exact: true }).fill('Oak and Stone Builders')
    await page.getByRole('button', { name: 'Framing', exact: true }).click()
    await page.getByRole('button', { name: 'Start with sample data', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/')
    await page.goto('/schedule')
    const titles = page.locator('.fhsch-event__title')
    await expect(titles.first()).toBeVisible()
    // The word itself is inside the tile's two lines, not cut off below.
    const seen = await titles.evaluateAll((els) => els.map((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        const at = (node.textContent || '').indexOf('(sample)')
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + '(sample)'.length)
        const word = range.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return { text: el.textContent, shown: (word.top + word.bottom) / 2 <= box.top + el.clientHeight && word.right <= box.right + 1 }
      }
      return { text: el.textContent, shown: false }
    }))
    expect(seen.length).toBeGreaterThanOrEqual(3)
    for (const tile of seen) expect(tile.shown, JSON.stringify(tile)).toBe(true)
  })

  test('an account with no samples sees no remove row', async ({ context, page }) => {
    await signIn(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.locator('#fht-title')).toBeVisible()
    await expect(page.getByRole('button', { name: 'New job' }).or(page.getByRole('link', { name: 'New job' })).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove sample data', exact: true })).toHaveCount(0)
  })
})

test.describe('first-impression-11: the landing page says who it is for, shows the product, and every path leads to sign up', () => {
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`at ${size.width} by ${size.height} the first line names contractors, and the pictures are the app at a readable size`, async ({ context, page }, testInfo) => {
    // 320 px is a small phone, which draws no classic scrollbar.
    test.skip(size.width < 360 && !testInfo.project.name.startsWith('mobile'), 'A 320 px window is a phone')
    await stubAuth(context)
    await page.setViewportSize(size)
    await page.goto('/')
    const hero = page.locator('.fh-landing-hero')
    const firstLine = (await hero.innerText()).trim().split('\n')[0]
    expect(firstLine).toMatch(/contractors/i)
    // The product, not a stock film.
    await expect(page.locator('video')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /welcome film/i })).toHaveCount(0)
    const shot = hero.getByRole('img', { name: /Fieldhorse Today on a phone/ })
    await expect(shot).toBeVisible()
    const product = page.locator('main img')
    for (let i = 0; i < await product.count(); i++) {
      const img = product.nth(i)
      if (!(await img.isVisible())) continue
      await img.scrollIntoViewIfNeeded()
      await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      const scale = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth / el.getBoundingClientRect().width)
      expect(scale, `${await img.getAttribute('src')} is shown at a readable size`).toBeLessThanOrEqual(2)
      const box = await boxOf(img)
      expect(box.x, 'inside the screen').toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, 'inside the screen').toBeLessThanOrEqual(size.width)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(size.width)
  })
  }

  test('each guide card has its own picture, and the footer has Support', async ({ context, page }) => {
    await stubAuth(context)
    await page.goto('/')
    await expect(page.locator('.fh-landing-guide-card').first()).toBeVisible()
    const icons = await page.locator('.fh-landing-guide-card__top svg').evaluateAll((svgs) => svgs.map((svg) => svg.getAttribute('class')))
    expect(icons.length).toBeGreaterThan(1)
    expect(new Set(icons).size).toBe(icons.length)
    await expect(page.locator('footer').getByRole('link', { name: 'Support', exact: true })).toHaveAttribute('href', '/support')
  })

  test('a signed in person on Quick guides never sees Create account while the session loads', async ({ context, page }) => {
    await signIn(context)
    // The saved session has run out, so the app refreshes it first, on a
    // slow signal.
    await context.addInitScript((saved) => {
      localStorage.setItem('sb-qa-mock-auth-token', JSON.stringify({ ...saved, expires_at: Math.floor(Date.now() / 1000) - 60 }))
      const seen = () => {
        if ([...document.querySelectorAll('a')].some((a) => a.textContent?.trim() === 'Create account')) (window as any).__sawCreate = true
      }
      new MutationObserver(seen).observe(document, { childList: true, subtree: true, characterData: true })
    }, session)
    await context.route('**/auth/v1/token**', async (route) => {
      await new Promise((r) => setTimeout(r, 1500))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) })
    })
    await page.goto('/learn?guide=job')
    await expect(page.getByRole('heading', { level: 2, name: /./ }).first()).toBeVisible()
    await page.waitForTimeout(2500)
    await expect(page.getByRole('link', { name: 'Create account', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => Boolean((window as any).__sawCreate)), 'Create account flashed while the session loaded').toBe(false)
  })

  test('a signed out visitor on Quick guides is offered Create account, from every guide', async ({ context, page }) => {
    await stubAuth(context)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.getByRole('link', { name: /See how it works/ }).click()
    await expect(page).toHaveURL(/\/learn/)
    for (const id of ['job', 'day', 'update', 'quote', 'billing']) {
      await page.goto(`/learn?guide=${id}`)
      const signup = page.getByRole('link', { name: 'Create account', exact: true })
      await expect(signup, id).toHaveAttribute('href', '/login?mode=signup')
      await expect(page.locator('a[href="/login"]').filter({ hasNotText: /sign in/i })).toHaveCount(0)
    }
    await page.getByRole('link', { name: 'Create account', exact: true }).click()
    await expect(page).toHaveURL(/\/login\?mode=signup$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
  })
})
