// The keys that move a choice in Tabs and Segmented (the one look kit,
// craft-phone-8), as the ARIA patterns for tabs and radio groups set them:
// Left and Right step to the previous and next option round the ends, Home
// and End go to the first and the last. A radio group also takes Up and
// Down. Any other key leaves the choice alone (null).

export function stepTo(key: string, index: number, count: number, { vertical = false } = {}): number | null {
  if (count <= 0) return null
  const next = (index + 1) % count
  const previous = (index - 1 + count) % count
  switch (key) {
    case 'ArrowRight': return next
    case 'ArrowLeft': return previous
    case 'ArrowDown': return vertical ? next : null
    case 'ArrowUp': return vertical ? previous : null
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}
