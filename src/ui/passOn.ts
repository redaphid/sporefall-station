/** Hand a link over: by the phone's own sheet, or else onto the clipboard. Returns what to
 * say about it, or nothing when they thought better of it. */
export const passOn = async (text: string, url: string): Promise<string | undefined> => {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Sporefall Station', text, url })
      return 'Sent'
    }
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === 'AbortError') return undefined
    // No sheet for this page, or none for a press on a controller.
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`)
    return 'Link copied'
  } catch {
    return 'Could not copy'
  }
}

export const SEND_LABEL = 'Send it'
/** How long it says how that went. */
const SENT_MS = 2500

/** `b` stands beside a room code, and sends it. `onSend` resolves to what there is to say
 * about that, or to nothing when they thought better of it. */
export const sendsIt = (b: HTMLButtonElement, onSend: () => Promise<string | undefined>): HTMLButtonElement => {
  let away = false
  let back: ReturnType<typeof setTimeout> | undefined
  b.textContent = SEND_LABEL
  b.dataset.role = 'send-code'
  b.addEventListener('click', () => {
    if (away) return // the sheet is up
    away = true
    clearTimeout(back)
    void onSend().then((words) => {
      away = false
      b.textContent = words ?? SEND_LABEL
      back = setTimeout(() => (b.textContent = SEND_LABEL), SENT_MS)
    })
  })
  return b
}
