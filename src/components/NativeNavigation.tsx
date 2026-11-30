import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { appPathFromNative, onNativeMessage } from '../lib/nativeShell.ts'

// Inside the phone app, a tapped notification asks the page to open its
// link (a quote, a job, the inbox). The page moves there in place, with no
// reload. Nothing happens in a plain browser.
export default function NativeNavigation() {
  const navigate = useNavigate()
  useEffect(() => onNativeMessage((message) => {
    if (message.type !== 'navigate') return
    const path = appPathFromNative(message.path)
    if (path) navigate(path)
  }), [navigate])
  return null
}
