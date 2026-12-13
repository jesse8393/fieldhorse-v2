import { describe, expect, it } from 'vitest'
import { contractTotals } from '../../../lib/invoices.ts'
import {
  canRequestChangeApproval, changeOrderApproval, changeOrderErrors, changeOrderForm,
  protectedChangeOrder, verbalApproval
} from './changeOrderRevision.ts'

const signed = Object.freeze({
  id: 'co1', sequence_number: 1, title: 'Footing', description: 'Add concrete',
  amount: 1200, status: 'approved', approved_by_name: 'Customer',
  approval_method: 'signature_typed', approved_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:01Z'
})

describe('change order approvals', () => {
  it('offers approval only for a draft or an open order', () => {
    for (const status of ['draft', 'sent']) {
      expect(canRequestChangeApproval({ status })).toBe(true)
      expect(canRequestChangeApproval({ ...signed, status })).toBe(false)
    }
    for (const status of ['rejected', 'approved', 'void']) {
      expect(canRequestChangeApproval({ status })).toBe(false)
    }
  })

  it.each(['draft', 'sent', 'rejected'])('removes hidden approval details when saving as %s', status => {
    const order = { ...signed, status, approved_at: null }
    expect(changeOrderApproval(order)).toEqual({
      approval_method: null, approved_by_name: null, approved_at: null
    })
    expect(changeOrderForm(order)).toMatchObject({
      approval_method: '', approved_by_name: '', approved_at: null
    })
  })

  it('records a quick approval as verbal even when stale signature fields remain in storage', () => {
    const order = { ...signed, status: 'sent', approved_at: null }
    const approved = verbalApproval(order)
    expect(approved).toMatchObject({
      originalStatus: 'sent', status: 'approved', updated_at: signed.updated_at
    })
    expect(changeOrderApproval(approved)).toEqual({
      approval_method: 'verbal', approved_by_name: null, approved_at: expect.any(String)
    })
  })

  it('preserves an explicit approval and its timestamp', () => {
    expect(changeOrderApproval(signed)).toEqual({
      approval_method: 'signature_typed', approved_by_name: 'Customer', approved_at: signed.approved_at
    })
  })

  it('locks recorded, signed and voided approvals', () => {
    expect(protectedChangeOrder({ status: 'approved' })).toBe(true)
    expect(protectedChangeOrder({ ...signed, status: 'void' })).toBe(true)
    expect(protectedChangeOrder({ ...signed, status: 'draft' })).toBe(true)
    expect(protectedChangeOrder({ status: 'sent' })).toBe(false)
  })

  it('starts a separate draft without inheriting the old price or signature', () => {
    expect(changeOrderForm(signed)).toMatchObject({
      revision: true, id: null, title: 'Revision to CO #1', description: '', amount: '',
      status: 'draft', approval_method: '', approved_by_name: '', approved_at: null
    })
  })

  it('keeps the version opened for draft updates', () => {
    const draft = { id: 'co2', status: 'draft', updated_at: signed.updated_at, amount: 20 }
    expect(changeOrderForm(draft)).toMatchObject({
      id: 'co2', originalStatus: 'draft', updated_at: draft.updated_at, amount: '20', revision: false
    })
  })

  it('lets a saved scope correction keep its zero price when reopened', () => {
    const draft = changeOrderForm({ id: 'co2', title: 'Revision to CO #1', amount: 0, description: 'Different finish' })
    expect(changeOrderErrors(draft).amount).toBeUndefined()
    expect(changeOrderErrors({ ...draft, description: '' }).description).toBeTruthy()
  })

  it('requires a changed scope and an explicit price, including zero for unchanged pricing', () => {
    const form = changeOrderForm(signed)
    expect(changeOrderErrors({ ...form, description: '  ' }).description).toBeTruthy()
    for (const amount of ['', ' ', '-', '.', 'oops']) {
      expect(changeOrderErrors({ ...form, amount }).amount).toBeTruthy()
    }
    expect(changeOrderErrors({ ...changeOrderForm({}), amount: '0' }).amount).toBeTruthy()
  })

  it.each(['-150.25', '0', '245.50'])('counts only the newly approved difference of %s', amount => {
    const draft = { ...changeOrderForm(signed), description: 'Change footing depth', amount }
    expect(Object.values(changeOrderErrors(draft)).every(error => !error)).toBe(true)
    const total = (status: string) => contractTotals({
      contact: { amount: 10000 }, changeOrders: [signed, { ...draft, status }]
    }).contractTotal
    expect(total(draft.status)).toBe(11200)
    expect(total('sent')).toBe(11200)
    expect(total('approved')).toBe(11200 + Number(amount))
    expect(total('void')).toBe(11200)
  })
})
