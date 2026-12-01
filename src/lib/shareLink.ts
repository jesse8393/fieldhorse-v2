// Handing a customer link on: Share link on a quote, an invoice, a job's
// money and a client statement.
//
// Inside the phone app the phone's own share sheet takes the link, so it
// goes straight to Messages or Mail. In a browser the link is copied to
// the clipboard. A browser can refuse that copy (Safari does when the tap
// was followed by a network call, as minting a link is): the person then
// gets a Copy link button, whose tap the browser does allow. The raw
// address is never put in a toast, where it could not be tapped or copied
// and left with the toast.

import { shareNatively } from './nativeShell.ts'
import { sonnerToast, toastError, toastSuccess } from './toast.ts'

export type SharedLink = { url: string; title?: string; text?: string }

/** The words for this link: the toast once it is copied, and its title while it waits for the Copy link tap. */
export type LinkWords = { copied: string; hint?: string; ready?: string }

export type LinkOutcome = 'shared' | 'copied' | 'offered'

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function offerCopy(url: string, words: LinkWords) {
  sonnerToast(words.ready ?? 'Link ready', {
    description: 'Tap Copy link, then paste it into a text or an email.',
    // Stays until it is used or closed, like Undo: the link is behind it.
    duration: Infinity,
    // A phone target: Sonner's own action button is 24 px tall.
    actionButtonStyle: { minHeight: 44, padding: '0 16px', fontSize: 14, fontWeight: 600 },
    action: {
      label: 'Copy link',
      onClick: async () => {
        if (await writeClipboard(url)) toastSuccess(words.copied, words.hint)
        else toastError("Couldn't copy the link", 'This browser does not allow copying here. Send it by email instead.')
      },
    },
  })
}

/** Copies a link and says so, or offers the Copy link button when the browser refuses. */
export async function copyLink(url: string, words: LinkWords): Promise<Exclude<LinkOutcome, 'shared'>> {
  if (await writeClipboard(url)) {
    toastSuccess(words.copied, words.hint)
    return 'copied'
  }
  offerCopy(url, words)
  return 'offered'
}

/**
 * The share sheet inside the phone app, the clipboard in a browser.
 * Resolves with what happened, and has already told the person.
 */
export async function shareOrCopyLink(link: SharedLink, words: LinkWords): Promise<LinkOutcome> {
  if (shareNatively(link)) return 'shared'
  return copyLink(link.url, words)
}
