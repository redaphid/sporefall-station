// "P2 joined the run": which of the little people is that? The one with the mint ring.
// The numeral says it, the colour says it faster (render/playerIdentity.ts).

import { playerColor } from '../render/playerIdentity'

/** The friends a line names, each in the colour they wear. The words stay the words. */
export const wearColours = (el: HTMLElement): void => {
  const line = el.textContent ?? ''
  const parts = line.split(/(\bP[1-9]\d*\b)/).map((part, i): string | HTMLElement => {
    if (i % 2 === 0) return part
    const name = document.createElement('span')
    name.textContent = part
    name.style.color = playerColor(+part.slice(1) - 1)
    return name
  })
  if (parts.length > 1) el.replaceChildren(...parts)
}
