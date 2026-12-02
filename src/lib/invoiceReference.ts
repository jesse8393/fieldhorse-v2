import { invoiceNumber, invoiceNumberFromSequence } from '../components/documents/numbers.ts'

type ReferencedInvoice = {
  id: string
  sequence_number?: number | null
  doc_number?: string | null
  contact_id?: string | null
  client_id?: string | null
  issued_at?: string | null
  created_at?: string | null
}

/**
 * The invoice's number as the customer reads it on the PDF and the
 * customer link (PCC-2D3E-01), so a number a customer calls about can be
 * found in the app (formats-1). The PDF seeds it from the job, or from the
 * client for an invoice billed to the client directly, and so does this.
 * `companyName` is the company the document is printed for.
 */
export function invoiceReference(invoice: ReferencedInvoice, companyName?: string | null): string {
  if (invoice.doc_number?.trim()) return invoice.doc_number.trim()
  const seed = invoice.contact_id || invoice.client_id || invoice.id
  if (invoice.sequence_number) return invoiceNumberFromSequence(companyName, invoice.sequence_number, seed)
  // With no sequence the printed number is the same for every invoice on
  // the job, so the short id tells two of them apart.
  return `${invoiceNumber(companyName, seed, invoice.issued_at || invoice.created_at)} · ${String(invoice.id).slice(0, 8)}`
}

/**
 * The job tail and sequence of a typed invoice number ("PCC-2D3E-01" gives
 * tail "2D3E" and sequence 1), or null when the text is not one.
 */
export function parseInvoiceReference(text: string): { tail: string; sequence: number } | null {
  const m = /^\s*[A-Za-z]{2,3}-([A-Za-z0-9]{1,4})-(\d{1,3})\s*$/.exec(String(text || ''))
  if (!m) return null
  const sequence = Number(m[2])
  return sequence > 0 ? { tail: m[1].toUpperCase(), sequence } : null
}

/**
 * What a typed invoice number asks for, whole or in part: the sequences it
 * may end in and its letters and digits run together, or null when the
 * text cannot be one. "TTLE-02", "rcc ttle 02" and "RCCTTLE02" all end in
 * sequence 2 and are found in RCC-TTLE-02 (nav-copy-13). A bare number
 * ("1042") is too thin to name an invoice, so it needs a letter or a
 * second part.
 */
export function invoiceNumberQuery(text: string): { sequences: number[]; needle: string } | null {
  const t = String(text || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9\s#.-]*$/.test(t)) return null
  const needle = t.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const digits = /(\d+)$/.exec(needle)?.[1]
  if (!digits || needle.length < 3) return null
  if (!/[A-Z]/.test(needle) && t.split(/[\s#.-]+/).filter(Boolean).length < 2) return null
  // The printed sequence is two digits or more (01, 12, 104), and the job
  // tag before it may end in digits too, so try the last one, two and three.
  const sequences = new Set<number>()
  for (let n = 1; n <= Math.min(3, digits.length); n += 1) {
    const sequence = Number(digits.slice(-n))
    if (sequence > 0) sequences.add(sequence)
  }
  return sequences.size ? { sequences: [...sequences], needle } : null
}

/** True when `reference` holds the letters and digits of a typed number, ignoring dashes and spaces. */
export function invoiceNumberMatches(reference: string, needle: string): boolean {
  return Boolean(needle) && reference.replace(/[^A-Za-z0-9]/g, '').toUpperCase().includes(needle)
}
