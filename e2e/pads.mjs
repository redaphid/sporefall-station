// Controllers nobody holds. Runs in the page before the game does: `plugIn(n)` puts n
// of them on the table, `press(pad, button, down)` presses one.
export const PADS = `
  window.__pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.__pads })
  window.plugIn = (n) => { window.__pads = Array.from({ length: n }, (_, index) => ({
    index, id: 'Sporefall Station Fake Pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true,
    timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  })) }
  window.press = (pad, i, on) => { window.__pads[pad].buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 } }
`
