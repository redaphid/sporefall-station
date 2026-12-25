/**
 * The line the player reads while the game loads. The markup is in index.html,
 * first child of #ui, so it shows before any script arrives and everything
 * mounted later (menu, boot error, cards) lies on top of it.
 */
export interface BootProgress {
  /** `loaded` of `total` art files are in (a file that failed counts: it is over). */
  files(loaded: number, total: number): void
  say(text: string): void
  /** Take the line down for good. Safe to call every frame. */
  done(): void
  readonly showing: boolean
}

export const bootProgress = (page: Document): BootProgress => {
  let el = page.querySelector<HTMLElement>('[data-role="boot-progress"]')
  const text = el?.querySelector('[data-part="text"]')
  const bar = el?.querySelector<HTMLElement>('[data-part="bar"]')
  const say = (t: string): void => {
    if (text) text.textContent = t
  }
  return {
    files(loaded, total) {
      say(total > 0 ? `Loading ${loaded} of ${total}` : 'Loading…')
      if (bar) bar.style.width = `${total > 0 ? (loaded / total) * 100 : 0}%`
    },
    say,
    done() {
      el?.remove()
      el = null
    },
    get showing() {
      return el !== null
    },
  }
}
