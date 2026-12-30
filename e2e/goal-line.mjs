// WHERE TO, AND WITH WHAT: the goal line always names the room, and what you carry
// is listed once, in a real layout engine.
//
//   • every kind of goal, with and without a lockdown, on six screens: the line
//     fits its chip uncut, the room is in it, and so is the clock of what blooms
//   • on its side, any phone also says what to do there ("Extract", "Purge", "Burn"):
//     of two things to do the last one, if there is no room for both
//   • with items in your pockets: each is on screen once, by the thumbs on a phone,
//     in the corner on a desk
//
// Run: ./e2e/run-goal-line.sh   Pictures land in $E2E_OUT/goal-line/.
// On an older build it shows what it was like (it fails there).

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://localhost:4992'
const OUT = join(process.env.E2E_OUT ?? 'e2e/output', 'goal-line')
mkdirSync(OUT, { recursive: true })

const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SCREENS = [
  { label: 'desktop-1280x720', viewport: { width: 1280, height: 720 } },
  { label: 'phone-852x393', viewport: { width: 852, height: 393 }, ...phone },
  { label: 'phone-740x360', viewport: { width: 740, height: 360 }, ...phone },
  { label: 'phone-844x390-notch', viewport: { width: 844, height: 390 }, ...phone, safe: { left: 47, right: 47, bottom: 21 } },
  { label: 'phone-568x320', viewport: { width: 568, height: 320 }, ...phone },
  { label: 'portrait-360x740-turned', viewport: { width: 360, height: 740 }, ...phone },
]
const only = process.env.ONLY
const ROOMS = ['habitation module', 'company infirmary', 'security post', 'reactor hall', 'infirmary', 'net loft']
const GOALS = [
  ['steal', (r) => `Extract the specimen canister from the ${r}`],
  ['purge', (r) => `Purge the Mireclaw Alpha in the ${r}`],
  ['node', (r) => `Burn back the Spore Node in the ${r} before it blooms`],
  ['biolock', (r) => `Breach the biolock and purge the Mireclaw Alpha in the ${r}`],
]

let failed = 0
const report = (what, bad) => {
  if (bad.length) failed++
  console[bad.length ? 'error' : 'log'](`  ${bad.length ? 'FAIL' : 'ok'} — ${what}${bad.length ? `: ${bad.slice(0, 4).join('; ')}${bad.length > 4 ? ` and ${bad.length - 4} more` : ''}` : ''}`)
}
const SETTLE = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))

const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
for (const { label, safe, ...ctxOpts } of SCREENS) {
  if (only && !label.includes(only)) continue
  console.log(label)
  const page = await (await browser.newContext(ctxOpts)).newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(`${BASE}/?mode=solo&seed=7&draft=off&debug`, { waitUntil: 'commit' })
  await page.waitForFunction(() => window.world?.tick > 20 && document.querySelector('#hp'), null, { timeout: 120000 })
  await page.evaluate((insets) => {
    for (const [k, v] of Object.entries(insets ?? {})) document.getElementById('stage').style.setProperty(`--sf-safe-${k}`, `${v}px`)
    for (const e of world.entities) if (e.ai) e.dead = true
    world.entities.find((e) => e.playerCtl).loadout.inventory.push({ itemId: 'grenade', qty: 2 }, { itemId: 'keycard.wing14.essence_lab', qty: 1 })
  }, safe)
  const bad = []
  const mute = []
  let [cut, told] = [0, 0]
  for (const lockdown of [false, true])
    for (const [kind, say] of GOALS)
      for (const room of ROOMS) {
        await page.evaluate(([text, on, blooms]) => {
          Object.assign(world.mission, { description: text, template: blooms ? 'contain' : 'steal', bloomTick: blooms ? world.tick + 38 * 30 : undefined })
          world.alarm = on ? 3 : 0
          if (on) world.mission.lockdownTick = world.tick
          else delete world.mission.lockdownTick
        }, [say(room), lockdown, kind === 'node'])
        await page.evaluate(SETTLE)
        const now = await page.evaluate(() => {
          const chip = document.querySelector('[data-mission-chip]')
          return { text: chip.textContent, over: chip.scrollWidth - chip.clientWidth }
        })
        if (now.over > 0) cut++, bad.push(`"${now.text}" is cut by ${now.over} px`)
        else if (!now.text.includes(room)) bad.push(`"${now.text}" does not say ${room}`)
        // On deep floors the last word is a deadline.
        else if (kind === 'node' && !/ · (blooms in )?3[78]s /.test(now.text)) bad.push(`"${now.text}" lost its deadline`)
        if (now.text.includes(say(room).split(' ')[0]) || (kind === 'biolock' && now.text.startsWith('Purge '))) told++
        else if (ctxOpts.viewport.width >= 568) mute.push(`"${now.text}"`)
        if (room === 'security post') await page.screenshot({ path: join(OUT, `${label}-${kind}${lockdown ? '-lockdown' : ''}.png`) })
      }
  report(`48 goals: the line is whole, names the room and keeps the deadline (${cut} cut)`, bad)
  report(`what to do there is said for ${told} of them`, mute)

  const lists = await page.evaluate(() => {
    const seen = [...document.querySelectorAll('#ui div')].filter((d) => /^\s*Grenade\s*2$/.test(d.textContent) && d.getClientRects().length && ![...d.children].some((c) => /^\s*Grenade\s*2$/.test(c.textContent)))
    return seen.map((d) => (d.closest('[data-role="touch-controls"]') ? 'by the thumbs' : 'in the corner'))
  })
  const want = ctxOpts.hasTouch ? 'by the thumbs' : 'in the corner'
  report(`what you carry is listed once, ${want}`, lists.join() === want ? [] : [`listed ${lists.length} times: ${lists.join(', ')}`])
  report('no page errors', errs)
  await page.context().close()
}
await browser.close()
console.log(failed ? `\n${failed} FAILED` : '\nall good')
process.exit(failed ? 1 : 0)
