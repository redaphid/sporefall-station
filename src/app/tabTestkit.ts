// A browser tab with chairs in it, and then the game: the history as a page sees it.

import { vi } from 'vitest'

interface Step {
  state: unknown
  url?: string
}
/** happy-dom's own: it moves the address, and nothing else of it is asked. */
const real = history
const goTo = (url: string): void => real.replaceState(null, '', url)

export const tab = {
  pages: [{ state: null }] as Step[],
  at: 0,
  /** They are at the chairs. */
  out: false,
  /** The browser does not say when it has gone back. */
  silent: false,
  /** Move `by` pages, as the browser's own buttons do. */
  go(by: number): void {
    const to = tab.at + by
    if (to < 0) tab.out = true
    if (to < 0 || to >= tab.pages.length) return
    tab.at = to
    goTo(tab.pages[to].url ?? location.href)
    if (!tab.silent) window.dispatchEvent(new Event('popstate'))
  },
}

/** A step, at the address it is given or the one they are at. */
const page = (state: unknown, url: string = location.href): Step => {
  const { href } = new URL(url, location.href)
  goTo(href)
  return { state, url: href }
}
/** Going back is heard of a little later. */
export const tabHistory = {
  get state() {
    return tab.pages[tab.at].state
  },
  get length() {
    return tab.pages.length
  },
  pushState: vi.fn((state: unknown, _?: string, url?: string) => {
    tab.pages = [...tab.pages.slice(0, ++tab.at), page(state, url)]
  }),
  replaceState: vi.fn((state: unknown, _?: string, url?: string) => void (tab.pages[tab.at] = page(state, url))),
  back: vi.fn(() => void setTimeout(() => tab.go(-1))),
  go: vi.fn((by: number) => void setTimeout(() => tab.go(by))),
}

let off: (() => void)[] = []
/** What pages before this one listen to is their own affair: `closeTab` ends it. */
export const openTab = (): void => {
  Object.assign(tab, { pages: [page(null)], at: 0, out: false, silent: false })
  for (const fn of [tabHistory.pushState, tabHistory.replaceState, tabHistory.back, tabHistory.go]) fn.mockClear()
  vi.stubGlobal('history', tabHistory)
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, on: EventListener, how?: boolean) => {
      off.push(() => target.removeEventListener(type, on, how))
      add(type, on, how)
    }) as never)
  }
}
export const deafen = (): void => {
  for (const forget of off) forget()
  off = []
}
/** Leaves the stubs of globals to whoever made more of them. */
export const closeTab = (): void => {
  deafen()
  vi.restoreAllMocks()
}
