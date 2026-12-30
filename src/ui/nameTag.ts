// "Who is P2?" "Me!" "Who is me?"
//
// One's own row in the lobby (menu.ts) opens this: a field, and "Done". It lies at the top
// of the glass, because a phone's own keyboard takes the lower half. No letters is an
// answer too, and then one is P2 again.

import { NAME_MOST } from '../app/callName'
import { createPage, padOnPage, pageButton, pageDiv } from './fullPage'
import { installGamepadMenuNav } from './gamepadMenu'
import { currentRotation } from './orientation'
import { isWayOut } from './wayOut'

export interface Naming {
  /** What this player is called now, or ''. */
  now(): string
  say(name: string): void
}

/** Ask, over `lobby`. `over` runs once it is off the glass, and hears whether they closed it
 * themselves. Returns the way to take it off from outside: a host does not wait for
 * somebody's third letter. */
export const askName = (lobby: HTMLElement, { now, say }: Naming, over: (byHand: boolean) => void): (() => void) => {
  const { page, column } = createPage('your-name')
  page.style.zIndex = '3'
  column.style.justifyContent = 'flex-start'
  column.style.paddingTop = 'max(8px, 5cqh, var(--sf-safe-top, 0px))'
  if (currentRotation()) column.style.alignItems = 'flex-start' // held upright, that keyboard is at the other end
  const input = document.createElement('input')
  Object.assign(input, { maxLength: NAME_MOST, autocomplete: 'off', spellcheck: false, value: now(), placeholder: 'Your name' })
  input.setAttribute('autocapitalize', 'words')
  input.setAttribute('enterkeyhint', 'done')
  input.setAttribute('aria-label', 'Your name')
  input.style.cssText =
    'flex:1;min-width:0;box-sizing:border-box;font:700 20px system-ui;text-align:center;padding:10px;border-radius:10px;' +
    'border:2px solid #ffffff2e;background:#ffffff08;color:#eee'
  const row = document.createElement('div')
  row.style.cssText = 'display:flex;gap:8px;width:min(320px,100%)'

  const end = (byHand: boolean): void => {
    stopNav()
    page.remove()
    over(byHand)
  }
  const close = (): void => end(true)
  isWayOut(page, close) // Back is no "Done": it takes the field away, and not the room
  const done = pageButton('Done', () => {
    const name = input.value.trim()
    close()
    if (name !== now()) say(name)
  }, true)
  input.addEventListener('keydown', (ev) => {
    if (ev.isComposing) return // that Enter picks a word, and is not the end of it
    if (ev.key === 'Enter') done.click()
    else if (ev.key === 'Escape') close()
    else return
    ev.preventDefault()
  })
  const stopNav = installGamepadMenuNav(() => [done], padOnPage(close))
  row.append(input, done)
  column.append(pageDiv('title', 'What do they call you?'), row)
  lobby.append(page)
  // Inside the tap, or a phone does not bring its keyboard.
  input.focus()
  input.select()
  return () => end(false)
}
