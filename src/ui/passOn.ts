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
