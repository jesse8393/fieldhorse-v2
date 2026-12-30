import CompletionReview from './CompletionReview.tsx'
import { createUuid } from '../../lib/uuid.ts'
// Mark a job complete, /jobs/:id/complete (Phase 9, Task 13, D57). It took
// the place of the closeout sheet: the warranty, the customer's approval
// and a closing note, saved as the fh_closeouts row that moves the job to
// Closed. Opened on a closed job it shows the record on file to correct,
// with the certificate to download or send, and Reopen job, which deletes
// the record and asks with a second tap.

import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Button, Field, SkeletonRows } from '../../components/fh'
import CreateShell, { Choices } from '../new/CreateShell.tsx'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { supabase, authHeaders } from '../../lib/supabase.ts'
import {
  SIGNOFF_METHODS, WARRANTY_PRESETS,
  loadCloseout, saveCloseout, clearCloseout, snapshotJobTotals, closeoutBalance
} from '../../lib/closeout.ts'
import { keptWithoutName, signoffOnRecord } from '../../lib/closeoutSignoff.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { useEditDraft } from '../../lib/useEditDraft.ts'
import DraftRestored from '../../components/DraftRestored.tsx'
import { hapticError, hapticSuccess } from '../../lib/haptics.ts'
import { todayYmd } from '../../lib/dates.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { endSendIntent, sendIntent, sendKey, startSend, useSendInFlight } from '../../lib/invoiceSends.ts'
import { JobScreenFallback, SharedJobRedirect, money, useJobScreen } from './jobScreen.tsx'
import { useQuery } from '@tanstack/react-query'
import { jobInvoicesKey, readJobInvoices } from '../../lib/invoices.ts'
import { invoicedAmount } from '../../lib/moneyView.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import ArmedEmail, { armedEmailWords } from '../../components/money/ArmedEmail.tsx'
import { isNativeShell } from '../../lib/nativeShell.ts'

// The pdf chunk is large and only needed for a certificate.
async function loadPdf(): Promise<any> {
  return import('../../lib/pdf.js')
}

const WARRANTIES = WARRANTY_PRESETS.map((w) => ({ value: String(w.id), label: w.label }))

// One fact on one line: a label and a figure that never breaks inside
// itself. On a phone the facts are rows; from 600 px they are three tiles,
// and a figure still too wide for its tile is scaled down to fit (flows-ops-5).
function Fact({ label, value, owed = false }: { label: string; value: string; owed?: boolean }) {
  const ref = useFitWidth<HTMLElement>(value)
  return (
    <div className={`fhja-fact${owed ? ' fhja-fact--owed' : ''}`}>
      <dt>{label}</dt>
      <dd ref={ref}>{value}</dd>
    </div>
  )
}
const SIGNOFFS = SIGNOFF_METHODS.map((m) => ({ value: m.id, label: m.label }))

export default function JobComplete() {
  const { id } = useParams()
  const { user, data, home, goBack, shared } = useJobScreen(id)
  if (shared) return <SharedJobRedirect home={home} />
  if (!data.contact || data.loading) return <JobScreenFallback title="Mark complete" saveLabel="Mark complete" data={data} home={home} />
  return <CompleteForm key={data.contact.id} data={data} userId={user?.id} goBack={goBack} home={home} />
}

function CompleteForm({ data, userId, goBack, home }: { data: ReturnType<typeof useJobScreen>['data']; userId: string | undefined; goBack: () => void; home: string }) {
  // The parent renders this form only once the job is in.
  const contact = data.contact as NonNullable<typeof data.contact>
  // The job's own company, whoever builds its certificate (DATA-06).
  const documentProfile = useDocumentProfile(contact.org_id)
  const [loading, setLoading] = useState(true)
  const [existing, setExisting] = useState<any>(null)
  const [totals, setTotals] = useState({ paid: 0, photoCount: 0, approvedCO: 0 })
  const [warrantyStart, setWarrantyStart] = useState(todayYmd())
  const [warrantyMonths, setWarrantyMonths] = useState('12')
  // No sign off until the owner says how the customer approved: a default
  // recorded "signed off (verbal)" for jobs nobody approved (flows-ops-24).
  const [signoffMethod, setSignoffMethod] = useState('')
  const [signoffName, setSignoffName] = useState('')
  // The closing note stays on the device until the closeout is saved, so a
  // reload keeps it (D23). It starts from the closeout on file, once read.
  // When the closeout could not be read, the note on file is not known, so
  // a kept note is neither compared with a guess nor written over.
  const [readFailed, setReadFailed] = useState(false)
  const closing = useEditDraft(loading || readFailed ? null : `edit:closeout:${contact.id}`, { notes: existing?.notes || '' })
  const notes = closing.form.notes
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  // The certificate email is kept app wide (lib/invoiceSends), not in this
  // screen: leave the closeout while it is still going out and come back,
  // and it is still busy.
  const certificateOut = useSendInFlight(sendKey.certificate(contact.id))
  const [error, setError] = useState<string | undefined>()
  const reopenTap = useSecondTap()
  // Send certificate emails the customer, so it asks with the second tap
  // every send to a customer takes (flows-ops-x2): the first tap names the
  // address on the button, the second sends it there.
  const certTap = useSecondTap()
  const recipientEmail = (contact.email || '').trim()
  const certArmed = certTap.armed && !!recipientEmail && !certificateOut

  useEffect(() => {
    let alive = true
    setLoading(true)
    setReadFailed(false)
    void Promise.all([
      loadCloseout({ userId, contactId: contact.id }).then(
        (row) => ({ row, failed: false }),
        () => ({ row: null, failed: true }),
      ),
      snapshotJobTotals({ userId, contactId: contact.id })
    ]).then(([{ row, failed }, snap]) => {
      if (!alive) return
      setReadFailed(failed)
      setExisting(row || null)
      setTotals(snap)
      if (row) {
        setWarrantyStart(row.warranty_start_date || todayYmd())
        setWarrantyMonths(String(row.warranty_months ?? 12))
        // Verbal with no name was closed without a sign off; any other
        // method stays, with or without a name.
        const signoff = signoffOnRecord(row)
        setSignoffMethod(signoff.method)
        setSignoffName(signoff.name)
      }
      setLoading(false)
    }).catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [userId, contact.id])

  const onFile = !!existing
  // What has been invoiced, the job's invoices read under the job page's own
  // key, so the closeout reads Contract, Invoiced, Paid and Balance as every
  // money screen does (flows-ops-8).
  const invoicesQuery = useQuery({ queryKey: jobInvoicesKey(contact.id), queryFn: () => readJobInvoices(contact.id) })
  const invoiced = invoicesQuery.data ? money(invoicedAmount(invoicesQuery.data)) : invoicesQuery.isError ? 'Not loaded' : 'Loading'
  const contractTotal = Number(contact.amount || 0) + Number(totals.approvedCO || 0)
  const balance = closeoutBalance(contact.amount, totals.approvedCO, totals.paid)
  const title = onFile ? 'Closeout on file' : 'Mark this job complete'

  async function save() {
    if (saving || loading) return
    // A method on file with no name, from before a name was asked for, can
    // be saved again as it is.
    if (signoffMethod && !signoffName.trim() && !keptWithoutName(existing, signoffMethod, signoffName)) {
      hapticError()
      setError(signoffMethod === 'signature_typed'
        ? 'A typed signature needs the customer name.'
        : 'Add who approved it, or tap the method again if nobody signed off.')
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      await saveCloseout({
        userId,
        contact,
        payload: {
          warranty_start_date: warrantyStart || null,
          warranty_months: Number(warrantyMonths) || 0,
          signoff_method: signoffMethod,
          signoff_name: signoffMethod ? signoffName : '',
          notes
        }
      })
      hapticSuccess()
      closing.done()
      toastSuccess(
        onFile ? 'Closeout updated' : 'Job marked complete',
        !signoffMethod ? 'No customer sign off recorded'
          : signoffName.trim() ? `Signed off by ${signoffName.trim()}`
          : `Customer signed off (${signoffMethod.replace('_', ' ')})`
      )
      await data.fetchAll()
      goBack()
    } catch (e) {
      hapticError()
      const message = plainError(e, 'The closeout was not saved. Try again.', { kept: true })
      setError(message)
      toastError("Couldn't save closeout", message)
      setSaving(false)
    }
  }

  // Reopen deletes the record and moves the job back, so it asks with a
  // second tap on the same button (D57).
  function reopen() {
    if (!onFile || saving || busy) return
    reopenTap.tap(() => {
      void (async () => {
        setBusy(true)
        try {
          await clearCloseout({ userId, contact, reopenTo: 'job' })
          hapticSuccess()
          toastSuccess('Job reopened', 'Back on the active board')
          await data.fetchAll()
          goBack()
        } catch (e) {
          hapticError()
          toastError("Couldn't reopen", plainError(e, 'Try again.'))
          setBusy(false)
        }
      })()
    })
  }

  async function companyPayload() {
    const profile = await documentProfile.load()
    return {
      name: profile?.company_name || profile?.full_name || 'My Company',
      address: profile?.company_address || '',
      phone: profile?.company_phone || '',
      email: profile?.company_email || (profile as any)?.email || '',
      website: profile?.company_website || '',
      logo_url: profile?.logo_url || null,
      brand_accent_hex: profile?.brand_accent_hex || null,
      license_number: profile?.license_number || '',
      insured_text: profile?.insured_text || ''
    }
  }

  async function downloadCertificate() {
    if (!onFile || busy) return
    setBusy(true)
    try {
      const { generateCertificate, downloadPdf } = await loadPdf()
      const result = await generateCertificate({ company: await companyPayload(), contact, closeout: existing })
      downloadPdf(result)
      hapticSuccess()
      toastSuccess('Certificate ready', result.filename)
    } catch (e) {
      hapticError()
      toastError("Couldn't build certificate", plainError(e, 'Try again.'))
    } finally {
      setBusy(false)
    }
  }

  // With no address on file the tap says so at once; with one, the first
  // tap names it and the second sends.
  function onCertificateTap() {
    if (!onFile || busy || !userId) return
    if (!recipientEmail) {
      void sendCertificate()
      return
    }
    certTap.tap(() => { void sendCertificate() })
  }

  async function sendCertificate() {
    if (!onFile || busy || !userId) return
    const recipient = recipientEmail
    if (!recipient) {
      hapticError()
      toastError('Add a customer email first', 'Open the customer to add an email, then send again.')
      return
    }
    const key = sendKey.certificate(contact.id)
    const end = startSend(key)
    if (!end) return
    let sent = false
    setBusy(true)
    try {
      // The PDF is built here and saved to job-files, so the server can
      // attach it; the row on fh_job_files shows it on the Files tab. One
      // send id per send, kept with the PDF the first try uploaded for every
      // retry until the email goes out or the closeout or recipient change,
      // so the customer gets one email (lib/invoiceSends).
      const { generateCertificate, downloadPdf } = await loadPdf()
      const build = async () => generateCertificate({ company: await companyPayload(), contact, closeout: existing })
      const intent = sendIntent(key, JSON.stringify([recipient, existing]))
      let result: any = null
      let file = intent.upload
      if (!file) {
        result = await build()
        const blob = result.doc.output('blob')
        const rowId = createUuid()
        const path = `${userId}/${contact.id}/${rowId}.pdf`
        const { error: upErr } = await supabase.storage.from('job-files').upload(path, blob, { upsert: false, contentType: 'application/pdf' })
        if (upErr) throw new Error(plainError(upErr, 'The certificate PDF could not be saved, so nothing was sent. Try again.'))
        file = { path, filename: result.filename as string }
        intent.upload = file
        try {
          await supabase.from('fh_job_files').insert({
            id: rowId, user_id: userId, job_id: contact.id, filename: result.filename,
            storage_path: path, mime_type: 'application/pdf', size_bytes: blob.size || 0, kind: 'file'
          })
        } catch { /* the file itself landed; the send does not need the index row */ }
      }
      const sendRes = await fetch('/api/send-certificate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          contact_id: contact.id, sender_user_id: userId, recipient_email: recipient,
          recipient_name: contact.name || null, storage_path: file.path, filename: file.filename, send_id: intent.id
        })
      })
      const sendBody = await sendRes.json().catch(() => ({}))
      if (sendRes.status === 503 && sendBody?.error === 'sender_not_configured') {
        toastError('Email is not set up yet', 'The PDF is saved to Files. Share it from there.')
        downloadPdf(result ?? await build())
        return
      }
      if (!sendRes.ok || !sendBody?.ok) throw new Error(plainError({ ...sendBody, status: sendRes.status }, 'The certificate was not sent. Try again.'))
      endSendIntent(key, intent)
      sent = true
      hapticSuccess()
      toastSuccess(`Certificate sent to ${recipient}`, file.filename)
    } catch (e) {
      hapticError()
      toastError("Couldn't send certificate", plainError(e, 'The certificate was not sent. Try again.'))
    } finally {
      end(sent)
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <CreateShell title="Mark complete" saveLabel="Mark complete" saveDisabled backTo={home} onSave={() => {}}>
        <SkeletonRows rows={4} label="Loading the closeout" />
      </CreateShell>
    )
  }

  return (
    <CreateShell
      title={title}
      saveLabel={onFile ? 'Save closeout' : 'Mark complete'}
      saving={saving}
      error={error}
      backTo={home}
      onSave={save}
    >
      <p className="fhja-lede">
        {onFile
          ? `The record for ${contact.name || 'this job'}. Correct it here, or reopen the job to put it back on the board.`
          : `Closes ${contact.name || 'this job'} and records the warranty and any customer approval.`}
      </p>
      <dl className="fhja-facts">
        <Fact label="Contract" value={money(contractTotal)} />
        <Fact label="Invoiced" value={invoiced} />
        <Fact label="Paid" value={money(totals.paid)} />
        {balance > 0
          ? <Fact label="Balance" value={money(balance)} owed />
          : <Fact label="Photos" value={String(totals.photoCount)} />}
      </dl>
      {balance > 0 && (
        <p className="fhja-owed">
          {onFile
            ? `${money(balance)} is still owed. Closing the job did not mark it paid.`
            : `${money(balance)} is still owed. Marking the job complete does not mark it paid.`}
        </p>
      )}
      {!readFailed && <CompletionReview home={home} saved={existing} methods={SIGNOFF_METHODS} />}
      <Choices label="Warranty" options={WARRANTIES} value={warrantyMonths} onChange={(v) => setWarrantyMonths(v || warrantyMonths)} />
      {Number(warrantyMonths) > 0 && (
        <Field label="Warranty starts" type="date" value={warrantyStart} onChange={(e) => setWarrantyStart(e.target.value)} />
      )}
      {/* None pressed means no sign off. A tap on how the customer
          approved fills in the customer, a tap on it again clears it. */}
      <Choices
        label="Customer approval"
        options={SIGNOFFS}
        value={signoffMethod}
        onChange={(v) => {
          setSignoffMethod(v)
          setError(undefined)
          if (v && !signoffName.trim()) setSignoffName(contact.name || '')
        }}
      />
      {signoffMethod ? (
        <Field
          label={signoffMethod === 'signature_typed' ? 'Customer name, as signed' : 'Approved by'}
          value={signoffName}
          autoComplete="off"
          // A method kept from a record that names nobody does not suggest
          // the customer, so the screen says what the certificate says.
          placeholder={keptWithoutName(existing, signoffMethod, signoffName) ? 'Not recorded' : contact.name || 'Customer name'}
          error={error && !signoffName.trim() ? error : undefined}
          onChange={(e) => { setSignoffName(e.target.value); setError(undefined) }}
        />
      ) : (
        <p className="fhja-hint">No customer sign off recorded. Tap how they approved, if they did.</p>
      )}
      {closing.restored && <DraftRestored onDiscard={closing.discard} />}
      <Field label="Closing note" multiline rows={3} value={notes} placeholder="Punch list done, keys handed over" onChange={(e) => closing.set('notes', e.target.value)} />
      {onFile && (
        <>
          {/* Armed, Send certificate takes the whole row so the address
              reads in full, and Download moves under it. */}
          <div className={`fhja-pair${certArmed ? ' is-armed' : ''}`}>
            <Button variant="secondary" disabled={busy || certificateOut} onClick={() => { void downloadCertificate() }}>{isNativeShell() ? 'Share certificate' : 'Download certificate'}</Button>
            <Button
              variant="secondary"
              disabled={busy}
              loading={certificateOut}
              title={recipientEmail ? `Email to ${recipientEmail}. Asks for a second tap first.` : 'No customer email on file'}
              aria-label={certArmed ? armedEmailWords(recipientEmail) : undefined}
              onClick={onCertificateTap}
            >
              {certArmed ? <ArmedEmail email={recipientEmail} /> : 'Send certificate'}
            </Button>
          </div>
          <div className="fhja-danger">
            <Button variant="destructive" block disabled={busy} onClick={reopen}>
              {reopenTap.armed ? 'Tap again to reopen' : 'Reopen job'}
            </Button>
            {reopenTap.armed && (
              <p className="fhja-danger__why">It moves back to Jobs, and its closeout record is deleted, with the sign off, warranty and closing notes.</p>
            )}
          </div>
        </>
      )}
    </CreateShell>
  )
}
