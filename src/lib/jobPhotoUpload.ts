// Capture and the job gallery use the same two step upload. A File held
// for retry keeps its original identity, even when IndexedDB was full.
// Separate picks with identical names and sizes remain separate photos.
import { getActiveOrgId, supabase } from './supabase.ts'
import { compressImageToBlob } from './docIntelligence.ts'
import { photoOutcome, photoSession, queuePhoto } from './outbox.ts'
import { createUuid } from './uuid.ts'

const BUCKET = 'job-photos'
const TYPE = 'image/jpeg'
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024

type Destination = { jobId: string; userId: string }
type UploadResult =
  | { status: 'saved'; id: string; blob: Blob }
  | { status: 'queued' | 'failed' | 'full' | 'large' | 'unreadable' }

type Attempt = Destination & {
  stillCurrent: () => boolean
  orgId: string | null
  id: string
  uploaded: boolean
  triedUpload: boolean
  triedRow: boolean
  result?: Promise<UploadResult>
}

const attempts = new WeakMap<File, Attempt>()

export function startPhotoBatch(target: Destination) {
  const orgId = getActiveOrgId()
  const stillCurrent = photoSession()
  return (file: File): Promise<UploadResult> => {
    if (!stillCurrent()) return Promise.resolve({ status: 'failed' })
    return uploadJobPhoto(file, target, orgId, stillCurrent)
  }
}

function uploadJobPhoto(file: File, target: Destination, orgId: string | null, stillCurrent: () => boolean): Promise<UploadResult> {
  let attempt = attempts.get(file)
  if (!attempt || !attempt.stillCurrent() || attempt.userId !== target.userId || attempt.jobId !== target.jobId || attempt.orgId !== orgId) {
    attempt = { ...target, stillCurrent, orgId, id: createUuid(), uploaded: false, triedUpload: false, triedRow: false }
    attempts.set(file, attempt)
  }
  // Two taps or a remount can hand us the very same file while it is
  // still processing. Let them observe one result.
  if (attempt.result) return attempt.result
  const current = attempt
  current.result = send(file, current).then(result => {
    if (result.status !== 'saved' && result.status !== 'queued') current.result = undefined
    return result
  })
  return current.result
}

async function send(file: File, attempt: Attempt): Promise<UploadResult> {
  if (file.size > MAX_PHOTO_BYTES) return { status: 'large' }
  let blob: Blob | null
  try {
    // Re-encode to strip location data before either storage or IndexedDB.
    blob = await compressImageToBlob(file, 1_500_000, 1800)
  } catch {
    return { status: 'unreadable' }
  }
  if (!blob) return { status: 'unreadable' }
  if (!attempt.stillCurrent()) return { status: 'failed' }
  const { id, jobId, userId, orgId } = attempt
  const path = `${userId}/${jobId}/${id}.jpg`
  const row = {
    id, user_id: userId, job_id: jobId, filename: file.name, storage_path: path,
    mime_type: TYPE, size_bytes: blob.size, kind: 'photo', ...(orgId ? { org_id: orgId } : {})
  }
  const park = async (): Promise<UploadResult> => {
    if (!attempt.stillCurrent()) return { status: 'failed' }
    const queued = await queuePhoto({
      bucket: BUCKET, path, blob, contentType: TYPE, row, userId, uploaded: attempt.uploaded
    }).catch(() => false)
    return { status: queued ? 'queued' : 'full' }
  }
  if (navigator.onLine === false) return park()
  try {
    if (!attempt.uploaded) {
      const upsert = attempt.triedUpload
      attempt.triedUpload = true
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert, contentType: TYPE })
      if (error) return photoOutcome(error) === 'dropped' ? { status: 'failed' } : park()
      attempt.uploaded = true
    }
    if (!attempt.stillCurrent()) return { status: 'failed' }
    const retry = attempt.triedRow
    attempt.triedRow = true
    const table = supabase.from('fh_job_files')
    const { error, status } = retry
      ? await table.upsert(row, { onConflict: 'id', ignoreDuplicates: true })
      : await table.insert(row)
    if (!error) return { status: 'saved', id, blob }
    if (photoOutcome(error, status) !== 'dropped') return park()
    // Clean up a known rejected first insert only. A lost answer on an
    // earlier try could mean a live gallery row already points here.
    if (attempt.stillCurrent() && !retry && error.code !== '23505') {
      attempt.uploaded = false
      await supabase.storage.from(BUCKET).remove([path]).catch(() => {})
    }
    return { status: 'failed' }
  } catch (error) {
    return photoOutcome(error) === 'dropped' ? { status: 'failed' } : park()
  }
}
