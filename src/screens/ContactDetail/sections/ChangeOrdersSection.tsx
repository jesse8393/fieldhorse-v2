// src/screens/ContactDetail/sections/ChangeOrdersSection.tsx
//
// Editor for change orders on a job. Sits at the bottom of the Quote
// tab. Each row stamps CO # · title · description · amount · status;
// the contractor can add, edit, approve, void, or delete entries.
//
// Schema: fh_change_orders (migration 019).
//
// Sequence numbering is on the server (BEFORE INSERT trigger picks
// max+1 per contact_id) so multiple concurrent inserts can't collide.
// Approved COs bump the contract total used by the invoice's balance
// summary, the math lives in InvoiceTemplate; this surface only
// captures + manages the data.

import { useEffect, useRef, useState } from 'react'
import { Plus, FileEdit, Check, X, Trash2, FileText, Share2 } from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { mintPublicLink } from '../../../lib/publicLink.ts'
import { sendKey, startSend, useSendsInFlight } from '../../../lib/invoiceSends.ts'
import { toastSuccess, toastError } from '../../../lib/toast.ts'
import { shareNatively } from '../../../lib/nativeShell.ts'
import { copyLink } from '../../../lib/shareLink.ts'
import { useArmedId } from '../../../lib/secondTap.ts'
import { Eyebrow } from '../../../components/v3'
// Cents aware, so a $1,249.50 change order never reads "$1,250".
import { money } from '../../../components/documents/format.ts'
import { useMembership } from '../../../contexts/MembershipContext.tsx'
import { canEditJobMoney } from '../lib/jobAccess.ts'
import { moneyInput } from '../../new/CreateShell.tsx'
import { plainError } from '../../../lib/serviceErrors.ts'

function shortDate(iso: any) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export default function ChangeOrdersSection({ contact, userId, changeOrders = [], onChange }: any) {
  // Void and Delete take a second tap on the same change order's button (D57).
  const armedTap = useArmedId()
  // Any owner, admin or manager of the job's company may edit, not only
  // the teammate who created the job (see lib/jobAccess.ts).
  const { orgId: viewerOrgId, canCreateFinancialDocs } = useMembership()
  const isOwner = !!contact && canEditJobMoney({
    contactUserId: contact.user_id,
    contactOrgId: contact.org_id,
    userId,
    orgId: viewerOrgId,
    canCreateFinancialDocs,
  })
  const [editingId, setEditingId] = useState<any>(null)
  const [creating, setCreating] = useState(false)
  // One tap, one write. A double tap on Send for signature minted two live
  // approval links, and on Approve wrote the change order twice. The link
  // is kept in the app wide list of sends (lib/invoiceSends), so it stays
  // busy after leaving the tab; Approve is kept here. Both are read and
  // set at once, so a second tap in the same frame does nothing.
  const sends = useSendsInFlight()
  const [approvingId, setApprovingId] = useState<string | null>(null)
  const approvingRef = useRef<string | null>(null)
  // An editor takes focus in its first field as it opens, and closing it
  // (Cancel or a save) gives focus back to the control that opened it: Add
  // for a new change order, the row's Edit for an edit (a11y-4).
  const addRef = useRef<HTMLButtonElement>(null)
  const lastOpened = useRef<string | null>(null)
  useEffect(() => {
    const opened = creating ? 'new' : editingId != null ? String(editingId) : null
    if (opened == null && lastOpened.current != null) {
      const target = lastOpened.current === 'new'
        ? addRef.current
        : document.querySelector<HTMLButtonElement>(`[data-co-edit="${CSS.escape(lastOpened.current)}"]`)
      target?.focus()
    }
    lastOpened.current = opened
  }, [creating, editingId])

  if (!isOwner) {
    // Read only for everyone but the job's creator. RLS decides what is
    // visible: partners only ever receive approved COs (migration 019
    // partner policy), while teammates see every CO on the job, so the
    // list is not filtered again here. Render nothing when it is empty.
    if (changeOrders.length === 0) return null
    return (
      <SectionShell>
        <SectionHeader count={changeOrders.length} canAdd={false} onAdd={() => {}} />
        <List
          changeOrders={changeOrders}
          readOnly
        />
      </SectionShell>
    )
  }

  async function handleSave(payload: any) {
    if (!contact?.id || !userId) return false
    try {
      const row = {
        contact_id: contact.id,
        user_id: userId,
        title: payload.title?.trim() || 'Change order',
        description: payload.description?.trim() || null,
        amount: Number(payload.amount) || 0,
        status: payload.status || 'draft',
        approval_method: payload.approval_method || null,
        approved_by_name: payload.approved_by_name?.trim() || null,
        approved_at: payload.status === 'approved' && !payload.approved_at
          ? new Date().toISOString()
          : (payload.approved_at || null)
      }
      let res
      if (payload.id) {
        res = await supabase
          .from('fh_change_orders')
          // An approved change order carries the customer's sign off on
          // its title and amount, so editing one only rewrites the
          // description.
          .update(payload.locked ? { description: row.description } : row)
          .eq('id', payload.id)
          .select('*')
          .single()
      } else {
        // sequence_number is assigned by the BEFORE INSERT trigger.
        res = await supabase
          .from('fh_change_orders')
          .insert({ ...row, sequence_number: 0 })
          .select('*')
          .single()
      }
      if (res.error) throw res.error
      toastSuccess(payload.id ? 'Change order updated' : 'Change order added', `CO #${res.data?.sequence_number || ''}`.trim())

      // Notification on NEW change orders only, updates / approvals
      // don't ping the bell to avoid noise on every minor edit. The
      // approval-side notification can be wired separately if useful.
      // Best-effort; never blocks the save.
      if (!payload.id && res.data) {
        try {
          const amt = Number(res.data.amount || 0)
          const sign = amt >= 0 ? '+' : '−'
          await supabase.from('fh_notifications').insert({
            user_id: userId,
            kind: 'change_order_added',
            title: `CO #${res.data.sequence_number} added · ${sign}${money(Math.abs(amt))}`,
            body: `${contact?.name || 'Job'} · ${res.data.title || 'Change order'}`,
            link: `/jobs/${contact.id}?tab=change_orders`
          })
        } catch {}
      }

      onChange?.()
      return true
    } catch (e: any) {
      toastError("Couldn't save change order", plainError(e, 'Try again.'))
      return false
    }
  }

  async function handleApprove(co: any) {
    if (approvingRef.current) return false
    approvingRef.current = co.id
    setApprovingId(co.id)
    try {
      return await handleSave({
        ...co,
        status: 'approved',
        approval_method: co.approval_method || 'verbal',
        approved_at: co.approved_at || new Date().toISOString()
      })
    } finally {
      approvingRef.current = null
      setApprovingId(null)
    }
  }

  // Mint a public approval link for this CO, flip it to 'sent', and
  // hand the link to the share sheet (SMS is the field default) with
  // clipboard fallback. The customer signs by typed name; approval
  // lands back here via realtime/refresh and folds into the next
  // invoice through contractTotals().
  async function handleGetSignature(co: any) {
    const end = startSend(sendKey.changeOrderSignature(co.id))
    if (!end) return
    let minted = false
    try {
      const link = await mintPublicLink({
        contactId: contact?.id || co.contact_id,
        userId,
        kind: 'change_order',
        changeOrderId: co.id
      })
      minted = true
      if (co.status === 'draft') {
        // By id: anyone who may edit the job's money may send a teammate's
        // change order, and row security decides. A write that matched no
        // row means it was deleted or changed elsewhere, so the link is
        // never shared for it.
        const { data, error } = await supabase
          .from('fh_change_orders')
          .update({ status: 'sent' })
          .eq('id', co.id)
          .select('id')
        if (error) throw error
        onChange?.()
        if (!data || data.length === 0) {
          toastError("Couldn't create approval link", 'This change order changed on another device. The list is read again.')
          return
        }
      }
      const sign = Number(co.amount) >= 0 ? '+' : '−'
      const shareLine = `Change order #${co.sequence_number}: ${co.title} (${sign}${money(Math.abs(Number(co.amount) || 0))}). Review and sign here:`
      const shareText = `${shareLine} ${link.url}`
      // Inside the phone app its own share sheet takes the link.
      if (shareNatively({ url: link.url, title: `Change order #${co.sequence_number}`, text: shareLine })) return
      if (navigator.share) {
        try {
          await navigator.share({ title: `Change order #${co.sequence_number}`, text: shareText })
          return
        } catch (ex: any) {
          if (ex?.name === 'AbortError') return // user closed the sheet
        }
      }
      // A refused copy (Safari's usual answer once the link is made) offers
      // a Copy link button instead of an error: the link is made and sent.
      await copyLink(link.url, { copied: 'Approval link copied', hint: 'Text it to the customer. They sign right on the page.', ready: 'Approval link ready' })
    } catch (e: any) {
      toastError("Couldn't create approval link", plainError(e, 'Try again.'))
    } finally {
      end(minted)
    }
  }

  // The first tap arms the button; the second voids. A void change order
  // stops counting toward the contract total.
  function handleVoid(co: any) {
    armedTap.tap(`void:${co.id}`, () => { void handleSave({ ...co, status: 'void' }) })
  }

  function handleDelete(co: any) {
    armedTap.tap(`delete:${co.id}`, () => { void deleteNow(co) })
  }

  async function deleteNow(co: any) {
    try {
      const { data, error } = await supabase
        .from('fh_change_orders')
        .delete()
        .eq('id', co.id)
        .select('id')
      if (error) throw error
      onChange?.()
      // A delete that matched no row removed nothing: it was already gone,
      // or this role cannot remove it.
      if (!data || data.length === 0) {
        toastError("Couldn't delete change order", 'It changed on another device. The list is read again.')
        return
      }
      toastSuccess('Change order deleted', '')
    } catch (e: any) {
      toastError("Couldn't delete change order", plainError(e, 'Try again.'))
    }
  }

  return (
    <SectionShell>
      <SectionHeader
        count={changeOrders.length}
        canAdd={!creating && editingId == null}
        onAdd={() => setCreating(true)}
        addRef={addRef}
      />
      {creating && (
        <Editor
          isNew
          initial={{ title: '', description: '', amount: '', status: 'draft' }}
          onSave={async (payload: any) => { const ok = await handleSave(payload); if (ok) setCreating(false) }}
          onCancel={() => setCreating(false)}
        />
      )}
      <List
        changeOrders={changeOrders}
        editingId={editingId}
        onEdit={(id: any) => setEditingId(id)}
        onCancelEdit={() => setEditingId(null)}
        onSave={async (payload: any) => { const ok = await handleSave(payload); if (ok) setEditingId(null) }}
        onApprove={handleApprove}
        onGetSignature={handleGetSignature}
        onVoid={handleVoid}
        onDelete={handleDelete}
        armedKey={armedTap.armedId}
        isBusy={(id: string) => id === approvingId || sends.has(sendKey.changeOrderSignature(id))}
      />
    </SectionShell>
  )
}

/* ─── presentational sub-components ─── */

function SectionShell({ children }: any) {
  return (
    <div style={{
      background: 'var(--v3-surface)',
      border: '1px solid var(--v3-border)',
      borderRadius: 10,
      overflow: 'hidden'
    }}>
      {children}
    </div>
  )
}

function SectionHeader({ count, canAdd, onAdd, addRef }: any) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '12px 16px',
      borderBottom: '1px solid var(--v3-border)',
      background: 'var(--v3-surface-2)'
    }}>
      <FileEdit size={14} aria-hidden="true" style={{ color: 'var(--v3-primary-text)' }} />
      <Eyebrow tone="gold">
        Change orders
        {count > 0 && (
          <span style={{ marginLeft: 8, color: 'var(--v3-text-muted)' }}>
            · {count}
          </span>
        )}
      </Eyebrow>
      {canAdd && (
        <button
          ref={addRef}
          type="button"
          onClick={onAdd}
          style={{
            marginLeft: 'auto',
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '8px 12px',
            minHeight: 44,
            borderRadius: 10,
            background: 'transparent',
            border: '1px solid var(--v3-border-strong)',
            color: 'var(--v3-text)',
            fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          <Plus size={12} aria-hidden="true" /> Add
        </button>
      )}
    </div>
  )
}

function List({ changeOrders, editingId, readOnly, armedKey, isBusy, onEdit, onCancelEdit, onSave, onApprove, onGetSignature, onVoid, onDelete }: any) {
  if (!changeOrders.length) {
    return (
      <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--v3-text-muted)', fontSize: 12, fontFamily: 'var(--font-body)' }}>
        <FileText size={18} aria-hidden="true" style={{ opacity: 0.6, marginBottom: 6 }} />
        <div>No change orders on this job yet.</div>
      </div>
    )
  }
  return (
    <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {changeOrders.map((co: any, i: any) => (
        <li key={co.id} style={{ borderTop: i > 0 ? '1px solid var(--v3-border)' : 'none' }}>
          {editingId === co.id ? (
            <Editor
              initial={co}
              onSave={onSave}
              onCancel={onCancelEdit}
            />
          ) : (
            <Row
              co={co}
              readOnly={readOnly}
              busy={!!isBusy?.(co.id)}
              onEdit={() => onEdit?.(co.id)}
              onApprove={() => onApprove?.(co)}
              onGetSignature={() => onGetSignature?.(co)}
              onVoid={() => onVoid?.(co)}
              onDelete={() => onDelete?.(co)}
              voidArmed={armedKey === `void:${co.id}`}
              deleteArmed={armedKey === `delete:${co.id}`}
            />
          )}
        </li>
      ))}
    </ul>
  )
}

function Row({ co, readOnly, busy = false, onEdit, onApprove, onGetSignature, onVoid, onDelete, voidArmed = false, deleteArmed = false }: any) {
  const isApproved = co.status === 'approved'
  const isVoid = co.status === 'void'
  const isDraft = co.status === 'draft'
  const amt = Number(co.amount || 0)
  const isCredit = amt < 0

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr auto', gap: 12, padding: '12px 16px', alignItems: 'flex-start' }}>
      <div style={{
        fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600,
        letterSpacing: 0, color: 'var(--v3-primary-text)',
        fontVariantNumeric: 'tabular-nums', paddingTop: 4
      }}>
        CO #{co.sequence_number}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
          color: isVoid ? 'var(--v3-text-muted)' : 'var(--v3-text)',
          textDecoration: isVoid ? 'line-through' : 'none'
        }}>
          {co.title}
        </div>
        {co.description && (
          <div style={{ marginTop: 3, fontFamily: 'var(--font-body)', fontSize: 12, color: 'var(--v3-text-muted)', whiteSpace: 'pre-wrap' }}>
            {co.description}
          </div>
        )}
        <div style={{ marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {isDraft && <Tag tone="muted">Draft</Tag>}
          {isApproved && <Tag tone="green">Approved{co.approved_at ? ` · ${shortDate(co.approved_at)}` : ''}</Tag>}
          {isVoid && <Tag tone="muted">Void</Tag>}
          {co.status === 'sent' && <Tag tone="gold">Sent</Tag>}
          {co.status === 'rejected' && <Tag tone="red">Rejected</Tag>}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
        <div style={{
          fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
          color: isVoid ? 'var(--v3-text-muted)' : isCredit ? 'var(--v3-success-text)' : 'var(--v3-text)',
          fontVariantNumeric: 'tabular-nums',
          textDecoration: isVoid ? 'line-through' : 'none',
          whiteSpace: 'nowrap'
        }}>
          {isCredit ? `−${money(Math.abs(amt))}` : `+${money(amt)}`}
        </div>
        {!readOnly && (
          <div style={{ display: 'flex', gap: 4 }}>
            {!isApproved && !isVoid && (
              <IconBtn onClick={onGetSignature} disabled={busy} aria-busy={busy || undefined} aria-label="Send for signature" title="Get signature">
                <Share2 size={12} aria-hidden="true" />
              </IconBtn>
            )}
            {!isApproved && !isVoid && (
              <IconBtn onClick={onApprove} disabled={busy} aria-busy={busy || undefined} aria-label="Approve change order" title="Mark approved (verbal)">
                <Check size={12} aria-hidden="true" />
              </IconBtn>
            )}
            <IconBtn
              onClick={onEdit}
              data-co-edit={co.id}
              aria-label={isApproved ? 'Edit change order description' : 'Edit change order'}
              title={isApproved ? 'Edit description' : 'Edit'}
            >
              <FileEdit size={12} aria-hidden="true" />
            </IconBtn>
            {!isVoid && (
              <IconBtn onClick={onVoid} aria-label={voidArmed ? 'Tap again to void' : 'Void change order'} title={voidArmed ? 'Tap again to void. It stops counting toward the contract total.' : 'Void'} wide={voidArmed}>
                {voidArmed ? <span style={{ fontSize: 12, fontWeight: 700, padding: '0 8px', whiteSpace: 'nowrap' }}>Tap again to void</span> : <X size={12} aria-hidden="true" />}
              </IconBtn>
            )}
            <IconBtn onClick={onDelete} aria-label={deleteArmed ? 'Tap again to delete' : 'Delete change order'} tone="danger" title={deleteArmed ? 'Tap again to delete. This cannot be undone.' : 'Delete'} wide={deleteArmed}>
              {deleteArmed ? <span style={{ fontSize: 12, fontWeight: 700, padding: '0 8px', whiteSpace: 'nowrap' }}>Tap again to delete</span> : <Trash2 size={12} aria-hidden="true" />}
            </IconBtn>
          </div>
        )}
      </div>
    </div>
  )
}

// A label for a field the change order cannot be saved without: Required
// at its right, as on every form (forms-16). The word is hidden from screen
// readers, which hear "required" from the field's aria-required.
function RequiredLabel({ children }: { children: string }) {
  return (
    <span className="fhc-field__head">
      <span style={labelStyle}>{children}</span>
      <span className="fhc-field__required" aria-hidden="true">Required</span>
    </span>
  )
}

function Editor({ initial, isNew, onSave, onCancel }: any) {
  // An approved change order holds the customer's sign off (their typed
  // signature, or the approval the contractor recorded) on its title and
  // amount, so those stay as approved and only the description can
  // change. New terms mean voiding it and adding a new change order that
  // goes out for approval again.
  const locked = !isNew && initial.status === 'approved'
  const [form, setForm] = useState({
    id: initial.id || null,
    title: initial.title || '',
    description: initial.description || '',
    amount: initial.amount != null ? String(initial.amount) : '',
    status: initial.status || 'draft',
    approval_method: initial.approval_method || '',
    approved_by_name: initial.approved_by_name || '',
    approved_at: initial.approved_at || null
  })
  const [saving, setSaving] = useState(false)

  function set(k: any, v: any) { setForm((prev) => ({ ...prev, [k]: v })) }

  async function submit() {
    if (locked) {
      setSaving(true)
      await onSave?.({ id: form.id, description: form.description, locked: true })
      setSaving(false)
      return
    }
    if (!form.title.trim()) {
      toastError('Title required', 'Enter a short label for the change order.')
      return
    }
    // Check for a usable number rather than an invalid one: NaN fails
    // every comparison. An empty or mistyped amount used to save as a $0
    // change order that could then go out for signature.
    const amt = Number(form.amount)
    if (!Number.isFinite(amt) || amt === 0) {
      toastError('Amount required', 'Enter the change order amount. Use a minus sign for a credit.')
      return
    }
    setSaving(true)
    await onSave?.(form)
    setSaving(false)
  }

  return (
    <div style={{ padding: 16, background: 'var(--v3-surface-2)', borderTop: isNew ? 'none' : '1px solid var(--v3-border)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <RequiredLabel>Title</RequiredLabel>
          <input
            type="text"
            aria-required={!locked || undefined}
            value={form.title}
            onChange={(e) => set('title', e.target.value)}
            disabled={locked}
            autoFocus={!locked}
            placeholder="Rot at SW corner. Replace ~8' bottom plate"
            style={{ ...inputStyle, ...(locked ? lockedInputStyle : null) }}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <RequiredLabel>Amount</RequiredLabel>
          <div style={{ position: 'relative' }}>
            <span aria-hidden="true" style={{ position: 'absolute', left: 10, top: 9, color: 'var(--v3-text-muted)', fontSize: 14 }}>$</span>
            <input
              type="text"
              inputMode="decimal"
              aria-required={!locked || undefined}
              value={form.amount}
              // Like the draws editor, keep only digits and the decimal
              // point with two decimals at most (M-22), plus a leading minus
              // sign here for credits, so typing "1,500" or pasting "$1,500"
              // saves $1,500 instead of $0.
              onChange={(e) => set('amount', `${e.target.value.trim().startsWith('-') ? '-' : ''}${moneyInput(e.target.value)}`)}
              disabled={locked}
              placeholder="0"
              style={{ ...inputStyle, paddingLeft: 24, ...(locked ? lockedInputStyle : null) }}
            />
          </div>
        </label>
      </div>
      {locked && (
        <div style={{ marginTop: 10, fontFamily: 'var(--font-body)', fontSize: 12, lineHeight: 1.45, color: 'var(--v3-text-muted)' }}>
          {initial.approved_by_name ? `Approved by ${initial.approved_by_name}` : 'Approved'}
          {initial.approved_at ? ` on ${shortDate(initial.approved_at)}` : ''}. The title and amount stay as approved. To change them, void this change order and add a new one.
        </div>
      )}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10 }}>
        <span style={labelStyle}>Description</span>
        <textarea
          rows={2}
          // An approved change order only takes a new description.
          autoFocus={locked}
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="Brief scope + reason"
          style={{ ...inputStyle, resize: 'vertical' }}
        />
      </label>
      {!locked && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {['draft', 'sent', 'approved', 'rejected'].map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={form.status === s}
              onClick={() => set('status', s)}
              style={{
                ...chipStyle,
                ...(form.status === s ? chipActiveStyle : null)
              }}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      )}
      {!locked && form.status === 'approved' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12, marginTop: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={labelStyle}>Approved by</span>
            <input
              type="text"
              value={form.approved_by_name}
              onChange={(e) => set('approved_by_name', e.target.value)}
              placeholder="Customer name"
              style={inputStyle}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={labelStyle}>Method</span>
            <select
              value={form.approval_method || ''}
              onChange={(e) => set('approval_method', e.target.value || null)}
              style={inputStyle}
            >
              <option value="">Not specified</option>
              <option value="verbal">Verbal</option>
              <option value="text">Text</option>
              <option value="email">Email</option>
              <option value="in_person">In person</option>
              <option value="signature_typed">Typed signature</option>
              <option value="signature_drawn">Drawn signature</option>
            </select>
          </label>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button type="button" onClick={onCancel} disabled={saving} style={ghostBtnStyle}>
          Cancel
        </button>
        <button type="button" onClick={submit} disabled={saving} style={primaryBtnStyle}>
          {saving ? 'Saving…' : isNew ? 'Add change order' : 'Save changes'}
        </button>
      </div>
    </div>
  )
}

function Tag({ tone, children }: any) {
  const palette = ({
    muted: { bg: 'var(--v3-glass-tint)', fg: 'var(--v3-text-muted)', br: 'var(--v3-border-mid)' },
    green: { bg: 'rgba(45, 122, 79, 0.12)', fg: 'var(--v3-success-text)', br: 'rgba(45, 122, 79, 0.30)' },
    gold:  { bg: 'rgba(201, 150, 58, 0.12)', fg: 'var(--v3-primary-text)', br: 'rgba(201, 150, 58, 0.30)' },
    red:   { bg: 'rgba(192, 57, 43, 0.10)', fg: 'var(--v3-danger-text)', br: 'rgba(192, 57, 43, 0.30)' }
  } as Record<string, any>)[tone] || { bg: 'var(--v3-glass-tint)', fg: 'var(--v3-text-muted)', br: 'var(--v3-border-mid)' }
  return (
    <Eyebrow style={{ padding: '4px 8px', borderRadius: 10, background: palette.bg, border: `1px solid ${palette.br}`, color: palette.fg }}>
      {children}
    </Eyebrow>
  )
}

// `wide` lets an armed button carry its words (Tap again to delete).
function IconBtn({ children, onClick, tone, title, wide = false, ...rest }: any) {
  const danger = tone === 'danger'
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      {...rest}
      style={{
        width: wide ? 'auto' : 44, minWidth: 44, height: 44, borderRadius: 10,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        background: 'transparent',
        border: `1px solid ${danger ? 'rgba(192, 57, 43, 0.35)' : 'var(--v3-border-strong)'}`,
        color: danger ? 'var(--v3-danger-text)' : 'var(--v3-text)',
        cursor: rest.disabled ? 'wait' : 'pointer',
        opacity: rest.disabled ? 0.55 : 1
      }}
    >
      {children}
    </button>
  )
}

const labelStyle = {
  fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
  letterSpacing: 0, color: 'var(--v3-text-muted)'
}
const inputStyle: import('react').CSSProperties = {
  width: '100%', minWidth: 0, minHeight: 48, boxSizing: 'border-box',
  padding: '8px 12px', borderRadius: 10,
  background: 'var(--v3-surface)', border: '1px solid var(--v3-border-strong)',
  color: 'var(--v3-text)', fontFamily: 'var(--font-body)', fontSize: 16, outline: 'none'
}
const lockedInputStyle: import('react').CSSProperties = {
  opacity: 0.65,
  cursor: 'not-allowed'
}
const chipStyle = {
  minHeight: 44,
  padding: '8px 12px', borderRadius: 10,
  background: 'transparent', border: '1px solid var(--v3-border-strong)',
  color: 'var(--v3-text-muted)', fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600,
  cursor: 'pointer'
}
const chipActiveStyle = {
  background: 'rgba(201, 150, 58, 0.15)',
  borderColor: 'var(--v3-primary)',
  color: 'var(--v3-primary-text)'
}
const primaryBtnStyle = {
  display: 'inline-flex', alignItems: 'center', gap: 8,
  padding: '8px 12px', borderRadius: 10,
  border: '1px solid color-mix(in srgb, var(--v3-primary) 55%, transparent)',
  background: 'var(--v3-primary)',
    minHeight: 44,
  color: 'var(--v3-on-primary)',
  fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
  letterSpacing: 0, cursor: 'pointer'
}
const ghostBtnStyle = {
  minHeight: 44,
  display: 'inline-flex', alignItems: 'center', gap: 8,
  padding: '8px 12px', borderRadius: 10,
  background: 'transparent', border: '1px solid var(--v3-border-strong)',
  color: 'var(--v3-text)',
  fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600, cursor: 'pointer'
}
