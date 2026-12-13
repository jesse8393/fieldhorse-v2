// Preview as the customer, /quotes/:id/preview (Phase 9, Task 10, D57):
// the customer's view of the quote, drawn in the app from the saved lines.
// It never mints a link or calls a send route. While the lines load it
// waits, and when their read failed it says so with Try again, never a
// proposal with no lines. Download the PDF saves the same document.
//
// The preview ends with the quote's own next step (QuoteNextStep.tsx): the
// person who just read the proposal sends it from here instead of going
// Back to find the button. It is the same component over the same state as
// the quote's capsule, so the two can never send the same quote twice.
//
// While the next step is an email, an optional note for the customer sits
// above it and goes into the email, after the greeting and above the
// total (first-impression-22). Left empty, the email reads as it always did.

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { readApprovedDocument } from './approvedDocument.ts'
import { useParams } from 'react-router-dom'
import { Button, Field, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useLinkedClientEmail } from '../../lib/queries.ts'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { buildQuoteView, previewAsName } from '../../lib/quoteView.ts'
import { recordRoute } from '../../lib/records.ts'
import { toastSuccess } from '../../lib/toast.ts'
import { isNativeShell } from '../../lib/nativeShell.ts'
import { DocumentPreviewPane, loadPreviewPhotos } from '../ContactDetail/sections/DocumentPreviewPane.tsx'
import { useQuoteItems } from '../ContactDetail/sections/QuoteItems.tsx'
import QuoteHeader from './QuoteHeader.tsx'
import { useQuote } from './useQuote.ts'
import { quoteAsContact, type QuoteWithClient } from './quoteShape.ts'
import { buildQuotePdf, companyFromProfile, downloadQuotePdf, legacyContactId } from './quoteDocument.ts'
import { QuoteNextStepCard, useQuoteNextStep, useQuoteRun } from './QuoteNextStep.tsx'
import './quotes.css'

export default function QuotePreview() {
  const { id = '' } = useParams()
  const state = useQuote(id)
  const home = recordRoute('quote', id)
  if (state.status !== 'ready') {
    return (
      <div className="fhqt-page">
        <QuoteHeader kicker="Quote preview" home={home} />
        {state.status === 'loading' ? (
          <div className="fhqt-loading"><SkeletonRows rows={4} label="Loading the quote" /></div>
        ) : state.status === 'missing' ? (
          <DataErrorState title="This quote is gone" message="It may have been deleted." actionLabel="" />
        ) : (
          <DataErrorState title="Couldn't load the quote" message="Check your connection and try again." actionLabel="Try again" onRetry={() => { void state.refresh() }} />
        )}
      </div>
    )
  }
  return <Preview key={state.quote.id} quote={state.quote} home={home} refresh={state.refresh} />
}

function Preview({ quote, home, refresh }: { quote: QuoteWithClient; home: string; refresh: () => Promise<void> }) {
  const { user } = useAuth()
  // The quote's own company, whoever previews it (DATA-06).
  const documentProfile = useDocumentProfile(quote.org_id)
  const userId = user?.id
  const items = useQuoteItems({ quoteId: quote.id, userId })
  const approved = useQuery({
    queryKey: ['quoteDocument', quote.id, quote.approved_version_id, quote.updated_at],
    queryFn: () => readApprovedDocument(quote),
    enabled: quote.status === 'approved',
    retry: false
  })
  const saved = quote.status === 'approved' ? approved.data : null
  const approvalFailed = quote.status === 'approved' && approved.isError
  const linesFailed = approvalFailed || (!saved && !items.loading && items.failed && !items.loaded)
  const company = useMemo(() => ({ ...companyFromProfile(documentProfile.profile), ...saved?.company }), [documentProfile.profile, saved])
  const linked = useLinkedClientEmail(quote.client_id)
  const email = linked.data ?? null
  const contact = useMemo(() => ({ ...quoteAsContact(quote, email), ...saved?.fields }), [quote, email, saved])
  const who = previewAsName(contact.name)

  // Photos for the cover and the scope sections, from the job the quote came
  // from or became, best effort.
  const [photos, setPhotos] = useState<any[]>([])
  const [photosLoading, setPhotosLoading] = useState(false)
  const source = legacyContactId(quote)
  useEffect(() => {
    if (!source || !userId) return
    let alive = true
    setPhotosLoading(true)
    loadPreviewPhotos(source, userId)
      .catch(() => [])
      .then((list) => {
        if (!alive) return
        setPhotos(list || [])
        setPhotosLoading(false)
      })
    return () => { alive = false }
  }, [source, userId])

  // The quote's next step, the same one its capsule shows.
  const runner = useQuoteRun(userId)
  const canSend = useMemo(() => buildQuoteView(items.rows).canSend, [items.rows])
  const [note, setNote] = useState('')
  const next = useQuoteNextStep({
    quote, refresh, userId, runner, documentProfile,
    lines: { rows: items.rows, loading: items.loading, failed: linesFailed, canSend, lineSaving: false, switchSaving: false },
    message: note
  })
  // The note shows only while the next step sends the quote by email.
  const emails = next.step.canGoOut && (next.step.primary?.action === 'send' || next.step.quiet?.action === 'send')

  const download = () => runner.run('download', async () => {
    const result = await buildQuotePdf({ quote, company: companyFromProfile(await documentProfile.load()), userId: userId as string, recipientEmail: email })
    await downloadQuotePdf(result)
    // Inside the phone app the share sheet is the answer: nothing was downloaded.
    if (!isNativeShell()) toastSuccess('Quote downloaded', result.filename)
  }, isNativeShell() ? "Couldn't share the PDF" : "Couldn't download")

  return (
    <div className="fhqt-page">
      <QuoteHeader kicker="Quote" home={home} />
      <h1 className="fhqt-title" tabIndex={-1}>Quote preview</h1>
      <p className="fhqt-sub">This is what {who} sees. Nothing is sent.</p>
      <div className="fhqt-preview">
        <DocumentPreviewPane
          bare
          company={company}
          contact={contact}
          items={saved?.items || items.rows}
          recordedApproval={saved?.approval || null}
          paymentJobId={quote.job_id}
          photos={photos}
          loading={approved.isLoading || (!saved && items.loading) || photosLoading}
          failed={linesFailed}
          onRetry={() => { if (approvalFailed) void approved.refetch(); else void items.fetchRows() }}
        />
      </div>
      <div className="fhqt-foot">
        {emails && (
          <Field
            multiline
            rows={3}
            maxLength={2000}
            label="Note for the customer (optional)"
            helper="Goes in the email, above the total and the link."
            value={note}
            disabled={next.waiting}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
        <QuoteNextStepCard api={next} />
        <Button variant="secondary" size="md" block loading={runner.busy === 'download'} disabled={next.waiting || linesFailed} onClick={() => void download()}>
          {isNativeShell() ? 'Share the PDF' : 'Download the PDF'}
        </Button>
      </div>
    </div>
  )
}
