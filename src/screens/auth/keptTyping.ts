// What was typed on Sign in or Create account, kept while the person reads
// the Terms, the Privacy policy or Get help and comes back
// (native-feel-x1). A native app keeps the form under the page it pushes;
// here the form leaves the screen, so its words wait here for it.
//
// The email is a session draft, as other forms keep theirs: it lasts for
// this tab (sessionStorage), so a reload keeps it too. The password never
// touches storage. It is held in this page's memory only, so a reload or a
// closed app forgets it, and it is forgotten 15 minutes after it was last
// changed, so a form left behind on a shared computer does not hand the
// next person a filled password. Both go once a sign in or a sign up goes
// through.
//
// Each form keeps its own (the sign in page, or one team invite), so what
// was typed on one never fills another.

const EMAIL_KEY = 'fh:auth:typed'
export const PASSWORD_KEEP_MS = 15 * 60 * 1000

type KeptPassword = { form: string; password: string; at: number }
let password: KeptPassword | null = null

function session(): Storage | null {
  try { return globalThis.sessionStorage ?? null } catch { return null }
}

function storedEmail(form: string): string {
  try {
    const raw = JSON.parse(session()?.getItem(EMAIL_KEY) || 'null') as { form?: unknown; email?: unknown } | null
    return raw && raw.form === form && typeof raw.email === 'string' ? raw.email : ''
  } catch { return '' }
}

/** What this form had when it left the screen: an empty email and password when nothing was kept. */
export function readTyped(form: string, now = Date.now()): { email: string; password: string } {
  if (password && now - password.at > PASSWORD_KEEP_MS) password = null
  return { email: storedEmail(form), password: password?.form === form ? password.password : '' }
}

/** Keeps what the form holds now. An empty value forgets that value. */
export function keepTyped(form: string, typed: { email: string; password: string }, now = Date.now()): void {
  try {
    const store = session()
    if (typed.email) store?.setItem(EMAIL_KEY, JSON.stringify({ form, email: typed.email }))
    else if (storedEmail(form)) store?.removeItem(EMAIL_KEY)
  } catch { /* storage blocked: the email lasts while the form is on screen */ }
  if (!typed.password) {
    if (password?.form === form) password = null
  } else if (password?.form !== form || password.password !== typed.password) {
    // The 15 minutes count from the last change, not from each time the
    // form is shown again.
    password = { form, password: typed.password, at: now }
  }
}

/** Forgets everything typed, once a sign in or a sign up has gone through. */
export function forgetTyped(): void {
  password = null
  try { session()?.removeItem(EMAIL_KEY) } catch { /* nothing was kept */ }
}
