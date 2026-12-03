// Undo after Void (states-18), the same on every screen that voids an
// invoice: the invoice's own screen and a job's Invoices list. Voiding
// changes only the invoice's status, so Undo can put it back honestly; it
// does so only while the invoice is still void (restoreVoidedInvoice), and
// says so when something else changed it since.

import { restoreVoidedInvoice } from '../../lib/invoices.ts'
import { toastError, toastSuccess, toastUndo } from '../../lib/toast.ts'
import { plainError } from '../../lib/serviceErrors.ts'

export function toastVoided({ invoiceId, before, name, onRestored }: {
  invoiceId: string
  /** The status the invoice had before it was voided, which Undo puts back. */
  before: string
  /** How the invoice is named in the message, such as its number; "It" when left out. */
  name?: string
  /** After Undo has put it back: read what showed it again. */
  onRestored: () => void
}) {
  toastUndo('Invoice voided', {
    description: `${name || 'It'} no longer asks for payment.`,
    onUndo: async () => {
      const { error, restored } = await restoreVoidedInvoice(invoiceId, before)
      if (error || !restored) {
        toastError("Couldn't restore the invoice", error ? plainError(error, 'It is still void. Try again.') : 'It changed since it was voided, so it was left as it is.')
        return
      }
      toastSuccess('Invoice restored', before === 'draft' ? 'It is a draft again.' : 'It asks for payment again.')
      onRestored()
    }
  })
}
