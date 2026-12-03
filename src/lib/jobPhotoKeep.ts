// A photo taken on the job page is safe the moment it is taken.
//
// The camera button hands its photos to the job's Photos section, which
// uploads them. That section's code loads on demand, so with no signal and
// a section never opened, there was nothing to hand them to: the page fell
// over and the photos, held only in memory, were gone (UI and UX audit,
// states-m1).
//
// takeJobPhotos first asks whether the section's code is on the phone. If
// it is, nothing changes: the section takes the photos. If it is not, the
// photos go straight into the outbox (lib/outbox.ts), exactly as the
// section queues them in a dead zone: re-encoded to drop GPS and camera
// data, then the image and its fh_job_files row as one entry that uploads
// when the signal is back. The person stays on the job and reads "Saved
// offline".
//
// The row and the path are built the same way as in
// screens/ContactDetail/sections/Photos.tsx (uploadFiles); keep the two in
// step.

import { compressImageToBlob } from './docIntelligence.ts'
import { flushOutbox, queuePhoto } from './outbox.ts'
import { loadAhead } from './routePrefetch.ts'
import { toastError, toastSuccess } from './toast.ts'
import { createUuid } from './uuid.ts'

export const JOB_PHOTO_BUCKET = 'job-photos'
export const JOB_PHOTO_MAX_BYTES = 10 * 1024 * 1024 // 10 MB per photo

// How long a weak signal gets to deliver the section before the photos are
// kept on the phone instead.
const SECTION_WAIT_MS = 2500

type KeepDeps = {
  compress: (file: File) => Promise<Blob | null>
  queue: typeof queuePhoto
  uuid: () => string
}

const realDeps: KeepDeps = {
  compress: (file) => compressImageToBlob(file, 1_500_000, 1800),
  queue: queuePhoto,
  uuid: createUuid
}

export type KeptPhotos = {
  kept: number
  tooLarge: string[]
  unreadable: string[]
  /** The phone's offline storage is full. */
  noRoom: string[]
}

/** Put each photo in the outbox. Never throws: every photo ends in one of the lists. */
export async function keepJobPhotos(
  files: File[],
  { jobId, userId }: { jobId: string; userId: string },
  deps: KeepDeps = realDeps
): Promise<KeptPhotos> {
  const result: KeptPhotos = { kept: 0, tooLarge: [], unreadable: [], noRoom: [] }
  for (const file of files) {
    if (file.size > JOB_PHOTO_MAX_BYTES) { result.tooLarge.push(file.name); continue }
    let blob: Blob | null = null
    try {
      blob = await deps.compress(file)
    } catch {
      blob = null
    }
    if (!blob) { result.unreadable.push(file.name); continue }
    const rowId = deps.uuid()
    const path = `${userId}/${jobId}/${rowId}.jpg`
    const row = {
      id: rowId,
      user_id: userId,
      job_id: jobId,
      filename: file.name,
      storage_path: path,
      mime_type: 'image/jpeg',
      size_bytes: blob.size,
      kind: 'photo'
    }
    const ok = await deps.queue({ bucket: JOB_PHOTO_BUCKET, path, blob, contentType: 'image/jpeg', row, userId }).catch(() => false)
    if (ok) result.kept += 1
    else result.noRoom.push(file.name)
  }
  return result
}

/** True when a chunk is, or within the wait becomes, loaded. Never throws, never reloads. */
export function codeOnPhone(load: () => Promise<unknown>, waitMs = SECTION_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), waitMs)
    void loadAhead(load).then((ok) => { clearTimeout(timer); resolve(ok) })
  })
}

/**
 * The job page's camera took photos. `section` imports the Photos
 * section's code and `open` hands the photos to it.
 */
export async function takeJobPhotos(
  files: File[],
  { jobId, userId, section, open }: {
    jobId: string | undefined
    userId: string | undefined
    section: () => Promise<unknown>
    open: (files: File[]) => void
  }
): Promise<void> {
  if (files.length === 0) return
  if (!jobId || !userId || await codeOnPhone(section)) { open(files); return }
  const { kept, tooLarge, unreadable, noRoom } = await keepJobPhotos(files, { jobId, userId })
  if (kept > 0) toastSuccess('Saved offline', `${kept} photo${kept === 1 ? '' : 's'} will upload when signal returns`)
  for (const name of tooLarge) toastError('Photo too large', `${name} exceeds 10 MB`)
  for (const name of unreadable) toastError("Couldn't process photo", `${name} was skipped. Try another photo.`)
  for (const name of noRoom) toastError("Couldn't save offline", `${name}: offline storage is full`)
  // A weak signal rather than none: try the upload now, the outbox keeps it otherwise.
  if (kept > 0) void flushOutbox()
}
