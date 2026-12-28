// Interactive UI chrome — the press-exempt layer.
//
// Any element carrying `data-ui-chrome` (or nested inside one) is INTERACTIVE
// UI, not play space: a press landing on it must NEVER enter the game-input /
// inspect press classification (pressModel.ts) — the chrome element owns its
// tap outright. The touch layer (touch.ts) and the canvas inspect wiring
// (overlay.ts) both consult isUiChrome() before feeding a press to their
// trackers, so marking an overlay is sufficient — no per-overlay carve-outs.
//
// Mark every clickable overlay (settings gear/panel, mission chip/panel,
// inspect-card affordances, menus, game-over screen…) with markUiChrome so the
// NEXT overlay added is exempt by construction instead of by luck.
//
// Hit-test reality check: marking is only half the contract. Chrome must ALSO
// sit where touches can reach it — on the UI layer (#ui, the same layer as the
// touch controls' full-screen stick zones) with a z-index above them. Chrome
// mounted on the canvas host (#app) is UNDER #ui in the browser's hit test, so
// on a phone the stick zones swallow every touch before it arrives, no matter
// what z-index the chrome asks for — #app and #ui are sibling stacking
// contexts, so z-indexes inside one never compete with the other. That exact
// trap is how the settings gear shipped mouse-only.

export const markUiChrome = (el: HTMLElement): void => {
  el.dataset.uiChrome = ''
}

/** Let a small button be hit a little way outside its edges, by `[top, right,
 * bottom, left]` px. It looks the same and measures the same: the HUD keeps clear
 * of the box it can see. The button has to be positioned. */
export const widenTap = (button: HTMLElement, reach: readonly [number, number, number, number]): void => {
  const pad = document.createElement('span')
  pad.dataset.tapPad = ''
  pad.style.cssText = `position:absolute;inset:${reach.map((px) => `${-px}px`).join(' ')}`
  button.append(pad)
}

/** A button among the fighting gives the keyboard back once the mouse has clicked it.
 * Else the next Space would press it again, and it was meant for a frog. Whoever got
 * there with Tab is still on it. */
export const handBackKeys = (button: HTMLElement): void =>
  button.addEventListener('click', (ev) => {
    if (ev.detail > 0) button.blur()
  })

/** The two buttons in the corner, 34 px and 8 px apart: out to the glass above,
 * half the gap between them, and only a little down, where a card may lie. And the one
 * that hangs under them once a run is over. */
export const CORNER_REACH = { pause: [10, 4, 4, 8], gear: [10, 10, 4, 4], under: [4, 10, 8, 8] } as const

/** Did this event target land on (or inside) marked UI chrome? */
export const isUiChrome = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[data-ui-chrome]') !== null
