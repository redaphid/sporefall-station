// How somebody else is doing, as a bar with a number on it: on their plate, and over
// the shoulder of whoever watches them.

import type { Life } from './plateModel'
import { say } from './say'

export const LIFE_BAR_STYLE = `
.sf-bar{position:relative;contain:strict;box-sizing:border-box;border:1px solid #000;background:#1c1f26cc;border-radius:3px;overflow:hidden}
.sf-bar>i{position:absolute;inset:0;transform-origin:0 0}
.sf-bar>i:first-child{background:#ffd9a0;transition:transform .5s .25s}
.sf-better>i:first-child{transition:none}
.sf-bar>b{position:absolute;right:5px;font:800 12px/14px system-ui;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000}`

const GREEN = 'linear-gradient(#7fd17f,#4a9a4a)'
const RED = 'linear-gradient(#d17f7f,#9a4a4a)'

/** Fills an empty `bar`. In a fight this is asked on every frame, so the bar is stretched,
 * which moves nothing else on the page, and nothing is written that is there already. */
export const createLifeBar = (bar: HTMLElement): { show(life: Life): void } => {
  bar.classList.add('sf-bar')
  bar.innerHTML = '<i></i><i></i><b></b>'
  const [lost, left, count] = [...bar.children] as HTMLElement[]
  let had = -1
  let color: string | undefined
  let written: string | undefined
  return {
    show({ hp, share, little }) {
      if (share !== had) {
        // What was just lost stays pale for a moment. What comes back leaves nothing behind.
        bar.classList.toggle('sf-better', share > had)
        lost.style.transform = left.style.transform = `scaleX(${share.toFixed(3)})`
        had = share
      }
      const now = little ? RED : GREEN
      if (now !== color) left.style.background = color = now
      const points = hp > 0 ? String(hp) : ''
      if (points !== written) say(count, (written = points))
    },
  }
}
