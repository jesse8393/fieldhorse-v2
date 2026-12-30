// Role aware shape of the job detail screen.
//
// Field roles (foreman, crew) work the job but do not see its money.
// Migration 064 closes payments, invoices, change orders, quote items,
// quote versions, closeouts and insurance claims to them, so those
// sections would only render empty totals or fail on save. Expenses and
// materials stay open because crew log receipts and receive materials
// from the field, so the Financials tab survives for them as an
// expenses only view.

export type DetailTab = { id: string; label: string }

// Tabs whose whole content reads money tables field roles cannot see.
// Partner access too: inviting a partner promises job pricing, and only
// the roles that manage subs (the same owner, admin and manager) may send
// one (permissions.ts, /jobs/:id/partner).
const MONEY_ONLY_TABS = new Set(['quote', 'change_orders', 'subs', 'insurance', 'draws', 'partner'])

/** Filter and relabel the stage's tabs for the viewer's role. */
export function tabsForRole<T extends DetailTab>(tabs: T[], canSeeMoney: boolean): T[] {
  if (canSeeMoney) return tabs
  return tabs
    .filter((t) => !MONEY_ONLY_TABS.has(t.id) && t.id !== 'expenses')
    .map((t) => (t.id === 'financials' ? { ...t, label: 'Expenses' } : t))
}

/**
 * The tab to render: the requested one when the viewer can open it,
 * otherwise Overview, which every stage and every role has.
 */
export function pickVisibleTab(requested: string | null | undefined, visible: DetailTab[]): string {
  return requested && visible.some((t) => t.id === requested) ? requested : 'overview'
}

/**
 * Whether a job belongs to the company the viewer is working in. A partner
 * opens a job another company shared with them: they see its money, and
 * only that company changes it, whatever role they hold in their own
 * (the database refuses them too).
 */
export function isOwnJob(args: {
  contactUserId?: string | null
  contactOrgId?: string | null
  userId?: string | null
  orgId?: string | null
}): boolean {
  if (!args.orgId || !args.contactOrgId) return !!args.userId && args.contactUserId === args.userId
  return args.contactOrgId === args.orgId
}

/**
 * Who may edit a job's price, payments, change orders, draws and insurance claim. In a
 * company that is any owner, admin or manager of the job's company, not
 * only the teammate who created the job (they all manage the same book).
 * Without a company it is the job's creator. Crew and foreman never edit
 * these; the database refuses them too.
 */
export function canEditJobMoney(args: {
  contactUserId?: string | null
  contactOrgId?: string | null
  userId?: string | null
  orgId?: string | null
  canCreateFinancialDocs: boolean
}): boolean {
  return isOwnJob(args) && (!args.orgId || args.canCreateFinancialDocs)
}
