// Shared MiniMetric tile extracted from 17 inlined copies across the
// Snow*Build desktop screens and a few mobile screens (Team, Tasks,
// Timesheets, SubPortal, etc.). Uses the .fh-build-mini class from
// the LET'S BUILD design system, so it inherits its sizing /
// background / typography wherever it's dropped.
//
// Props:
//   label   Small caption under the value.
//   value   Pre-formatted display node. Format upstream, this
//           component is dumb so callers can pick money(), moneyFull(),
//           plain numbers, or a loading skeleton as appropriate.
//   accent  When true, paints the value in the brand gold so the tile
//           reads as a primary signal in a row of equal-weight tiles.
//   tone    Override colour for warning ('warn' → amber) or alert
//           ('bad' → red) signals. Wins over `accent` when set.
//   fit     Keeps a one line figure whole: when it is wider than its
//           tile it is drawn smaller (lib/useFitWidth.ts). The tile's CSS
//           gives the figure white-space: nowrap and a font size written
//           as calc(<size> * var(--fh-fit, 1)).
//
// Crew.tsx keeps its own inline copy because it has special
// capitalize-on-label='Your role' logic that doesn't generalize.

import type { ReactNode } from 'react'
import { useFitWidth } from '../lib/useFitWidth.ts'

type Tone = 'warn' | 'bad'

export default function MiniMetric({
  label,
  value,
  accent,
  tone,
  fit,
}: {
  label: string
  value: ReactNode
  accent?: boolean
  tone?: Tone
  fit?: boolean
}) {
  const fitRef = useFitWidth<HTMLElement>(fit && typeof value === 'string' ? value : '')
  return (
    <div className="fh-build-mini">
      <strong
        ref={fit ? fitRef : undefined}
        style={{
          color:
            tone === 'bad'  ? 'var(--v3-danger-text)'
          : tone === 'warn' ? 'var(--v3-primary-text)'
          : accent          ? 'var(--v3-primary-text)'
          : undefined,
        }}
      >
        {value}
      </strong>
      <span>{label}</span>
    </div>
  )
}
