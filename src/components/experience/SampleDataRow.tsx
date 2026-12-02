import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { hasDemoData, removeDemoData } from '../../lib/demoSeed.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { toastSuccess } from '../../lib/toast.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import { Button } from '../fh'
import './today-actions.css'

export const sampleDataKey = (userId: string | undefined) => ['sampleData', userId ?? null] as const

// While this person's sample data is in, Today says so and offers to take
// it out, a tap away (first-impression-m3). The remove confirms with a
// second tap on the same button (SPEC D57) and takes out only the sample
// rows (removeDemoData), never real work. Nothing shows for an account
// without samples, or while the check is out.
export default function SampleDataRow() {
  const { user } = useAuth()
  const userId = user?.id
  const queryClient = useQueryClient()
  const samples = useQuery({
    queryKey: sampleDataKey(userId),
    queryFn: () => hasDemoData(supabase, userId as string),
    // Read again on each visit to Today, so samples removed in Settings
    // do not leave the row behind.
    enabled: Boolean(userId),
    staleTime: 0
  })
  const { armed, tap } = useSecondTap()
  const [removing, setRemoving] = useState(false)
  const [failed, setFailed] = useState('')

  if (!userId || samples.data !== true) return null

  async function remove() {
    setRemoving(true)
    setFailed('')
    try {
      await removeDemoData(supabase, userId as string)
      queryClient.setQueryData(sampleDataKey(userId), false)
      // Every list and total that counted a sample reads again.
      void queryClient.invalidateQueries()
      toastSuccess('Sample data removed', 'Your own work is all that is left.')
    } catch (e) {
      setFailed(plainError(e, "The sample data was not removed. Try again."))
    } finally {
      setRemoving(false)
    }
  }

  return (
    <section className="fh-sample-row" aria-labelledby="fh-sample-row-title">
      <div className="fh-sample-row__text">
        <h2 id="fh-sample-row-title">Sample data is in</h2>
        {/* Samples added before the "(sample)" marker do not carry it, so
            this line never points at the marker. */}
        <p className="fh-sample-row__note">Some customers, jobs and visits here are made up. Take them out when you are ready to start.</p>
        {failed && <p className="fh-sample-row__error" role="alert">{failed}</p>}
      </div>
      <Button
        type="button"
        variant={armed ? 'destructive' : 'secondary'}
        size="md"
        disabled={removing}
        onClick={() => { tap(() => { void remove() }) }}
      >
        {removing ? 'Removing sample data' : armed ? 'Tap again to remove' : 'Remove sample data'}
      </Button>
    </section>
  )
}
