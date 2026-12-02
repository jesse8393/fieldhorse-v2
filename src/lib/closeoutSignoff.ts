// What a closeout on file says about the customer's sign off (flows-ops-24).
//
// fh_closeouts requires a method, so a job closed with no sign off stores
// the column's default, 'verbal', with no name. Only that pair means nobody
// signed off. Any other method was chosen by someone and stays, with or
// without a name: before a name was asked for, In person, Text or Email
// could be saved with the name left blank.
//
// Pure, so Mark complete, the activity note and the certificate read a
// record the same way.

/** The method the table stores when nobody signed off. */
export const NO_SIGNOFF_METHOD = 'verbal'

export type SignoffOnRecord = {
  /** How the customer approved; empty when nobody signed off. */
  method: string
  /** Who approved; may be empty when a method was recorded without one. */
  name: string
}

export function signoffOnRecord(
  row: { signoff_method?: string | null; signoff_name?: string | null } | null | undefined
): SignoffOnRecord {
  const name = String(row?.signoff_name ?? '').trim()
  const method = String(row?.signoff_method ?? '').trim()
  if (!name && (!method || method === NO_SIGNOFF_METHOD)) return { method: '', name: '' }
  return { method: method || NO_SIGNOFF_METHOD, name }
}

/**
 * True while the form still holds the method on file that was saved with no
 * name, and no name has been typed. That record can be saved again as it
 * is, and the empty name must not suggest anyone: the record names nobody.
 */
export function keptWithoutName(
  row: { signoff_method?: string | null; signoff_name?: string | null } | null | undefined,
  method: string,
  name: string
): boolean {
  const onRecord = signoffOnRecord(row)
  return !!method && !name.trim() && !onRecord.name && method === onRecord.method
}
