// What a quote's row says under the customer, in every list of quotes (the
// Quotes list and the Quotes tab on Jobs): the work, then how long it has
// waited and when it runs out, from lib/quoteListView.ts (flows-sales-13).
// One that runs out within three days, or has, reads in the danger tone.

import { cx } from '../../components/fh/cx.ts'
import { quoteRowWhat, quoteWaitLine } from '../../lib/quoteListView.ts'
import type { QuoteWithClient } from './quoteShape.ts'
import './quoteRowSubline.css'

export default function QuoteRowSubline({ quote, now }: { quote: QuoteWithClient; now: number }) {
  const what = quoteRowWhat(quote)
  const wait = quoteWaitLine(quote, now)
  if (!wait) return <>{what}</>
  return <><span className="fhqt-wait__what">{what}</span><span className={cx('fhqt-wait', wait.soon && 'is-soon')}>{wait.text}</span></>
}
