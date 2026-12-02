// src/components/public/KeepCopy.tsx
//
// "Print or save as PDF" at the top of a customer's quote, invoice, change
// order or statement (/p/:token). A customer had no way to keep a copy of
// what they were sent or signed (first-impression-15). The browser's own
// print opens, where Save as PDF keeps a file on any phone or computer, and
// the page's print rules (customer-page.css) leave out the approval form,
// the pay card and the page's own buttons, so the copy is the document
// with its approval, if any, and nothing to tap.

import { Printer } from 'lucide-react'
import { Icon } from '../fh'
import './customer-page.css'

export const KEEP_COPY_LABEL = 'Print or save as PDF'

export function printCopy() {
  window.print()
}

export default function KeepCopy() {
  return (
    <div className="pd-keep">
      <button type="button" className="pd-keep__button" onClick={printCopy}>
        <Icon icon={Printer} size={18} />
        {KEEP_COPY_LABEL}
      </button>
    </div>
  )
}
