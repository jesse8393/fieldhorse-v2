import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, FileText, Trash2 } from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { toastError, toastUndo, toastSuccess } from '../../../lib/toast.ts'
import { resilientInsert } from '../../../lib/outbox.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import { canHover } from '../../../lib/hover.ts'
import { PostedByChip, Eyebrow } from '../../../components/v3'
import { useArmedId } from '../../../lib/secondTap.ts'
import { plainError } from '../../../lib/serviceErrors.ts'
import { dateAndTime } from '../../../lib/dates.ts'
import { useEditDraft } from '../../../lib/useEditDraft.ts'
import DraftRestored from '../../../components/DraftRestored.tsx'
import { Field } from '../../../components/fh'

/**
 * Messages section, communication log (fh_notes) tied to this job.
 * Inline add row + reverse-chronological list.
 *
 * Notes here have category='note' (matches legacy MessagesTab pattern).
 * Other categories (call/text/email logs) come in via the bottom-sheet
 * Text/Email/Call quick actions on Jobs.jsx, same fh_notes table.
 */
export default function MessagesSection({ contactId, userId, notes = [], fetchAll }: any) {
  // The note being written stays on the device per job until it is logged,
  // so a tap on another section or a reload keeps it (D23).
  const note = useEditDraft(contactId ? `job-note:${contactId}` : null, { text: '' }, { from: 'note' })
  const draft = note.form.text
  const setDraft = (value: string) => note.set('text', value)
  const [saving, setSaving] = useState(false)
  // Delete takes a second tap on the same note's button (D57).
  const deleteTap = useArmedId()

  async function add() {
    const txt = draft.trim()
    if (!txt || saving) return
    hapticTap()
    setSaving(true)
    const { queued, error } = await resilientInsert('fh_notes', {
      user_id: userId,
      contact_id: contactId,
      text: txt,
      category: 'note'
    })
    setSaving(false)
    if (error) {
      toastError("Couldn't add note", plainError(error, 'Try again.'))
      return
    }
    if (queued) toastSuccess('Saved offline', 'Will sync when signal returns')
    setDraft('')
    fetchAll?.()
  }

  // Confirm-then-delete with toastUndo restore. Snapshot the row before
  // deletion so the Undo can re-insert it. RLS scopes the delete to the
  // owner; partner-shared jobs let the original poster delete their own
  // posts via fh_notes_partner policy.
  // The delete offers Undo for a few seconds (toastUndo below).
  async function remove(note: any) {
    if (!note?.id) return
    hapticTap()
    const snapshot = { ...note }
    const { error } = await supabase.from('fh_notes').delete().eq('id', note.id)
    if (error) {
      toastError("Couldn't delete note", 'Try again in a moment.')
      return
    }
    fetchAll?.()
    toastUndo('Note deleted', {
      onUndo: async () => {
        // Drop server-managed columns from the snapshot before re-insert.
        const { id, created_at, updated_at, ...payload } = snapshot
        const { error: undoErr } = await supabase.from('fh_notes').insert(payload)
        if (undoErr) {
          toastError("Couldn't restore note", 'Note deletion was permanent.')
          return
        }
        fetchAll?.()
      }
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 24px 24px' }}>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Eyebrow>
          Messages
        </Eyebrow>
        {notes.length > 0 && (
          <span style={{
            fontFamily: 'var(--font-body)', fontSize: 12,
            color: 'var(--v3-text-muted)',
            fontVariantNumeric: 'tabular-nums'
          }}>
            {notes.length} logged
          </span>
        )}
      </div>

      {note.restored && <DraftRestored onDiscard={note.discard} />}
      {/* A labelled field (forms-m2), so the box still says what it is for
          once the hint is gone. */}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field
            label="Log a note or call"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') add() }}
            placeholder="Called about the pour"
            autoComplete="off"
          />
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={add}
          disabled={!draft.trim() || saving}
          aria-label="Log note"
          style={{
            // Level with the box: a Field keeps an 8 px row under its box
            // for a message.
            minHeight: 48,
            marginBottom: 8,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '0 16px', borderRadius: 10, border: 'none',
            background: 'var(--v3-primary)', color: 'var(--v3-on-primary)',
            fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
            letterSpacing: 0,
            cursor: draft.trim() && !saving ? 'pointer' : 'default',
            opacity: draft.trim() && !saving ? 1 : 0.5,
            boxShadow: draft.trim() ? '0 6px 18px rgba(201, 150, 58, 0.28)' : 'none',
            WebkitTapHighlightColor: 'transparent'
          }}
        >
          <Plus size={14} aria-hidden="true" />
          {saving ? 'Logging…' : 'Log'}
        </motion.button>
      </div>

      {notes.length === 0 ? (
        <div style={{
          padding: '32px 24px', borderRadius: 10,
          background: 'var(--v3-surface)', border: '1px dashed var(--v3-border-strong)',
          color: 'var(--v3-text-muted)', fontFamily: 'var(--font-body)',
          fontSize: 14, textAlign: 'center', lineHeight: 1.5,
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12
        }}>
          <FileText size={28} aria-hidden="true" color="var(--v3-text-muted)" />
          <div>No communications logged. Every call, text and site visit shows here in order.</div>
        </div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <AnimatePresence>
            {notes.map((n: any, i: any) => (
              <motion.li
                key={n.id}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ delay: Math.min(i * 0.03, 0.2), duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
                style={{
                  display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: 12,
                  padding: '12px 12px', borderRadius: 10,
                  background: 'var(--v3-surface)', border: '1px solid var(--v3-border)'
                }}
              >
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{
                    fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
                    color: 'var(--v3-text)', lineHeight: 1.45,
                    overflowWrap: 'anywhere'
                  }}>
                    {n.text || n.action || 'Note'}
                  </div>
                  <div style={{
                    fontFamily: 'var(--font-body)', fontSize: 12,
                    color: 'var(--v3-text-muted)',
                    fontVariantNumeric: 'tabular-nums'
                  }}>
                    {n.category || 'note'} · {dateAndTime(n.created_at)}
                  </div>
                  {n.user_id && <PostedByChip userId={n.user_id} verb="posted" style={{ marginTop: 2 }} />}
                </div>
                <button
                  type="button"
                  onClick={() => deleteTap.tap(n.id, () => { void remove(n) })}
                  aria-label={deleteTap.armedId === n.id ? 'Tap again to delete' : 'Delete note'}
                  title={deleteTap.armedId === n.id ? 'Tap again to delete. You can undo for a few seconds.' : 'Delete note'}
                  style={{
                    flexShrink: 0,
                    width: deleteTap.armedId === n.id ? 'auto' : 36, height: 36, padding: deleteTap.armedId === n.id ? '0 12px' : 0,
                    fontSize: 12, fontWeight: 700, fontFamily: 'var(--font-body)',
                    display: 'grid', placeItems: 'center',
                    borderRadius: 10,
                    background: 'transparent',
                    border: '1px solid transparent',
                    color: 'var(--v3-text-muted)',
                    cursor: 'pointer',
                    transition: 'color 160ms ease, background 160ms ease, border-color 160ms ease',
                    WebkitTapHighlightColor: 'transparent',
                    touchAction: 'manipulation'
                  }}
                  onMouseEnter={(ev) => {
                    if (!canHover) return
                    ev.currentTarget.style.color = 'var(--v3-danger-bright)'
                    ev.currentTarget.style.background = 'color-mix(in srgb, var(--v3-danger-bright) 10%, transparent)'
                    ev.currentTarget.style.borderColor = 'color-mix(in srgb, var(--v3-danger-bright) 30%, transparent)'
                  }}
                  onMouseLeave={(ev) => {
                    ev.currentTarget.style.color = 'var(--v3-text-muted)'
                    ev.currentTarget.style.background = 'transparent'
                    ev.currentTarget.style.borderColor = 'transparent'
                  }}
                >
                  {deleteTap.armedId === n.id ? 'Tap again to delete' : <Trash2 size={14} aria-hidden="true" />}
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  )
}
