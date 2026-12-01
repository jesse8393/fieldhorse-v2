// src/components/public/DocumentLoading.tsx
//
// What a customer sees while their link loads (/p/:token): a cream page
// with the shape of a letter on it, and the words "Loading your document",
// announced to a screen reader. It names no one, since the page cannot
// know the contractor before the link is read, and never the app: the
// page belongs to the contractor.
//
// Two things draw it. App.tsx shows DocumentLoadingPage while the code for
// the page itself is on its way (before this, a customer link opened on the
// app's own full screen brand mark). PublicDoc shows DocumentLoading on the
// same ground while it reads the link, so the two are one unbroken screen.
//
// Kept small on purpose: it ships with the first code the browser runs.

import { useEffect } from 'react'
import './document-loading.css'

export default function DocumentLoading() {
  return (
    <div className="pdl" role="status" aria-live="polite">
      <p className="pdl__label">Loading your document</p>
      <div className="pdl__paper" aria-hidden="true">
        {/* Letterhead: who it is from, and the document's number and date. */}
        <div className="pdl__row">
          <span className="pdl__bar pdl__bar--name" />
          <span className="pdl__bar pdl__bar--tag" />
        </div>
        <span className="pdl__bar pdl__bar--line" />
        <hr className="pdl__rule" />
        {/* The job, and the total. */}
        <span className="pdl__bar pdl__bar--title" />
        <span className="pdl__bar pdl__bar--total" />
        <hr className="pdl__rule" />
        {/* Three lines, each with its amount. */}
        {[0, 1, 2].map((i) => (
          <div className="pdl__row" key={i}>
            <span className="pdl__bar pdl__bar--item" />
            <span className="pdl__bar pdl__bar--amount" />
          </div>
        ))}
      </div>
    </div>
  )
}

/** The whole screen, for the moment before the page's own code has loaded. */
export function DocumentLoadingPage() {
  // Until the document names its sender the tab names no one, never the app
  // (PublicDoc sets the same word, then the contractor's name).
  useEffect(() => { document.title = 'Document' }, [])
  return (
    <main className="pdl-ground">
      <DocumentLoading />
    </main>
  )
}
