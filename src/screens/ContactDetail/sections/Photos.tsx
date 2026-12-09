import { createUuid } from '../../../lib/uuid.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Upload, GitCompareArrows, ChevronLeft, ChevronRight,
  Trash2, Sparkles, Image as ImageIcon, WifiOff
} from 'lucide-react'
import { supabase } from '../../../lib/supabase.ts'
import { isSignedUrlFresh, signedUrlEntriesFor, signedUrlsFor } from '../../../lib/signedUrls.ts'
import type { SignedUrl } from '../../../lib/signedUrls.ts'
import { compressImageToBlob, compressImageToDataUrl, captionPhoto } from '../../../lib/docIntelligence.ts'
import { toastError, toastSuccess } from '../../../lib/toast.ts'
import { hapticTap, hapticSuccess } from '../../../lib/haptics.ts'
import { queuePhoto, drainOutcome, pendingPhotosFor, subscribeOutbox } from '../../../lib/outbox.ts'
import { deviceWord, useOnline } from '../../../lib/connection.ts'
import { useRefreshOnReturn } from '../../../lib/refreshOnReturn.ts'
import Icon from '../../../components/fh/Icon.tsx'
import { SkeletonList } from '../../../components/Skeleton.tsx'
import DataErrorState from '../../../components/DataErrorState.tsx'
import LoadingValue from '../../../components/LoadingValue.tsx'
import { countNoun } from '../../../lib/format.ts'
import { keepFocusOnRetry } from '../../../lib/retryFocus.ts'
import { jobPhotosKey } from '../phone/SpineList.tsx'
import type { JobPhotoData } from '../lib/jobPhotos.ts'
import { useArmedId } from '../../../lib/secondTap.ts'
import { Eyebrow } from '../../../components/v3'
import { errorKind, plainError } from '../../../lib/serviceErrors.ts'

const BUCKET = 'job-photos'
const MAX_BYTES = 10 * 1024 * 1024 // 10 MB per photo

// Curated section options for the photo-tagging picker. Free-text
// "Other…" branch lets the contractor add a custom label when their
// trade isn't on this list (matches the section names they use in
// fh_quote_items.section). The PDF photos-by-section distributor
// matches strings exactly, so picker labels here mirror what shows
// up in scope cards.
const SCOPE_SECTIONS = [
  'Demolition',
  'Roofing',
  'Exterior',
  'Interior',
  'Concrete',
  'Framing',
  'Electrical',
  'Plumbing',
  'HVAC',
  'Finishes',
  'Allowances',
  'Site work'
]

/**
 * Photos section, fh_job_files where kind='photo'.
 *
 * Features (preserved from legacy UploadList):
 *   - Multi-upload from <input type="file" multiple accept="image/*">
 *   - Direct upload to private 'job-photos' Supabase Storage bucket
 *     (path: <userId>/<jobId>/<rowId>.<ext>); insert into fh_job_files.
 *   - Fire-and-forget Claude Vision auto-captioning post-upload
 *     (captionAndPersist). Caption column may be missing (migration 009
 *     not applied), UPDATE silently no-ops in that case.
 *   - 3-col responsive grid with signed URL thumbnails (1h TTL).
 *   - Lightbox with swipe-between + caption editor.
 *   - Compare mode: select 2 photos, drag the before/after slider.
 *   - incomingFiles: photos the phone Job page's camera took; they upload
 *     once, exactly as if picked with Add photos.
 *   - Photos taken with no signal wait in the outbox (lib/outbox.ts). They
 *     show in the grid at once, drawn from the phone and marked "Waiting
 *     to upload", and turn into the uploaded photos when the outbox has
 *     sent them (states-r1).
 */

/** A photo taken here that is waiting in the outbox, drawn from the phone. */
type WaitingPhoto = { id: string; url: string; name: string; sent: boolean }
export default function PhotosSection({ jobId, userId, incomingFiles = null, onIncomingHandled }: any) {
  const queryClient = useQueryClient()
  const [rows, setRows] = useState<any[]>([])
  // Each grid photo's signed URL by row id, with when it was signed.
  const [thumbUrls, setThumbUrls] = useState<Record<string, SignedUrl>>({})
  const [loading, setLoading] = useState(true)
  // A read of this job's photos has landed, or with no signal the photos
  // the job page saved stand in for one, so the count and the empty card
  // can show; until then neither does.
  const [loaded, setLoaded] = useState(false)
  const loadedRef = useRef(false)
  loadedRef.current = loaded
  // The latest read failed. Photos an earlier read brought stay on screen.
  const [failed, setFailed] = useState(false)
  const failedRef = useRef(false)
  failedRef.current = failed
  const online = useOnline()
  const [waiting, setWaiting] = useState<WaitingPhoto[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0 })
  const [captioningIds, setCaptioningIds] = useState(() => new Set())
  // Destructive-confirm sheet state for delete photo.
  // Delete asks with a second tap on the same button (D57).
  const deleteTap = useArmedId()
  const [deleting, setDeleting] = useState(false)

  // The open photo lives in the URL (?photo=<id>), so the full screen view
  // is a screen of its own: browser Back and the Back control close it,
  // and a reload keeps it open (D57, no modal viewer).
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const openPhotoId = searchParams.get('photo')
  const lightboxIdx = openPhotoId ? rows.findIndex((r) => r.id === openPhotoId) : -1
  const [lightboxUrl, setLightboxUrl] = useState('')

  const [compareMode, setCompareMode] = useState(false)
  const [compareBefore, setCompareBefore] = useState<any>(null)
  const [compareAfter, setCompareAfter] = useState<any>(null)

  const inputRef = useRef<any>(null)
  // The section; Try again leaves focus on the sub tab's panel around it.
  const rootRef = useRef<HTMLDivElement>(null)
  // Each read takes the next number and sets state only while it is the
  // latest: an upload's reread that fails late never marks the photos a
  // delete just read again as failed.
  const readSeq = useRef(0)
  useEffect(() => () => { readSeq.current += 1 }, [])

  const fetchRows = useCallback(async () => {
    if (!jobId || !userId) return
    const seq = ++readSeq.current
    setLoading(true)
    // Every photo on the job, whoever took it: org RLS scopes the read
    // to teammates and accepted partners.
    const { data, error } = await supabase
      .from('fh_job_files')
      .select('*')
      .eq('job_id', jobId)
      .eq('kind', 'photo')
      .order('uploaded_at', { ascending: false })
    // A newer read has gone out since: it decides.
    if (seq !== readSeq.current) return
    // A failed read is never "0 photos" or the empty card: it says so, with
    // Try again, and keeps what an earlier read brought.
    if (error) {
      // No read has worked on this visit and there is no signal: the photos
      // the job page read for its header (lib/jobPhotos.ts, kept with the
      // offline cache) stand in, with their pictures while they are fresh.
      const saved = !loadedRef.current && errorKind(error) === 'offline'
        ? queryClient.getQueryData<JobPhotoData>(jobPhotosKey(jobId))
        : undefined
      if (saved?.rows) {
        setRows(saved.rows)
        const fresh: Record<string, SignedUrl> = {}
        for (const r of saved.rows) {
          const entry = saved.signed?.[r.id]
          if (entry && isSignedUrlFresh(entry.signedAt)) fresh[r.id] = entry
        }
        setThumbUrls(fresh)
        setLoaded(true)
      }
      setFailed(true)
      setLoading(false)
      return
    }
    const list = data || []
    setRows(list)
    setLoaded(true)
    setFailed(false)
    setLoading(false)
    // The photos that left the outbox are in this read, or the server
    // refused them (the outbox says so): either way they are not waiting.
    setWaiting((prev) => (prev.some((p) => p.sent) ? prev.filter((p) => !p.sent) : prev))

    // Batch sign URLs for the grid thumbnails. URLs signed in the last
    // 50 minutes are reused, so coming back to the job lets the browser
    // cache serve the images instead of downloading them again.
    if (list.length > 0) {
      const byPath = await signedUrlEntriesFor(queryClient, BUCKET, list.map((r) => r.storage_path))
      if (seq !== readSeq.current) return
      const next: Record<string, SignedUrl> = {}
      for (const r of list) {
        const entry = byPath.get(r.storage_path)
        if (entry) next[r.id] = entry
      }
      setThumbUrls(next)
    } else {
      setThumbUrls({})
    }
  }, [jobId, userId, queryClient])

  // Another job's photos never stand in for this one's, nor does a read of
  // them still out.
  useEffect(() => {
    readSeq.current += 1
    setRows([])
    setThumbUrls({})
    setLoaded(false)
    setFailed(false)
  }, [jobId])

  useEffect(() => { fetchRows() }, [fetchRows])

  // The photos of this job waiting in the outbox. Read again whenever the
  // outbox changes; one that has left it was sent, so the photos are read
  // again and the uploaded one takes its place.
  const fetchRowsRef = useRef(fetchRows)
  fetchRowsRef.current = fetchRows
  useEffect(() => {
    if (!jobId || !userId) return
    let alive = true
    const urls = new Map<string, string>()
    let queued = new Set<string>()
    const read = async () => {
      const entries = await pendingPhotosFor(jobId, userId)
      if (!alive) return
      const now = new Set(entries.map((e) => String(e.row?.id)))
      const sent = [...queued].some((id) => !now.has(id))
      queued = now
      setWaiting((prev) => {
        const next: WaitingPhoto[] = []
        for (const entry of entries) {
          const id = String(entry.row?.id)
          let url = urls.get(id)
          if (!url && entry.blob) {
            url = URL.createObjectURL(entry.blob)
            urls.set(id, url)
          }
          if (url) next.push({ id, url, name: String(entry.row?.filename || 'Job photo'), sent: false })
        }
        for (const photo of prev) if (!now.has(photo.id)) next.push({ ...photo, sent: true })
        return next
      })
      if (sent) void fetchRowsRef.current()
    }
    const stop = subscribeOutbox(() => { void read() })
    return () => {
      alive = false
      stop()
      for (const url of urls.values()) URL.revokeObjectURL(url)
    }
  }, [jobId, userId])

  // The last read failed: the signal coming back, or the app coming back
  // to the front, reads the photos again by themselves.
  useRefreshOnReturn(() => { if (failedRef.current) void fetchRows() })

  function pick() { inputRef.current?.click() }

  // The phone header and Spine read their own photo query; refresh it
  // after this section adds or removes a photo.
  function refreshJobPhotos() {
    queryClient.invalidateQueries({ queryKey: jobPhotosKey(jobId) })
  }

  // Camera photos from the Job page: upload each batch once. The ref
  // survives StrictMode's second effect run, so nothing uploads twice.
  const handledIncoming = useRef<any>(null)
  useEffect(() => {
    if (!Array.isArray(incomingFiles) || incomingFiles.length === 0) return
    if (!jobId || !userId || handledIncoming.current === incomingFiles) return
    handledIncoming.current = incomingFiles
    onIncomingHandled?.()
    void uploadFiles(incomingFiles)
    // uploadFiles reads the current job and user; the batch is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFiles, jobId, userId])

  async function handleFile(e: any) {
    await uploadFiles(Array.from(e.target.files || []))
  }

  async function uploadFiles(picked: any[]) {
    const files: any[] = picked
    if (files.length === 0) return
    setUploading(true)
    setUploadProgress({ current: 1, total: files.length })
    const newPhotoIds: any[] = []
    let queuedCount = 0
    // Photos the server refused for good. The rest of the batch still goes.
    const failedNames: string[] = []
    try {
      for (const [index, file] of files.entries()) {
        setUploadProgress({ current: index + 1, total: files.length })
        if (file.size > MAX_BYTES) {
          toastError('Photo too large', `${file.name} exceeds 10 MB`)
          continue
        }
        // Re-encode through canvas to strip EXIF metadata before upload.
        // Drops GPS coordinates, camera identity, and timestamps from
        // jobsite photos. Orientation is preserved because the browser
        // auto-rotates pixels at <img> decode time. Storage gets a
        // ~1.5MB JPEG instead of the original 3-8MB raw file.
        let uploadBlob: any
        try {
          uploadBlob = await compressImageToBlob(file, 1_500_000, 1800)
        } catch (ex: any) {
          toastError("Couldn't process photo", plainError(ex, `${file.name} was skipped. Try another photo.`))
          continue
        }
        const rowId = createUuid()
        const path = `${userId}/${jobId}/${rowId}.jpg`
        const row = {
          id: rowId,
          user_id: userId,
          job_id: jobId,
          filename: file.name,
          storage_path: path,
          mime_type: 'image/jpeg',
          size_bytes: uploadBlob.size,
          kind: 'photo'
        }
        // Dead-zone path: park the compressed blob + row in the outbox
        // (IndexedDB) and move on, it uploads when signal returns. The
        // outbox replays the upload and the row together, and both are
        // safe to repeat, so a photo whose image is already up queues too.
        const queue = async () => {
          const ok = await queuePhoto({ bucket: BUCKET, path, blob: uploadBlob, contentType: 'image/jpeg', row })
          if (ok) queuedCount += 1
          else toastError("Couldn't save offline", `${file.name}: offline storage is full`)
        }
        if (navigator.onLine === false) {
          await queue()
          continue
        }
        // Lost signal, a busy server or an expired sign in: a retry can
        // land it, so it waits in the outbox (lib/outbox.ts, drainOutcome).
        const { error: upErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, uploadBlob, { upsert: false, contentType: 'image/jpeg' })
        if (upErr) {
          if (drainOutcome(upErr) !== 'dropped') await queue()
          else failedNames.push(file.name)
          continue
        }
        const { error: insErr, status: insStatus } = await supabase.from('fh_job_files').insert(row)
        if (insErr) {
          if (drainOutcome(insErr, insStatus) !== 'dropped') {
            await queue()
          } else {
            // Refused for good: take the image back down so nothing is
            // left in storage with no photo row pointing at it.
            void supabase.storage.from(BUCKET).remove([path]).catch(() => {})
            failedNames.push(file.name)
          }
          continue
        }
        newPhotoIds.push({ id: rowId, file: uploadBlob })
      }
      hapticSuccess()
      if (queuedCount > 0) {
        toastSuccess('Saved offline', `${queuedCount} photo${queuedCount === 1 ? '' : 's'} will upload when signal returns`)
      }
      if (newPhotoIds.length > 0) {
        toastSuccess(`${countNoun(newPhotoIds.length, 'Photo')} uploaded`, `Added ${newPhotoIds.length}`)
      }
      if (failedNames.length > 0) {
        const n = failedNames.length
        const names = n > 1 ? `${failedNames.slice(0, -1).join(', ')} and ${failedNames[n - 1]}` : failedNames[0]
        toastError(`${n} photo${n === 1 ? '' : 's'} didn't upload`, `${names}. Add ${n === 1 ? 'it' : 'them'} again to try once more.`)
      }
      // Only a photo that reached the server changes what a read brings. A
      // photo kept on the phone shows from the outbox at once; reading
      // with no signal here kept the upload line busy for seconds.
      if (newPhotoIds.length > 0) {
        await fetchRows()
        refreshJobPhotos()
      }
      // Vision captioning runs async. If column missing → silent.
      if (newPhotoIds.length > 0) {
        setCaptioningIds((prev) => {
          const next = new Set(prev)
          for (const { id } of newPhotoIds) next.add(id)
          return next
        })
        for (const { id, file } of newPhotoIds) {
          captionAndPersist(id, file)
        }
      }
    } catch (ex: any) {
      toastError('Upload failed', plainError(ex, 'Try again.'))
    } finally {
      setUploading(false)
      setUploadProgress({ current: 0, total: 0 })
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function captionAndPersist(rowId: any, file: any) {
    try {
      const dataUrl = await compressImageToDataUrl(file, 900_000, 1280)
      const cap = await captionPhoto(dataUrl)
      if (!cap) return
      const { error } = await supabase
        .from('fh_job_files')
        .update({ caption: cap })
        .eq('id', rowId)
        .eq('user_id', userId)
      if (error) return
      setRows((prev) => prev.map((r) => r.id === rowId ? { ...r, caption: cap } : r))
    } catch {
      // Vision call failed (network/quota), keep photo, drop caption.
    } finally {
      setCaptioningIds((prev) => {
        if (!prev.has(rowId)) return prev
        const next = new Set(prev)
        next.delete(rowId)
        return next
      })
    }
  }

  // Any teammate can caption or tag a photo, so these writes match by id
  // and leave the tenant check to RLS. A write that matches no row (the
  // photo was deleted meanwhile) returns no error, so ask for the id back.
  async function saveCaption(rowId: any, nextCaption: any) {
    const trimmed = (nextCaption || '').trim()
    setRows((prev) => prev.map((r) => r.id === rowId ? { ...r, caption: trimmed || null } : r))
    const { data, error } = await supabase
      .from('fh_job_files')
      .update({ caption: trimmed || null })
      .eq('id', rowId)
      .select('id')
    if (error || !data?.length) {
      toastError("Couldn't save caption", plainError(error, 'This photo may have been deleted.'))
      fetchRows()
      return false
    }
    return true
  }

  // Tagging a photo to a scope section ("Roofing", "Demolition", …) lets
  // the proposal PDF + on-screen ProposalTemplate distribute the photo
  // to the matching ScopeSectionCard so the customer sees evidence per
  // trade. Column added by migration 020; the PDF loader falls back to
  // the photo caption for older rows.
  async function saveSectionTag(rowId: any, nextTag: any) {
    const trimmed = (nextTag || '').trim()
    setRows((prev) => prev.map((r) => r.id === rowId ? { ...r, section_tag: trimmed || null } : r))
    const { data, error } = await supabase
      .from('fh_job_files')
      .update({ section_tag: trimmed || null })
      .eq('id', rowId)
      .select('id')
    if (error || !data?.length) {
      toastError("Couldn't save section tag", plainError(error, 'This photo may have been deleted.'))
      fetchRows()
    }
  }

  // Open the destructive-confirm sheet for this photo. The actual
  // storage + db delete happens in confirmRemove on commit.
  // The first tap arms the lightbox's delete button, the second closes the
  // lightbox and removes the photo from storage and the job record.
  function remove(row: any) {
    if (!row || deleting) return
    deleteTap.tap(row.id, () => { closeLightbox(); void confirmRemove(row) })
  }

  async function confirmRemove(row: any) {
    if (!row || deleting) return
    setDeleting(true)
    try {
      // Object first: the storage delete policy for teammates needs the
      // fh_job_files row to still exist. remove() reports failure in
      // { error } instead of throwing, and a failed remove must keep the
      // row, or the object is orphaned with nothing pointing at it.
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove([row.storage_path])
      if (rmErr) throw rmErr
      const { data: gone, error: delErr } = await supabase
        .from('fh_job_files')
        .delete()
        .eq('id', row.id)
        .select('id')
      if (delErr) throw delErr
      if (!gone?.length) toastError('Delete failed', 'This photo may already be gone.')
      else toastSuccess('Deleted', row.filename)
      await fetchRows()
      refreshJobPhotos()
    } catch (ex: any) {
      toastError('Delete failed', plainError(ex, 'Try again.'))
    } finally {
      setDeleting(false)
    }
  }

  // The grid's URL while it is fresh by when it was signed (the grid can
  // stay open past its hour); otherwise a fresh one.
  async function urlFor(row: any) {
    const thumb = thumbUrls[row.id]
    if (thumb && isSignedUrlFresh(thumb.signedAt)) return thumb.url
    const byPath = await signedUrlsFor(queryClient, BUCKET, [row.storage_path])
    return byPath.get(row.storage_path) || ''
  }

  function showPhoto(id: string | null, push: boolean) {
    const next = new URLSearchParams(searchParams)
    if (id) next.set('photo', id)
    else next.delete('photo')
    if (push) navigate({ search: `?${next}` }, { state: { photoFromGrid: true } })
    else setSearchParams(next, { replace: true, state: location.state })
  }

  function openLightbox(idx: any) {
    const row = rows[idx]
    if (row) showPhoto(row.id, true)
  }

  function closeLightbox() {
    // Opened from the grid: step back to the entry it came from. Arrived
    // straight at the photo's address: drop the photo from it.
    if ((location.state as { photoFromGrid?: boolean } | null)?.photoFromGrid) navigate(-1)
    else showPhoto(null, false)
  }

  function goLightbox(delta: any) {
    const next = lightboxIdx + delta
    if (next < 0 || next >= rows.length) return
    showPhoto(rows[next].id, false)
  }

  // Sign the open photo's address whenever the photo changes.
  const lightboxRowId = lightboxIdx >= 0 ? rows[lightboxIdx]?.id : null
  useEffect(() => {
    setLightboxUrl('')
    if (!lightboxRowId) return
    const row = rows.find((r) => r.id === lightboxRowId)
    if (!row) return
    let cancelled = false
    void urlFor(row).then((url) => { if (!cancelled) setLightboxUrl(url) })
    return () => { cancelled = true }
    // urlFor reads the latest thumbnails; re-sign only when the photo changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightboxRowId])

  async function handleThumbTap(row: any) {
    hapticTap()
    if (!compareMode) {
      const idx = rows.findIndex((r) => r.id === row.id)
      openLightbox(idx)
      return
    }
    const url = await urlFor(row)
    if (!url) return
    if (!compareBefore) {
      setCompareBefore({ row, url })
    } else if (!compareAfter && row.id !== compareBefore.row.id) {
      setCompareAfter({ row, url })
    } else {
      setCompareBefore({ row, url })
      setCompareAfter(null)
    }
  }

  function exitCompare() {
    setCompareMode(false)
    setCompareBefore(null)
    setCompareAfter(null)
  }

  const lightboxRow = lightboxIdx >= 0 && lightboxIdx < rows.length ? rows[lightboxIdx] : null
  // A waiting photo whose row a read has brought is drawn from the server.
  const shownWaiting = waiting.filter((w) => !rows.some((r) => r.id === w.id))
  const stillWaiting = shownWaiting.filter((w) => !w.sent).length
  const photoCount = rows.length + shownWaiting.length

  return (
    <div ref={rootRef} style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 24px 24px' }}>

      {uploading && <div className="fh-photo-upload" role="status">
        <p>Processing photo {uploadProgress.current} of {uploadProgress.total}</p>
        <progress aria-label="Photo batch progress" value={Math.max(0, uploadProgress.current - 1)} max={uploadProgress.total || 1} />
        {online && <small>Keep this screen open while uploading.</small>}
      </div>}
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        {loaded ? (
          <Eyebrow>
            {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
          </Eyebrow>
        ) : loading ? (
          <LoadingValue label="Loading photos" width={72} height={12} />
        ) : <span aria-hidden="true" />}
        <div style={{ display: 'inline-flex', gap: 8 }}>
          {rows.length >= 2 && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => { hapticTap(); compareMode ? exitCompare() : setCompareMode(true) }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                padding: '8px 12px', borderRadius: 10,
                border: compareMode
                  ? '1px solid color-mix(in srgb, var(--v3-primary) 50%, transparent)'
                  : '1px solid var(--v3-border)',
                background: compareMode ? 'var(--v3-primary-soft)' : 'transparent',
                color: compareMode ? 'var(--v3-primary-text)' : 'var(--v3-text)',
                fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                letterSpacing: 0, cursor: 'pointer'
              }}
            >
              <GitCompareArrows size={12} aria-hidden="true" />
              {compareMode ? 'Exit compare' : 'Compare'}
            </motion.button>
          )}
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={pick}
            disabled={uploading}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '8px 12px', borderRadius: 10, border: 'none',
              background: 'var(--v3-primary)', color: 'var(--v3-on-primary)',
              fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
              letterSpacing: 0,
              cursor: uploading ? 'wait' : 'pointer',
              boxShadow: '0 6px 18px rgba(201, 150, 58, 0.28)',
              opacity: uploading ? 0.7 : 1
            }}
          >
            <Upload size={12} aria-hidden="true" />
            {uploading ? 'Uploading…' : 'Add photos'}
          </motion.button>
        </div>
      </div>

      {/* Compare hint + slider */}
      {compareMode && (
        <div style={{
          padding: 12, borderRadius: 10,
          background: 'var(--v3-primary-soft)',
          border: '1px solid color-mix(in srgb, var(--v3-primary) 30%, transparent)',
          display: 'flex', flexDirection: 'column', gap: 8
        }}>
          <div style={{
            fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
            letterSpacing: 0, color: 'var(--v3-primary-text)'
          }}>
            {!compareBefore ? 'Tap the before photo' :
              !compareAfter ? 'Now tap the after photo' :
                'Drag the slider'}
          </div>
          {compareBefore && compareAfter && (
            <BeforeAfterSlider
              beforeUrl={compareBefore.url}
              afterUrl={compareAfter.url}
              beforeLabel={compareBefore.row.caption}
              afterLabel={compareAfter.row.caption}
            />
          )}
        </div>
      )}

      <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={handleFile} />

      {/* The skeleton stands in only until a read lands: a reread (after an
          upload, or Try again) keeps what is on screen. */}
      {loading && !loaded && <SkeletonList rows={2} card={false} />}
      {stillWaiting > 0 && (
        <p role="status" style={{ margin: 0, fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.4, color: 'var(--v3-text)' }}>
          Saved on this {deviceWord()}. {stillWaiting === 1 ? 'It' : 'They'} will upload {online ? 'in a moment.' : 'when the signal is back.'}
        </p>
      )}
      {/* With no signal a failed read is not an error to retry: the line
          under the header says why, and the photos read again by themselves
          when the signal is back. */}
      {!loading && failed && !online && !loaded && (
        <p className="fhc-skel-away" role="status">
          <Icon icon={WifiOff} size={18} />
          <span>{shownWaiting.length > 0 ? "No signal. The job's other photos show when the signal is back." : "No signal. This job's photos show when the signal is back."}</span>
        </p>
      )}
      {!loading && failed && online && (
        <DataErrorState
          compact
          title={loaded ? "Couldn't refresh the photos" : "Couldn't load the photos"}
          message="Check your connection and try again."
          actionLabel="Try again"
          onRetry={() => {
            keepFocusOnRetry(rootRef.current?.closest<HTMLElement>('[data-job-section], [role="tabpanel"]') ?? rootRef.current)
            void fetchRows()
          }}
        />
      )}
      {loaded && photoCount === 0 && (
        <div style={{
          padding: '32px 24px', borderRadius: 10,
          background: 'var(--v3-surface)', border: '1px dashed var(--v3-border-strong)',
          color: 'var(--v3-text-muted)', fontFamily: 'var(--font-body)',
          fontSize: 14, textAlign: 'center', lineHeight: 1.5,
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12
        }}>
          <ImageIcon size={28} aria-hidden="true" color="var(--v3-text-muted)" />
          <div>Photos tell the story. Tap <strong>Add photos</strong> above to start.</div>
        </div>
      )}

      {/* Photo grid */}
      {photoCount > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {shownWaiting.slice().reverse().map((w) => (
            <div
              key={`waiting-${w.id}`}
              role="img"
              aria-label={w.sent ? `Photo: ${w.name}` : `Photo waiting to upload: ${w.name}`}
              style={{ aspectRatio: '1 / 1', position: 'relative', overflow: 'hidden', borderRadius: 10, border: '1px solid var(--v3-border)', background: 'var(--v3-surface-2)' }}
            >
              <img src={w.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              {!w.sent && (
                <span style={{
                  position: 'absolute', left: 4, right: 4, bottom: 4,
                  padding: '4px 8px', borderRadius: 10,
                  background: 'var(--v3-surface)', color: 'var(--v3-text)',
                  border: '1px solid var(--v3-border)',
                  fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700, lineHeight: 1.25,
                  textAlign: 'center'
                }}>
                  Waiting to upload
                </span>
              )}
            </div>
          ))}
          {rows.map((r, i) => {
            const url = thumbUrls[r.id]?.url
            const captioning = captioningIds.has(r.id)
            const compareLabel = compareBefore?.row.id === r.id
              ? 'Before'
              : compareAfter?.row.id === r.id ? 'After' : ''
            const selected = compareMode && !!compareLabel
            return (
              <motion.button
                key={r.id}
                type="button"
                aria-label={`${compareMode ? 'Select' : 'Open'} photo: ${r.caption || r.filename || 'Job photo'}`}
                aria-pressed={compareMode ? selected : undefined}
                whileTap={{ scale: 0.98 }}
                onClick={() => handleThumbTap(r)}
                style={{
                  aspectRatio: '1 / 1',
                  position: 'relative',
                  overflow: 'hidden',
                  borderRadius: 10,
                  border: selected
                    ? `2px solid var(--v3-primary)`
                    : '1px solid var(--v3-border)',
                  background: 'var(--v3-surface-2)',
                  cursor: 'pointer',
                  padding: 0,
                  WebkitTapHighlightColor: 'transparent'
                }}
              >
                {url ? (
                  <img
                    src={url}
                    alt={r.caption || r.filename}
                    loading="lazy"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: 'var(--v3-text-muted)' }}>
                    <ImageIcon size={20} aria-hidden="true" />
                  </div>
                )}
                {selected && (
                  <div style={{
                    position: 'absolute', top: 4, left: 4,
                    padding: '4px 8px', borderRadius: 10,
                    background: 'var(--v3-primary)', color: 'var(--v3-on-primary)',
                    fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                    letterSpacing: 0
                  }}>
                    {compareLabel}
                  </div>
                )}
                {captioning && (
                  <div style={{
                    position: 'absolute', bottom: 4, left: 4,
                    padding: '4px 8px', borderRadius: 10,
                    background: 'rgba(20, 20, 20, 0.5)', color: 'var(--v3-primary)',
                    fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                    letterSpacing: 0,
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    backdropFilter: 'blur(4px)'
                  }}>
                    <Sparkles size={9} aria-hidden="true" />
                    AI…
                  </div>
                )}
                {/* Section tag badge, bottom-right when set. Lets the
                    operator scan the grid and see which photos still
                    need to be tagged to a scope section. */}
                {r.section_tag && !captioning && (
                  <Eyebrow as="div" style={{ position: 'absolute', bottom: 4, right: 4, padding: '4px 8px', borderRadius: 10, background: 'color-mix(in srgb, var(--v3-primary) 80%, transparent)', color: 'var(--v3-on-primary, #141414)', maxWidth: 'calc(100% - 12px)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {r.section_tag}
                  </Eyebrow>
                )}
              </motion.button>
            )
          })}
        </div>
      )}

      {/* Lightbox */}
      <AnimatePresence>
        {lightboxRow && (
          <PhotoLightbox
            row={lightboxRow}
            url={lightboxUrl}
            hasPrev={lightboxIdx > 0}
            hasNext={lightboxIdx < rows.length - 1}
            onPrev={() => goLightbox(-1)}
            onNext={() => goLightbox(1)}
            onClose={closeLightbox}
            onSaveCaption={(c: any) => saveCaption(lightboxRow.id, c)}
            onSaveSectionTag={(t: any) => saveSectionTag(lightboxRow.id, t)}
            onDelete={() => remove(lightboxRow)}
            deleteArmed={deleteTap.armedId === lightboxRow.id}
          />
        )}
      </AnimatePresence>

    </div>
  )
}

/* ============================================================
   PhotoLightbox, full-screen image with caption editor + nav
   ============================================================ */

function PhotoLightbox({ row, url, hasPrev, hasNext, onPrev, onNext, onClose, onSaveCaption, onSaveSectionTag, onDelete, deleteArmed = false }: any) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialogRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => { document.body.style.overflow = overflow; previous?.focus({ preventScroll: true }) }
  }, [])
  const [caption, setCaption] = useState(row.caption || '')
  const [sectionTag, setSectionTag] = useState(row.section_tag || '')
  const [customTag, setCustomTag] = useState('')
  const [showCustom, setShowCustom] = useState(false)
  // A caption typed and not saved yet (the save is out, or the server
  // refused it). The row read again after a failure must not put the old
  // caption back over it; leaving the field again tries once more.
  const unsavedCaption = useRef<{ id: any; text: string } | null>(null)

  async function commitCaption() {
    const typed = { id: row.id, text: caption }
    unsavedCaption.current = typed
    const saved = await onSaveCaption(caption)
    if (saved !== false && unsavedCaption.current === typed) unsavedCaption.current = null
  }

  useEffect(() => {
    const kept = unsavedCaption.current
    setCaption(kept && kept.id === row.id ? kept.text : (row.caption || ''))
    const tag = row.section_tag || ''
    setSectionTag(tag)
    setShowCustom(!!tag && !SCOPE_SECTIONS.includes(tag))
    setCustomTag(tag && !SCOPE_SECTIONS.includes(tag) ? tag : '')
  }, [row.id, row.caption, row.section_tag])

  function pickSection(value: any) {
    if (value === '__custom__') {
      setShowCustom(true)
      return
    }
    setShowCustom(false)
    setCustomTag('')
    setSectionTag(value)
    onSaveSectionTag?.(value)
  }

  function commitCustom() {
    const trimmed = customTag.trim()
    setSectionTag(trimmed)
    onSaveSectionTag?.(trimmed)
  }

  function clearTag() {
    setSectionTag('')
    setShowCustom(false)
    setCustomTag('')
    onSaveSectionTag?.('')
  }

  return createPortal(
    <>
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        style={{
          position: 'fixed', inset: 0, background: 'rgba(20, 20, 20,0.92)',
          backdropFilter: 'blur(8px)', zIndex: 90
        }}
      />
      <motion.div
        ref={dialogRef}
        className="fh-photo-lightbox fh-onyx-scope"
        role="region"
        aria-label="Photo viewer"
        onKeyDown={(event) => {
          if (event.key === 'Escape') { event.stopPropagation(); onClose(); return }
          if (event.key !== 'Tab') return
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea, select, a[href]')).filter(el => el.getClientRects().length)
          const first = controls[0], last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        style={{
          position: 'fixed', inset: 0, zIndex: 91, overflowY: 'auto',
          display: 'flex', flexDirection: 'column',
          paddingTop: 'var(--fh-safe-top)',
          paddingBottom: 'var(--fh-safe-bottom)'
        }}
      >
        {/* Top bar */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 16px', gap: 8
        }}>
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to photos"
            style={{
              width: 44, height: 44, borderRadius: 10,
              background: '#303030', border: '1px solid #626262',
              color: '#F5F5F5', cursor: 'pointer',
              display: 'grid', placeItems: 'center'
            }}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <div style={{
            fontFamily: 'var(--font-body)', fontSize: 12,
            color: '#C9C9C9',
            fontVariantNumeric: 'tabular-nums'
          }}>
            {row.filename}
          </div>
          <button
            type="button"
            onClick={onDelete}
            aria-label={deleteArmed ? 'Tap again to delete' : 'Delete photo'}
            aria-pressed={deleteArmed ? true : undefined}
            style={{
              minWidth: 44, height: 44, borderRadius: 10, padding: deleteArmed ? '0 12px' : 0,
              background: deleteArmed ? 'rgba(192, 57, 43, 0.5)' : 'rgba(192, 57, 43, 0.18)', border: 'none',
              color: deleteArmed ? '#F5F5F5' : '#E3957F', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700
            }}
          >
            <Trash2 size={18} aria-hidden="true" />
            {deleteArmed && <span>Tap again to delete</span>}
          </button>
        </div>

        {/* Image */}
        <div style={{
          flex: 1, minHeight: 160,
          display: 'grid', placeItems: 'center',
          padding: '0 8px', position: 'relative'
        }}>
          {url ? (
            <img loading="lazy"src={url}
              alt={row.caption || row.filename}
              style={{
                maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
                display: 'block', borderRadius: 10
              }}
            />
          ) : (
            <div style={{ color: '#F5F5F5', fontFamily: 'var(--font-body)', fontSize: 14 }}>
              Loading…
            </div>
          )}
          {/* Nav arrows */}
          {hasPrev && (
            <button
              type="button"
              onClick={onPrev}
              aria-label="Previous photo"
              style={{
                position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)',
                width: 44, height: 44, borderRadius: 10,
                background: '#303030', border: '1px solid #626262',
                color: '#F5F5F5', cursor: 'pointer',
                display: 'grid', placeItems: 'center'
              }}
            >
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
          )}
          {hasNext && (
            <button
              type="button"
              onClick={onNext}
              aria-label="Next photo"
              style={{
                position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)',
                width: 44, height: 44, borderRadius: 10,
                background: '#303030', border: '1px solid #626262',
                color: '#F5F5F5', cursor: 'pointer',
                display: 'grid', placeItems: 'center'
              }}
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Section tag picker, chooses which scope card the photo
            attaches to on the proposal. Auto-saves on pick. */}
        <div style={{ padding: '0 16px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
            <Eyebrow tone="gold">
              Scope section
            </Eyebrow>
            {sectionTag && (
              <button
                type="button"
                onClick={clearTag}
                style={{
                  background: 'transparent', border: 'none',
                  color: '#C9C9C9',
                  fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600,
                  cursor: 'pointer', padding: '8px 0', minHeight: 44
                }}
              >
                Clear
              </button>
            )}
          </div>
          <select
            aria-label="Scope section"
            value={showCustom ? '__custom__' : sectionTag}
            onChange={(event) => pickSection(event.target.value)}
            className="fh-photo-lightbox__scope"
          >
            <option value="">No section</option>
            {SCOPE_SECTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
            <option value="__custom__">Other…</option>
          </select>
          {showCustom && (
            <input
              type="text"
              aria-label="Custom scope section"
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              onBlur={commitCustom}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur() } }}
              placeholder="Type a section name (e.g. Stairs)"
              style={{
                width: '100%', padding: '8px 12px', borderRadius: 10,
                background: 'var(--v3-border-mid)', border: '1px solid var(--v3-border-mid)',
                color: '#F5F5F5', fontFamily: 'var(--font-body)',
                fontSize: 14, outline: 'none'
              }}
            />
          )}
        </div>

        {/* Caption editor */}
        <div style={{ padding: '4px 16px 24px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Eyebrow tone="gold">
            Caption
          </Eyebrow>
          <textarea
            aria-label="Photo caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onBlur={() => { void commitCaption() }}
            rows={2}
            placeholder="What's in this photo?"
            style={{
              width: '100%', padding: '12px 12px', borderRadius: 10,
              background: 'var(--v3-border-mid)', border: '1px solid var(--v3-border-mid)',
              color: '#F5F5F5', fontFamily: 'var(--font-body)',
              fontSize: 14, outline: 'none', resize: 'vertical', minHeight: 50
            }}
          />
        </div>
      </motion.div>
    </>,
    document.body
  )
}

/* ============================================================
   BeforeAfterSlider, drag a vertical divider to wipe between two photos
   ============================================================ */

function BeforeAfterSlider({ beforeUrl, afterUrl, beforeLabel, afterLabel }: any) {
  const containerRef = useRef<any>(null)
  const [pct, setPct] = useState(50)

  function onMove(clientX: any) {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
    setPct(Math.round((x / rect.width) * 100))
  }

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onMove(e.clientX) }}
      onPointerMove={(e) => { if (e.buttons === 1 || e.pointerType === 'touch') onMove(e.clientX) }}
      style={{
        position: 'relative',
        aspectRatio: '4 / 3',
        borderRadius: 10,
        overflow: 'hidden',
        background: '#141414',
        userSelect: 'none',
        touchAction: 'none',
        cursor: 'ew-resize'
      }}
    >
      {/* AFTER, full width underneath */}
      <img loading="lazy"src={afterUrl}
        alt={afterLabel || 'After'}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
      {/* BEFORE, clipped to pct */}
      <div style={{
        position: 'absolute', inset: 0,
        clipPath: `polygon(0 0, ${pct}% 0, ${pct}% 100%, 0 100%)`
      }}>
        <img loading="lazy"src={beforeUrl}
          alt={beforeLabel || 'Before'}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>
      {/* Divider */}
      <div style={{
        position: 'absolute', top: 0, bottom: 0, left: `${pct}%`,
        width: 2, background: 'var(--v3-primary)',
        boxShadow: '0 0 12px rgba(201, 150, 58, 0.7)',
        transform: 'translateX(-1px)'
      }} />
      <div style={{
        position: 'absolute', top: '50%', left: `${pct}%`,
        transform: 'translate(-50%, -50%)',
        width: 32, height: 32, borderRadius: 10,
        background: 'var(--v3-primary)',
        display: 'grid', placeItems: 'center',
        color: 'var(--v3-on-primary)', boxShadow: '0 4px 12px rgba(20, 20, 20,0.4)',
        pointerEvents: 'none'
      }}>
        <GitCompareArrows size={14} aria-hidden="true" />
      </div>
      {/* Labels */}
      <div style={{
        position: 'absolute', top: 8, left: 8,
        padding: '4px 8px', borderRadius: 10,
        background: 'rgba(20, 20, 20, 0.6)', backdropFilter: 'blur(4px)',
        fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
        letterSpacing: 0, color: '#F5F5F5'
      }}>
        Before
      </div>
      <div style={{
        position: 'absolute', top: 8, right: 8,
        padding: '4px 8px', borderRadius: 10,
        background: 'rgba(20, 20, 20, 0.6)', backdropFilter: 'blur(4px)',
        fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
        letterSpacing: 0, color: '#F5F5F5'
      }}>
        After
      </div>
    </div>
  )
}
