import { useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, History, Images, ShieldCheck, X } from 'lucide-react'
import type { PublicDocPayload, PublicDocPhoto } from '../../lib/portalView.ts'
import { money, shortDate } from '../documents/format.ts'
import Icon from '../fh/Icon.tsx'
import { comparisonPair, projectHistory } from './projectHistory.ts'
import './project-record.css'

type Photo = PublicDocPhoto & { url: string }

function PhotoImage({ photo }: { photo: Photo }) {
  const [failed, setFailed] = useState(false)
  return failed ? <span className="pd-record__missing">Photo unavailable</span>
    : <img src={photo.url} alt={photo.caption || photo.section_tag || 'Project photo'} loading="lazy" onError={() => setFailed(true)} />
}

function ProjectPhotos({ photos }: { photos: Photo[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const pair = comparisonPair(photos)
  const order = [...(pair || []), ...photos.map((_, i) => i).filter(i => !pair?.includes(i))]
  const selected = active == null ? null : photos[order[active]]
  const move = (step: number) => setActive(i => ((i ?? 0) + step + photos.length) % photos.length)

  return (
    <details>
      <summary>
        <Icon icon={Images} />
        <span>Project photos<small>{pair ? 'Compare before and after' : photos.length === 1 ? 'View photo' : photos.length + ' photos'}</small></span>
        <Icon icon={ChevronDown} size={18} />
      </summary>
      <div className="pd-record__photos">
        {order.map((id, i) => {
          const photo = photos[id]
          const label = pair && i < 2 ? (i === 0 ? 'Before' : 'After') : photo.caption || photo.section_tag
          return (
            <button type="button" key={photo.url + id} aria-label={'View photo ' + (i + 1) + (label ? ', ' + label : '')}
              onClick={() => { setActive(i); dialog.current?.showModal() }}>
              <PhotoImage photo={photo} />
              {label && <span>{label}</span>}
            </button>
          )
        })}
      </div>
      <dialog ref={dialog} aria-label="Project photo viewer" className="pd-record__viewer"
        onClose={() => setActive(null)}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') move(-1)
          if (e.key === 'ArrowRight') move(1)
        }}>
        <div>
          <span aria-live="polite">Photo {(active ?? 0) + 1} of {photos.length}</span>
          <button type="button" aria-label="Close photo" onClick={() => dialog.current?.close()}><Icon icon={X} /></button>
        </div>
        {selected && <PhotoImage key={selected.url} photo={selected} />}
        <div>
          {photos.length > 1 && <button type="button" aria-label="Previous photo" onClick={() => move(-1)}><Icon icon={ChevronLeft} /></button>}
          <span>{selected?.caption || selected?.section_tag}</span>
          {photos.length > 1 && <button type="button" aria-label="Next photo" onClick={() => move(1)}><Icon icon={ChevronRight} /></button>}
        </div>
      </dialog>
    </details>
  )
}

export default function ProjectRecord({ payload }: { payload: PublicDocPayload }) {
  const record = projectHistory(payload)
  if (!record) return null
  const { events, photos, warranty } = record
  const latest = events[0]
  return (
    <section className="pd-record" aria-label="Project records">
      {latest && (
        <details>
          <summary>
            <Icon icon={History} />
            <span>Project timeline<small>{latest.title} · {shortDate(latest.day)}</small></span>
            <Icon icon={ChevronDown} size={18} />
          </summary>
          <ol>
            {events.map(({ title, amount, day, detail }, index) => (
              <li key={index}>
                <span><time dateTime={day}>{shortDate(day)}</time>{title}{detail && <small>{detail}</small>}</span>
                {amount != null && <strong>{money(amount)}</strong>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {photos.length > 0 && <ProjectPhotos photos={photos} />}
      {warranty && (
        <details>
          <summary><Icon icon={ShieldCheck} /><span>Warranty terms</span><Icon icon={ChevronDown} size={18} /></summary>
          <p>{warranty}</p>
        </details>
      )}
    </section>
  )
}
