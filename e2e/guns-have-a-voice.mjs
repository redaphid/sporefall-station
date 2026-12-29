// THE GUNS, HEARD BY A MACHINE. Nobody can hold an ear to this film, so it measures: that
// a held trigger puts sound on the way to the speaker, how high it goes with four machine
// guns at once, that a pause is silent, and that the two mutes are one switch, stay put
// over a reload, and fit the smallest phone.
//
// Run: BASE_URL=http://localhost:<port> node e2e/guns-have-a-voice.mjs
// Screenshots land in $E2E_OUT/guns-have-a-voice/.

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4173'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'guns-have-a-voice')
mkdirSync(OUT, { recursive: true })
const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const failures = []
const check = (what, ok, more = '') => {
  if (!ok) failures.push(what)
  console[ok ? 'log' : 'error'](`  ${ok ? 'ok' : 'FAIL'} — ${what}${ok && !more ? '' : `: ${more}`}`)
}

/** A needle on the way out: the highest it has been since it was last looked at. */
const NEEDLE = () => {
  const connect = AudioNode.prototype.connect
  window.needle = { top: 0, contexts: 0 }
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      window.needle.contexts++
      const ear = this.context.createAnalyser()
      ear.fftSize = 8192
      connect.call(this, ear)
      const buf = new Float32Array(ear.fftSize)
      setInterval(() => {
        ear.getFloatTimeDomainData(buf)
        for (const x of buf) window.needle.top = Math.max(window.needle.top, Math.abs(x))
      }, 50)
    }
    return connect.call(this, to, ...rest)
  }
}

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.E2E_CHROMIUM ?? process.env.PW_CHROME,
  args: ['--autoplay-policy=no-user-gesture-required'],
})
const open = async (opts) => {
  const context = await browser.newContext(opts)
  const page = await context.newPage()
  page.on('pageerror', (e) => check('no error on the page', false, String(e)))
  await page.addInitScript(NEEDLE)
  const go = async () => {
    await page.goto(`${BASE}/?mode=solo&seed=424242&draft=off`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.world?.tick > 5, null, { timeout: 60000 })
    await page.evaluate(() => {
      const me = world.entities.find((e) => e.playerCtl)
      me.health.hp = me.health.max = 1e6
      for (const e of world.entities) delete e.ai // nobody shoots but us
    })
  }
  await go()
  /** The highest point of the next `ms`, and how often our gun went off in it. */
  let shots = 0
  const top = async (ms) => {
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      window.needle.top = window.needle.shots = 0
      let was = 0
      clearInterval(window.count)
      window.count = setInterval(() => {
        const { cooldown } = world.entities.find((e) => e.playerCtl).combat
        if (cooldown > was) window.needle.shots++
        was = cooldown
      }, 20)
    })
    await page.waitForTimeout(ms)
    shots = await page.evaluate(() => window.needle.shots)
    return page.evaluate(() => window.needle.top)
  }
  return { context, page, go, top, fired: () => shots }
}

console.log('\nwhat is heard')
{
  const { context, page, top } = await open({ viewport: { width: 1280, height: 720 } })
  await page.keyboard.press('ArrowLeft') // a browser lets a page be heard from a press on
  check('nothing yet, with the gun at rest', (await top(800)) < 0.001)
  const said = []
  for (const gun of ['rivetDriver', 'scatterFunnel', 'coilRepeater', 'frostCondenser', 'lullDarter', 'phosphorHose', 'sparkCoil']) {
    await page.evaluate((g) => {
      const me = world.entities.find((e) => e.playerCtl)
      me.combat.weapon = g
      me.loadout.inventory = [{ itemId: g, qty: 1 }]
      me.loadout.activeSlot = -1
    }, gun)
    await page.keyboard.down('Space')
    const high = await top(1500)
    await page.keyboard.up('Space')
    said.push(`${gun} ${high.toFixed(3)}`)
    check(`${gun} is heard, and softly`, high > 0.01 && high < 0.2, high.toFixed(3))
    await page.waitForTimeout(400)
  }
  // Three more bodies whose guns go off six times a second beside the one we hold.
  const four = () => {
    const me = world.entities.find((e) => e.playerCtl)
    const crowd = world.entities.filter((e) => e.kind === 'npc' && e !== me).slice(0, 3)
    let n = 0
    window.crowd = setInterval(() => {
      n++
      me.combat.weapon = 'coilRepeater'
      for (const [i, e] of crowd.entries()) {
        e.pos.x = me.pos.x + 1 + i
        e.pos.y = me.pos.y + 1
        e.combat = { weapon: 'coilRepeater', cooldown: (n + i) % 3 === 0 ? 5 : 0 }
      }
    }, 55)
    return crowd.length
  }
  check('three stand beside us', (await page.evaluate(four)) === 3)
  await page.keyboard.down('Space')
  const high = await top(6000)
  check('four machine guns at once stay under a third', high > 0.02 && high < 0.33, `peak ${high.toFixed(3)}, ${(20 * Math.log10(high)).toFixed(1)} dB`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  check('paused: not a sound', (await top(1200)) < 0.001)
  await page.keyboard.up('Space')
  await context.close()
}

console.log('\nthe switch')
for (const [label, opts] of [
  ['568x320', { viewport: { width: 568, height: 320 }, ...phone }],
  ['852x393', { viewport: { width: 852, height: 393 }, ...phone }],
  ['360x740-turned', { viewport: { width: 360, height: 740 }, ...phone }],
  ['1280x720', { viewport: { width: 1280, height: 720 } }],
]) {
  const { context, page, go, top, fired } = await open(opts)
  const tap = (q) => (opts.hasTouch ? page.tap(q) : page.click(q))
  await tap('[data-role="pause-button"]')
  await page.waitForTimeout(300)
  const at = await page.evaluate(() => {
    const b = document.querySelector('[data-role="pause-sound"]')
    const r = b.getBoundingClientRect()
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
    const meets = [...document.querySelectorAll('.sf-pause__title, .sf-pause__row button, .sf-pause__card, [data-mission-chip], .sf-pause__strip')].filter((e) => {
      const o = e.getBoundingClientRect()
      return o.width > 0 && Math.min(o.right, r.right) - Math.max(o.left, r.left) > 1 && Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top) > 1
    })
    const side = document.querySelector('.sf-pause__side')
    const last = [...document.querySelectorAll('.sf-pause__row button')].at(-1).getBoundingClientRect()
    return { hit: b.contains(hit), size: [r.width, r.height], meets: meets.map((e) => e.className || e.textContent.slice(0, 20)), scrolls: side.scrollHeight - side.clientHeight, lastIn: last.bottom <= innerHeight + 0.5 && last.right <= innerWidth + 0.5 }
  })
  check(`${label}: beside PAUSED, thumb-sized, on nobody's toes`, at.hit && Math.min(...at.size) >= 43.5 && at.meets.length === 0 && at.lastIn, JSON.stringify(at))
  await page.screenshot({ path: join(OUT, `${label}-on.png`) })
  await tap('[data-role="pause-sound"]')
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(OUT, `${label}-off.png`) })
  await page.evaluate(() => [...document.querySelectorAll('.sf-pause__btn--go')][0].click())
  await page.waitForTimeout(400) // a button that has just gone still has the keys for a frame
  await page.keyboard.down('Space')
  check(`${label}: off, and the gun fires unheard`, (await top(1000)) < 0.001 && fired() > 0, `${fired()} shots`)
  await page.keyboard.up('Space')
  await go()
  const after = await page.evaluate(() => window.needle.contexts)
  await tap('button[aria-label="Settings"]')
  await page.waitForTimeout(200)
  const box = await page.evaluate(() => {
    const b = document.querySelector('#snd')
    b.scrollIntoView({ block: 'center' })
    return b.checked
  })
  check(`${label}: still off after a reload, the gear agrees, and no speaker was asked for`, box === false && after === 0, `${box} ${after}`)
  await page.screenshot({ path: join(OUT, `${label}-gear.png`) })
  await tap('label:has(#snd)')
  await page.evaluate(() => [...document.querySelectorAll('[data-role="settings-close"]')][0].click())
  await page.waitForTimeout(400) // a button that has just gone still has the keys for a frame
  await page.keyboard.down('Space')
  const back = await top(1200)
  check(`${label}: and on again it is heard`, back > 0.01 && fired() > 0, `${back.toFixed(3)}, ${fired()} shots`)
  await page.keyboard.up('Space')
  await context.close()
}
await browser.close()
if (failures.length) {
  console.error(`\n${failures.length} failure(s)`)
  process.exit(1)
}
console.log('\nall pass')
