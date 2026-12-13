import type { MembershipSnapshot } from '../../lib/orgScope.ts'

// Never guess a workspace from a cached org while membership is resolving.
// Older, unscoped drafts have no reliable owner company. Leave them untouched
// for normal expiration rather than exposing their contents to another org.
export function estimateDraftKey(userId: string | undefined, membership: MembershipSnapshot): string | null {
  if (!userId || membership.loading || membership.orgId === undefined || (membership.error && !membership.orgId)) return null
  return membership.orgId ? `estimate:${userId}:org:${membership.orgId}` : `estimate:${userId}:personal`
}
