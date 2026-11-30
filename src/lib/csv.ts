// Shared CSV building + download. Extracted from SnowInvoicesBuild /
// SnowClientsBuild (audit: the escaping and Blob-download ritual was
// duplicated verbatim, an escaping fix must land once, not twice).

import { isNativeShell, saveFileNatively } from './nativeShell.ts'

/** RFC-4180-style field escaping: quote when the value contains a
 *  delimiter, quote, or line break; double any embedded quotes.
 *
 *  Formula injection guard: names and notes can come from the public
 *  lead webhook or an import, and a cell such as =HYPERLINK(...) runs
 *  as a formula when the export is opened in Excel or Sheets. Text that
 *  starts with = + - @ or a tab or line break gets a leading apostrophe
 *  so it opens as plain text. Plain numbers such as -150.00 are left
 *  alone so money columns stay numeric. */
export function escapeCsvField(v: unknown): string {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r\n]/.test(s) && !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Assemble a CSV string from a header row + data rows. Cells are
 *  escaped here, pass raw values. */
export function buildCsv(header: string[], rows: unknown[][]): string {
  const lines = [header.map(escapeCsvField).join(',')]
  for (const row of rows) lines.push(row.map(escapeCsvField).join(','))
  return lines.join('\n')
}

/** Trigger a client-side download of a CSV string. Inside the phone
 *  app the file goes to the share sheet instead. */
export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  if (isNativeShell()) {
    void saveFileNatively(filename, 'text/csv', blob)
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
