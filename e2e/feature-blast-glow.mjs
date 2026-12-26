// A blast shows its ring and whoever is standing in it (#215, display only).
//
// Five creatures share one grenade, once on a pale floor and once on a dark one.
// The clock is cranked by hand, one 60 Hz frame at a time, so every frame of the
// blast is on file. A frame FAILS when solid white covers more than a tenth of
// the picture, which is about the size of the glow. A blast may have a white
// heart; it may not be a white ball. The glow used to feed on its own echo, and
// nobody saw who had walked out of it until it had gone.
//
// Env: BASE_URL (served dist), E2E_OUT, PW_CHROME (a browser already on the
// box), BLAST_ONLY=pale|dark, BLAST_NO_FAIL=1 to
// film an old build.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { BASE, OUT } from './lib.mjs'

const FRAMES = 48
/** The grenade lands on this tick. The glow's pattern is seeded by place and
 * tick, and one blast in three was always faint: this one was not. */
const THROWN_AT = Number(process.env.BLAST_TICK ?? 403)
/** Share of the picture that may be solid white. The old ball: 0.15 to 0.21. */
const WHITE_MAX = 0.1
const CLIP = { x: 560, y: 100, width: 520, height: 520 }
const SCENES = [
  { name: 'pale', world: 'card-night', at: [15.5, 15], you: [12.6, 15] },
  { name: 'dark', world: 'bunker-salvage', at: [50, 55], you: [47.1, 55] },
].filter((s) => !process.env.BLAST_ONLY || s.name === process.env.BLAST_ONLY)
/** Who is standing round it, in tiles from the grenade. */
const CROWD = [['mutant', -1.4, -0.8], ['brute', 1.3, -0.2], ['sporeling', -0.3, 1.2], ['drowner', 0.2, -1.5], ['gloamhound', -1.5, 0.7]]

const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROME || process.env.E2E_CHROMIUM || undefined })
const failures = []
for (const scene of SCENES) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => failures.push(`${scene.name}: ${e}`))
  await page.clock.install()
  await page.goto(`${BASE}/?${new URLSearchParams({ debug: '', mode: 'solo', draft: 'off', zoom: '2', world: scene.world })}`)
  await page.waitForFunction(() => window.world?.tick > 30, null, { timeout: 240_000 })
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 20_000)
  await page.evaluate(({ at, you, crowd }) => {
    const verb = (v) => window.sporefall.verb(v)
    const w = window.world
    const self = w.entities.find((e) => e.playerCtl)
    for (const e of [...w.entities]) if (e.ai) verb(`kill ${e.id}`)
    verb(`teleport ${self.id} ${you.join(' ')}`)
    verb(`set ${self.id} ${JSON.stringify({ health: { hp: 900, max: 900, iframes: 0 } })}`)
    for (const [kind, x, y] of crowd) {
      verb(`spawn npc ${kind} ${at[0] + x} ${at[1] + y}`)
      const e = w.entities.filter((n) => n.ai && !n.dead).at(-1)
      verb(`set ${e.id} ${JSON.stringify({ speed: 0, health: { hp: 4000, max: 4000, iframes: 0 }, combat: { ...e.combat, cooldown: 9999 } })}`)
    }
  }, { at: scene.at, you: scene.you, crowd: CROWD })
  const frame = () => page.clock.runFor(17)
  while ((await page.evaluate(() => window.world.tick)) < THROWN_AT) await frame()
  await page.evaluate(([x, y]) => {
    const w = window.world
    const id = w.nextId++
    const e = { id, kind: 'projectile', archetype: 'grenade', pos: { x, y }, prevPos: { x, y }, vel: { x: 0, y: 0 }, facing: 0, radius: 0.15, projectile: { ownerId: 0, damage: 0, ttl: 6, arc: true, explode: { radius: 2.2, damage: 40 } } }
    w.entities.push(e)
    w.byId.set(id, e)
  }, scene.at)
  for (let i = 0; !(await page.evaluate(() => window.world.events.some((e) => e.type === 'explosion'))); i++) {
    if (i > 60) throw new Error(`${scene.name}: the grenade never went off`)
    await frame()
  }

  const bang = await page.evaluate(() => window.world.tick)
  const dir = join(OUT, `blast-glow-${scene.name}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const white = []
  for (let i = 0; i < FRAMES; i++) {
    const png = await page.screenshot({ path: join(dir, `${String(i).padStart(2, '0')}.png`), clip: CLIP })
    white.push(await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')
      g.drawImage(bmp, 0, 0)
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data
      let n = 0
      for (let p = 0; p < d.length; p += 4) if (Math.min(d[p], d[p + 1], d[p + 2]) >= 235) n++
      return n / (d.length / 4)
    }, png.toString('base64')))
    await frame()
  }
  await page.close()
  // Quarter speed: the whole thing is over in less than a second.
  const mp4 = join(OUT, `blast-glow-${scene.name}.mp4`)
  execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-y', '-framerate', '15', '-i', join(dir, '%02d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4], { stdio: 'ignore' })
  // The first frames are the hit flash: five bodies lit, and meant to be.
  const after = white.slice(12)
  const worst = Math.max(...after)
  console.log(`[blast-glow ${scene.name}] ${mp4}; bang on tick ${bang}; worst white after the flash ${(100 * worst).toFixed(1)}%, frames over ${100 * WHITE_MAX}%: ${after.filter((v) => v > WHITE_MAX).length}`)
  if (worst > WHITE_MAX) failures.push(`${scene.name}: ${(100 * worst).toFixed(1)}% of the picture is solid white`)
}
await browser.close()
for (const f of failures) console.error(`[blast-glow] FAIL: ${f}`)
if (failures.length && !process.env.BLAST_NO_FAIL) process.exitCode = 1
