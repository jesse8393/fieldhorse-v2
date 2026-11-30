// mobile/lib/saveFile.ts
//
// A WebView cannot download a file the way a browser tab does, so the page
// hands PDFs and CSV exports to the app (src/lib/nativeShell.ts,
// saveFileNatively). The app writes the file to its cache and opens the
// share sheet: Save to Files, Mail, Messages, AirDrop, Print, and a preview.

import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'
import { SAVE_TYPES, safeFileName } from './shell'

export async function saveAndShare(filename: string, mimeType: string, base64: string): Promise<boolean> {
  const type = SAVE_TYPES[mimeType]
  if (!type || !FileSystem.cacheDirectory) return false
  const uri = `${FileSystem.cacheDirectory}${safeFileName(filename, mimeType)}`
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 })
  if (!(await Sharing.isAvailableAsync())) return false
  await Sharing.shareAsync(uri, { mimeType, UTI: type.uti, dialogTitle: safeFileName(filename, mimeType) })
  return true
}
