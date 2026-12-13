// A partial failure keeps only the failed photos in Capture. Each File
// retains its identity in the shared job photo uploader until it lands.
import { startPhotoBatch } from './jobPhotoUpload.ts'
export { MAX_PHOTO_BYTES } from './jobPhotoUpload.ts'

export type FiledPhotos = {
  saved: number
  queued: number
  failed: File[]
}

export async function fileJobPhotos(files: File[], target: { jobId: string; userId: string }): Promise<FiledPhotos> {
  const out: FiledPhotos = { saved: 0, queued: 0, failed: [] }
  const upload = startPhotoBatch(target)
  for (const file of new Set(files)) {
    const result = await upload(file)
    if (result.status === 'saved') out.saved += 1
    else if (result.status === 'queued') out.queued += 1
    else out.failed.push(file)
  }
  return out
}
