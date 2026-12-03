// The rules the sign in, sign up, reset and invite forms check before
// anything goes out, stated where a person reads them first (WCAG 3.3.2).

/** Supabase Auth's minimum password length, the project's setting. */
export const PASSWORD_MIN_LENGTH = 6

/** The rule, under every new password field before anything is typed. */
export const PASSWORD_RULE = `At least ${PASSWORD_MIN_LENGTH} characters`

/** The same rule as an error, when a new password is shorter. */
export const PASSWORD_TOO_SHORT = `Use at least ${PASSWORD_MIN_LENGTH} characters.`

/** Something, an at sign, something, a dot, something; no spaces. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}
