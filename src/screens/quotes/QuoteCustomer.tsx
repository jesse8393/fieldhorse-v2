// Change customer (flows-sales-17): a draft made for the wrong customer is
// moved to the right one, with its lines, scope and terms, instead of being
// deleted and built again. Only a draft: once a quote has gone out its
// customer has the link. The row opens an editor where it stands, with the
// same customer field the create screens use; nothing opens over the page.

import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button, Icon, Row } from '../../components/fh'
import ClientField, { resolveClientId, type ClientFieldValue } from '../../components/ClientField.tsx'
import { toastSuccess } from '../../lib/toast.ts'
import { invalidateAfterQuoteWrite } from '../../lib/quotes.ts'
import type { QuoteRun } from './QuoteNextStep.tsx'
import type { QuoteWithClient } from './quoteShape.ts'
import type { useQuote } from './useQuote.ts'
import { useQueryClient } from '@tanstack/react-query'
import '../new/new.css'
import './quotes.css'

const EMPTY: ClientFieldValue = { text: '', picked: null }

type Props = {
  quote: QuoteWithClient
  userId: string | undefined
  orgId: string | null
  runner: QuoteRun
  patch: ReturnType<typeof useQuote>['patch']
  refresh: () => Promise<void>
}

export default function QuoteCustomer({ quote, userId, orgId, runner, patch, refresh }: Props) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<ClientFieldValue>(EMPTY)
  const [error, setError] = useState('')
  const name = quote.fh_clients?.name || 'no customer'
  const { busy, run } = runner

  // The row comes back where the editor was and takes the focus again, once
  // the editor has left the page (a save closes it after its write).
  const [refocus, setRefocus] = useState(false)
  useEffect(() => {
    if (!refocus || open) return
    setRefocus(false)
    document.querySelector<HTMLElement>('.fhqt-customer .fhc-row__main')?.focus({ preventScroll: true })
  }, [refocus, open])

  function close() {
    setOpen(false)
    setValue(EMPTY)
    setError('')
    setRefocus(true)
  }

  function save() {
    if (!userId) return
    if (!value.text.trim()) { setError('Enter a customer.'); return }
    void run('customer', async () => {
      const picked = await resolveClientId(value, { userId, orgId })
      if (!picked) throw new Error('Enter a customer.')
      if (picked.id !== quote.client_id) {
        const { error: failed } = await patch({ client_id: picked.id })
        // patch already said why it failed; keep what was typed for a retry.
        if (failed) return
        await refresh()
        invalidateAfterQuoteWrite(queryClient, { clientId: picked.id })
        toastSuccess('Customer changed', `This draft is for ${picked.name} now.`)
      }
      close()
    }, "Couldn't change the customer")
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close() }
  }

  if (!open) {
    return (
      <Row
        as="li"
        className="fhqt-customer"
        title="Change customer"
        subline={`This draft is for ${name}. The lines stay.`}
        next={<Icon icon={ChevronRight} size={18} className="fhqt-chevron" />}
        disabled={busy !== null}
        onClick={() => setOpen(true)}
      />
    )
  }
  return (
    <li className="fhqt-edit">
      <form aria-label="Change customer" className="fhqt-form" noValidate onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); save() }}>
        <h3 className="fhqt-form__title">Change customer</h3>
        <ClientField userId={userId} label="Customer" value={value} error={error} autoFocus onChange={(next) => { setValue(next); setError('') }} />
        <div className="fhqt-form__actions">
          <Button type="submit" variant="secondary" block loading={busy === 'customer'} disabled={busy !== null && busy !== 'customer'}>Save customer</Button>
          <Button variant="quiet" block onClick={close}>Cancel</Button>
        </div>
      </form>
    </li>
  )
}
