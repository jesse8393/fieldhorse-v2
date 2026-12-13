import { useRef, useState } from 'react'
import { Button, Field } from '../../components/fh'
import { toCents } from '../../lib/cents.ts'
import { marginPercent, moneyExact } from '../../lib/format.ts'
import {
  blankForecast, projectFinish, readForecast, remainingFields, validForecastAmount, writeForecast,
  type ForecastInputs, type SavedForecast
} from '../../lib/jobForecast.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import './job-forecast.css'

const labels = {
  budget: 'Total job cost budget',
  spent: 'Costs so far',
  materials: 'Materials',
  labor: 'Labor',
  subs: 'Extra subs',
  other: 'Other costs'
}

type ForecastProps = {
  storageKey: string
  contract: number | null
  recorded: number | null
}

export default function JobForecast({ storageKey, contract, recorded }: ForecastProps) {
  const [{ saved, error }, setStored] = useState(() => readForecast(storageKey))
  const [draft, setDraft] = useState<ForecastInputs | null>(null)
  const [tried, setTried] = useState(false)
  const opener = useRef<HTMLButtonElement | HTMLAnchorElement>(null)
  const clear = useSecondTap()
  const current = draft ?? saved?.inputs
  const changed = saved && toCents(saved.recorded) !== toCents(recorded)
  const estimate = current && (!changed || draft) ? projectFinish(contract, recorded, current) : null
  const hasCosts = remainingFields.some(key => draft?.[key])
  const hasRecorded = toCents(recorded) > 0

  function close() {
    setTried(false)
    setDraft(null)
    opener.current?.focus()
  }

  function persist(next: SavedForecast | null) {
    if (!writeForecast(storageKey, next)) {
      setStored({ saved, error: next ? 'Could not save on this device. Check your storage and try again.' : 'Could not remove this forecast. Try again.' })
      return
    }
    setStored({ saved: next, error: '' })
    close()
  }

  function field(key: keyof ForecastInputs) {
    if (!draft) return null
    return (
      <Field
        key={key}
        label={labels[key]}
        money
        required={key === 'spent'}
        helper={key === 'spent' ? 'Include unlogged costs. Enter 0 if none.' : undefined}
        autoComplete="off"
        placeholder={key === 'budget' ? 'Optional' : '0.00'}
        value={draft[key]}
        error={tried && key === 'spent' && !draft[key] ? 'Enter costs so far, even if zero.'
          : tried && !validForecastAmount(draft[key]) ? 'Use zero or more, with up to two decimal places.' : undefined}
        onChange={event => setDraft({ ...draft, [key]: event.currentTarget.value })}
      />
    )
  }

  return (
    <section className="fh-job-forecast" aria-label="Profit forecast">
      <div className="fh-job-forecast__head">
        <h3>Profit forecast</h3>
        <Button ref={opener} size="mini" variant="quiet" aria-expanded={!!draft}
          onClick={() => draft ? close() : setDraft(saved?.inputs ?? blankForecast)}>
          {draft ? 'Cancel' : changed ? 'Review costs' : saved ? 'Edit' : 'Estimate'}
        </Button>
      </div>
      <p>{hasRecorded ? moneyExact(recorded) + ' recorded'
        : current && estimate ? moneyExact(current.spent) + ' estimated so far' : 'No costs recorded yet.'}
        {estimate && ' · ' + moneyExact(estimate.remaining) + ' to finish'}
      </p>
      {changed && <p className="fh-job-forecast__alert" role="status">
        Recorded costs changed from {moneyExact(saved.recorded)}. Review remaining costs before saving.
      </p>}
      {draft && (
        <div className="fh-job-forecast__edit">
          {field('budget')}
          {!hasRecorded && field('spent')}
          <div>
            <h4>Costs to finish</h4>
            <p>Skip expenses, crew time and sub rates already counted. Leave unused categories blank.</p>
          </div>
          <div className="fh-job-forecast__fields">
            {remainingFields.map(field)}
          </div>
          {tried && !hasCosts && <p className="fh-job-forecast__alert" role="alert">Enter remaining costs. Use 0 for completed work.</p>}
        </div>
      )}
      <div aria-live="polite">
        {estimate && (
          <div className="fh-job-forecast__totals">
            <div className="fh-job-forecast__pair">
              <span>Projected cost</span>
              <strong>{moneyExact(estimate.total)}</strong>
            </div>
            {estimate.profit != null && estimate.margin != null ? (
              <div className={'fh-job-forecast__pair' + (estimate.profit < 0 ? ' fh-job-forecast__loss' : '')}>
                <span>{estimate.profit < 0 ? 'Projected loss' : 'Projected profit'}</span>
                <strong>{moneyExact(Math.abs(estimate.profit))}</strong>
                <span>Gross margin</span>
                <strong>{marginPercent(estimate.margin)}</strong>
              </div>
            ) : <p>{!contract || contract <= 0 ? 'Add a contract amount to see profit.' : 'Add costs to see profit.'}</p>}
            {estimate.overBudget != null && (
              <p className={estimate.overBudget > 0 ? 'fh-job-forecast__alert' : undefined}>
                {estimate.overBudget === 0 ? 'On budget' : moneyExact(Math.abs(estimate.overBudget)) + (estimate.overBudget > 0 ? ' over budget' : ' under budget')}
              </p>
            )}
          </div>
        )}
      </div>
      {error && <p className="fh-job-forecast__alert" role="alert">{error}</p>}
      {(draft || saved) && <p>{draft ? 'Save privately on this device until sign out.' : 'Saved on this device until sign out.'}</p>}
      {draft && (
        <div className="fh-job-forecast__actions">
          <Button block onClick={() => {
            setTried(true)
            if (estimate) persist({ inputs: hasRecorded ? { ...draft, spent: '' } : draft, recorded })
          }}>Save forecast</Button>
          {saved && (
            <Button block variant="destructive" data-armed={clear.armed || undefined}
              onClick={() => clear.tap(() => persist(null))}>
              {clear.armed ? 'Tap again to remove' : 'Remove forecast'}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
