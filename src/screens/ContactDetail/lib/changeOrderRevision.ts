import type { Database } from '../../../lib/database.types.ts'

type ChangeOrder = Partial<Database['public']['Tables']['fh_change_orders']['Row']>

export function protectedChangeOrder(order: ChangeOrder) {
  return order.status === 'approved' || order.status === 'void' || !!order.approved_at
}

// Only these states can produce an open customer signature page. A rejected
// order must first be reviewed in the editor and returned to draft.
export function canRequestChangeApproval(order: ChangeOrder) {
  return !order.approved_at && (order.status === 'draft' || order.status === 'sent')
}

// Form fields can still contain a name and method after changing the status
// back to draft. Never persist them or reuse them as evidence on a later tap.
export function changeOrderApproval(order: Pick<ChangeOrder, 'status' | 'approval_method' | 'approved_by_name' | 'approved_at'>) {
  const approved = order.status === 'approved'
  return {
    approval_method: approved ? order.approval_method || null : null,
    approved_by_name: approved ? order.approved_by_name?.trim() || null : null,
    approved_at: approved ? order.approved_at || new Date().toISOString() : null
  }
}

export function verbalApproval(order: ChangeOrder) {
  return {
    ...order,
    originalStatus: order.status,
    status: 'approved',
    approval_method: 'verbal',
    approved_by_name: null,
    approved_at: new Date().toISOString()
  }
}

// A revision adds a separately numbered amendment. Copying the old amount
// would charge it twice. A draft never inherits a signature or a row id.
export function changeOrderForm(source: ChangeOrder) {
  const revision = source.status === 'approved'
  const initial = revision ? {} : source
  return {
    revision,
    allowZero: revision || (!!initial.id && initial.amount === 0),
    id: initial.id ?? null,
    originalStatus: initial.status,
    updated_at: initial.updated_at,
    title: revision ? `Revision to CO #${source.sequence_number}` : initial.title || '',
    description: initial.description || '',
    amount: initial.amount == null ? '' : String(initial.amount),
    status: initial.status || 'draft',
    approval_method: '',
    approved_by_name: '',
    approved_at: null
  }
}

export function changeOrderErrors(form: ReturnType<typeof changeOrderForm>) {
  const amount = Number(form.amount)
  // A scope correction may leave the price unchanged. Require an explicit
  // zero and a description. An empty input must never silently become zero.
  const validAmount = !!form.amount.trim() && Number.isFinite(amount) && (amount !== 0 || form.allowZero)
  return {
    title: form.title.trim() ? undefined : 'Enter a title, such as Rot at SW corner.',
    amount: validAmount ? undefined : form.allowZero
      ? 'Enter a price change. Enter 0 for unchanged pricing.'
      : 'Enter the amount, such as 1250.00. Use a minus sign for a credit.',
    description: needsChangeDescription(form) && !form.description.trim() ? 'Describe what changes.' : undefined
  }
}

export function needsChangeDescription(form: ReturnType<typeof changeOrderForm>) {
  return form.revision || (form.allowZero && Number(form.amount) === 0)
}
