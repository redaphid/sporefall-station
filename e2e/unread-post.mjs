// Bram's phone is old and takes a tenth of a second over every picture. Bram's thumb
// does what thumbs do: it keeps rolling. Until today that was enough to make the phone
// deaf: the browser put the next picture before everything Odile had to say, press
// after press, and after five seconds the phone told Bram that Odile was gone. Odile
// was standing next to him.
//
// Twelve seconds of it, by tap and by key, on the friend's phone and on the host's.
// Nobody may go unheard for longer than half a second, and nobody may be called gone.
//
//   E2E_CHROMIUM=... [BASE_URL=https://.../betas/<name>] [ONLY=friend] node e2e/unread-post.mjs

import { setTimeout as sleep } from 'node:timers/promises'
import { check, playAll, room } from './crew.mjs'

const PICTURE = 100
const HAMMERED = 12_000
const HEARD = 500

/** An old phone: whatever this machine can do, a picture takes this long. */
const growOld = (ms) => {
  const s = window.__sporefall
  const look = s.renderView.bind(s)
  const lastHeard = () => s.lastHeardAt ?? [...s.peersBySlot.values()][0].lastHeardAt
  window.silences = []
  window.phases = []
  const said = s.onPhaseChange
  s.onPhaseChange = (p) => {
    window.phases.push(p)
    said?.(p)
  }
  s.renderView = () => {
    const from = performance.now()
    window.silences.push(s.now() - lastHeard())
    while (performance.now() - from < ms);
    return look()
  }
}

const HANDS = {
  // Four rolls a second. A finger that comes down is a press; one that slides is not.
  'a thumb that taps': (n) => ['Input.dispatchTouchEvent', { type: n % 2 ? 'touchStart' : 'touchEnd', touchPoints: n % 2 ? [{ x: 630, y: 270 }] : [] }],
  'a key': (n) => ['Input.dispatchKeyEvent', { type: n % 2 ? 'keyDown' : 'keyUp', code: 'KeyZ', key: 'z', windowsVirtualKeyCode: 90, ...(n % 2 ? { text: 'z' } : {}) }],
}

const cases = {}
for (const who of ['friend', 'host'])
  for (const [hands, move] of Object.entries(HANDS))
    cases[`an old phone, ${who}, ${hands}`] = async (name) => {
      const r = await room({ scale: 0.5 })
      const page = who === 'friend' ? r.page : r.host
      const cdp = await page.context().newCDPSession(page)
      await page.evaluate(growOld, PICTURE)
      let waiting = 0 // this page is slow: do not bury it
      let n = 0
      const beat = setInterval(() => {
        if (waiting >= 3) return
        waiting++
        cdp.send(...move(++n)).catch(() => {}).then(() => waiting--)
      }, 120)
      await sleep(HAMMERED)
      clearInterval(beat)
      const { silences, phases, gone } = await page.evaluate(() => ({ silences: window.silences, phases: window.phases, gone: document.body.innerText.includes('reconnecting') }))
      const longest = Math.round(Math.max(...silences))
      const pace = (silences.length / (HAMMERED / 1000)).toFixed(1)
      check(longest <= HEARD, `${name}: never deaf for more than ${HEARD} ms (${longest} ms, at ${pace} pictures a second)`, 'deaf')
      check(phases.length === 0 && !gone, `${name}: nobody is called gone`, phases)
    }
await playAll(cases)
