// Photos taken on the Capture screen (flows-ops-18). A photo belongs to
// a job (fh_job_files.job_id is required), so Capture keeps the picture on
// the screen until it knows the job, then files it here the way the job's
// Files tab does (screens/ContactDetail/sections/Photos.tsx): re-encode to
// JPEG through a canvas, which drops the location and camera details, put
// it in the private job-photos bucket, then write the photo row. With no
// signal, or an answer a retry can get past, the photo waits in the
// offline outbox and lands when the connection returns.

import { supabase } from './supabase.ts'
import { compressImageToBlob } from './docIntelligence.ts'
import { drainOutcome, queuePhoto } from './outbox.ts'
import { createUuid } from './uuid.ts'

const BUCKET = 'job-photos'
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024

export type FiledPhotos = {
  /** Photos now on the job. */
  saved: number
  /** Photos waiting in the outbox for signal. */
  queued: number
  /** Photos that could not be filed, kept so the person can try again. */
  failed: File[]
}

/** The job and person a photo files under, and where its image goes. */
function photoRecord(file: Pick<File, 'name'>, { jobId, userId, id = createUuid(), size }: { jobId: string; userId: string; id?: string; size: number }) {
  const path = `${userId}/${jobId}/${id}.jpg`
  return {
    path,
    row: { id, user_id: userId, job_id: jobId, filename: file.name, storage_path: path, mime_type: 'image/jpeg', size_bytes: size, kind: 'photo' }
  }
}

export async function fileJobPhotos(files: File[], { jobId, userId }: { jobId: string; userId: string }): Promise<FiledPhotos> {
  const out: FiledPhotos = { saved: 0, queued: 0, failed: [] }
  for (const file of files) {
    if (file.size > MAX_PHOTO_BYTES) { out.failed.push(file); continue }
    let blob: Blob | null
    try {
      blob = await compressImageToBlob(file, 1_500_000, 1800)
    } catch {
      blob = null
    }
    if (!blob) { out.failed.push(file); continue }
    const { path, row } = photoRecord(file, { jobId, userId, size: blob.size })
    const queue = async () => {
      if (await queuePhoto({ bucket: BUCKET, path, blob: blob as Blob, contentType: 'image/jpeg', row })) out.queued += 1
      else out.failed.push(file)
    }
    if (navigator.onLine === false) { await queue(); continue }
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: false, contentType: 'image/jpeg' })
    if (upErr) {
      if (drainOutcome(upErr) !== 'dropped') await queue()
      else out.failed.push(file)
      continue
    }
    const { error: insErr, status } = await supabase.from('fh_job_files').insert(row)
    if (insErr) {
      if (drainOutcome(insErr, status) !== 'dropped') {
        await queue()
      } else {
        // Refused for good: take the image back down so nothing is left in
        // storage with no photo row pointing at it.
        void supabase.storage.from(BUCKET).remove([path]).catch(() => {})
        out.failed.push(file)
      }
      continue
    }
    out.saved += 1
  }
  return out
}
