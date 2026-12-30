// The pages before a game: the lobby, nearby games, join, play online. Each is one
// centred column over everything else, on a stage as short as 320 px.
//
// A centred column that is too tall runs off BOTH ends, and nothing scrolls back to
// the top half; that is how a lobby of seven lost its Start button. So the centring is
// done inside a box at least as tall as the page: too much then only runs off the
// bottom, where a finger can follow. The row with the way on and the way back is
// `sticky`, so it is in sight wherever the list has been scrolled to.
//
// Sizes are the STAGE's (cqh, @container), never the glass's: see menu.ts.

import { markUiChrome } from './chrome'
import { MENU_CONFIRM_BUTTONS, type GamepadMenuNavOptions } from './gamepadMenu'
import { FINGER_SCROLL } from './orientation'
import { isWayOut } from './wayOut'

const SPACE = '#0b0b12'

const CSS = `
.sf-page{position:absolute;inset:0;container-type:size;${FINGER_SCROLL};overscroll-behavior:contain;
  pointer-events:auto;background:${SPACE};color:#eee;font:16px system-ui;text-align:center}
.sf-page__inner{box-sizing:border-box;min-height:100%;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:clamp(5px,2.6cqh,12px);
  padding:max(8px,var(--sf-safe-top,0px)) max(16px,var(--sf-safe-right,0px)) 0 max(16px,var(--sf-safe-left,0px))}
.sf-page__title{font:800 22px/1.2 system-ui}
.sf-page__text{opacity:.7;line-height:1.35;max-width:min(360px,100%)}
.sf-page__list{display:flex;flex-direction:column;gap:6px;box-sizing:border-box;width:min(300px,100%)}
.sf-page__row{box-sizing:border-box;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  background:#ffffff12;border-radius:8px;padding:8px 12px}
.sf-page__actions{position:sticky;bottom:0;z-index:1;align-self:stretch;background:${SPACE};
  display:flex;gap:10px;flex-wrap:wrap;justify-content:center;
  padding:4px 0 max(8px,var(--sf-safe-bottom,0px))}
.sf-page__btn{box-sizing:border-box;min-height:44px;font:700 17px system-ui;padding:10px 22px;border-radius:10px;
  border:2px solid #ffffff2e;background:#ffffff10;color:#eee;cursor:pointer;touch-action:manipulation}
.sf-page__btn--go{border-color:#7fd17f;background:#7fd17f;color:${SPACE}}
.sf-page__square{display:none}
@container (max-height:560px) and (min-width:480px){
  .sf-page__list{flex-flow:row wrap;justify-content:center;width:min(640px,100%)}
  .sf-page__list>*{flex:0 1 auto;min-width:150px;max-width:100%}
  .sf-page__list>.sf-page__row{flex:none;min-width:0;width:calc(25% - 5px);padding:8px} /* a full crew: two rows of four */
}
/* Only where it can be seen from a sofa: on nothing that is held in a hand. As large as
   two rows of friends leave it, and they stand in rows of four there on any height. */
@container (min-height:520px) and (min-width:640px){
  .sf-page__square:not(:empty){display:block;flex:none;height:min(300px,100cqh - 310px)}
  .sf-page__square--off{opacity:.12}
  .sf-page__square>svg{display:block;height:100%}
  .sf-page__square:not(:empty)~.sf-page__list{flex-flow:row wrap;justify-content:center;width:min(640px,100%)}
  .sf-page__square:not(:empty)~.sf-page__list>.sf-page__row{flex:none;min-width:0;width:calc(25% - 5px);padding:8px}
}
`

const STYLE_ID = 'sf-page-style'

const installStyle = (): void => {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.append(style)
}

/** The page, not yet on the screen, and the column its content goes in. */
export const createPage = (role: string): { page: HTMLElement; column: HTMLElement } => {
  installStyle()
  const page = document.createElement('div')
  markUiChrome(page) // press-exempt UI chrome (chrome.ts)
  page.dataset.role = role
  page.className = 'sf-page'
  const column = document.createElement('div')
  column.className = 'sf-page__inner'
  page.append(column)
  return { page, column }
}

export const pageDiv = (part: 'title' | 'text' | 'list' | 'row' | 'actions' | 'square', text = ''): HTMLDivElement => {
  const el = document.createElement('div')
  el.className = `sf-page__${part}`
  el.textContent = text // some of it comes off the wire: text, never markup
  return el
}

export const pageButton = (label: string, onClick?: () => void, go = false): HTMLButtonElement => {
  const b = document.createElement('button')
  b.className = `sf-page__btn${go ? ' sf-page__btn--go' : ''}`
  b.textContent = label
  if (onClick) b.addEventListener('click', onClick)
  return label === BACK_LABEL ? isWayOut(b) : b
}

export const BACK_LABEL = 'Back to menu'

const B = 1

/** On these pages B is the way back, so it is not one of the buttons that confirm. */
export const padOnPage = (leave: () => void): GamepadMenuNavOptions => ({
  confirmButtons: MENU_CONFIRM_BUTTONS.filter((b) => b !== B),
  back: { buttons: [B], run: leave },
})
