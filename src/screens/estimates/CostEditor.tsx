import { useState } from 'react'
import { priceWork, type CostBasis, type CostLine } from './estimatePricing.ts'

export function editableCosts(lines: CostLine[]) {
  return lines.map(line => ({
    ...line, qty: String(line.qty), rate_low: String(line.rate_low), rate_high: String(line.rate_high)
  }))
}
export type CostRows = ReturnType<typeof editableCosts>

type Props = {
  rows: CostRows
  onChange: (rows: CostRows) => void
  margin: number
  basis: CostBasis
  onSave: (lines: CostLine[]) => void
  onCancel: () => void
}

export default function CostEditor({ rows, onChange, margin, basis, onSave, onCancel }: Props) {
  const [error, setError] = useState(false)

  function change(index: number, field: keyof CostLine, value: string) {
    onChange(rows.map((row, i) => i === index ? { ...row, [field]: value } : row))
  }
  return (
    <form className="fh-cost-editor" onSubmit={event => {
      event.preventDefault()
      const next = rows.map(row => ({
        ...row, name: row.name.trim(), unit: row.unit.trim(),
        qty: Number(row.qty), rate_low: Number(row.rate_low), rate_high: Number(row.rate_high)
      }))
      if (!priceWork(next, margin, basis)) { setError(true); return }
      onSave(next)
    }}>
      {rows.map((row, index) => <fieldset key={index}>
        <legend>Item {index + 1}</legend>
        <label>Work<input required value={row.name} onChange={e => change(index, 'name', e.target.value)} /></label>
        <div className="fh-cost-grid">
          <label>Quantity<input required type="number" inputMode="decimal" min="0" step="any" value={row.qty} onChange={e => change(index, 'qty', e.target.value)} /></label>
          <label>Unit<input value={row.unit} onChange={e => change(index, 'unit', e.target.value)} /></label>
          <label>Low unit cost<input required type="number" inputMode="decimal" min="0" step="any" value={row.rate_low} onChange={e => change(index, 'rate_low', e.target.value)} /></label>
          <label>High unit cost<input required type="number" inputMode="decimal" min="0" step="any" value={row.rate_high} onChange={e => change(index, 'rate_high', e.target.value)} /></label>
        </div>
        {rows.length > 1 && <button type="button" onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove item</button>}
      </fieldset>)}
      {error && <span role="alert">Check each name, quantity and cost range. High costs must cover low costs.</span>}
      <div className="fh-scope-actions">
        <button type="button" onClick={() => onChange([...rows, { name: '', unit: '', qty: '1', rate_low: '', rate_high: '', notes: '' }])}>Add item</button>
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit">Update price</button>
      </div>
    </form>
  )
}
