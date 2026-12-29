// "P2 joined the run": which of the little people is that? The one with the mint ring.
// The numeral says it, the colour says it faster (render/playerIdentity.ts).

import { playerColor } from '../render/playerIdentity'

const NAME = /(\bP[1-9]\d*\b)/
const slotOf = (name: string): number => +name.slice(1) - 1

/** The friends a line names, by slot. */
export const namedIn = (line: string): number[] => line.split(NAME).flatMap((part, i) => (i % 2 === 0 ? [] : slotOf(part)))

/** The friends a line names, each in the colour they wear. The words stay the words. */
export const wearColours = (el: HTMLElement): void => {
  const line = el.textContent ?? ''
  const parts = line.split(NAME).map((part, i): string | HTMLElement => {
    if (i % 2 === 0) return part
    const name = document.createElement('span')
    name.textContent = part
    name.style.color = playerColor(slotOf(part))
    return name
  })
  if (parts.length > 1) el.replaceChildren(...parts)
}
