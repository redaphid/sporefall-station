// Playing a shared debug link back: restore the world from ~1 s before the
// interesting moment, run the recorded inputs forward at NORMAL SPEED so it
// reads as gameplay, then hand control over at the captured frame.
//
// WHY NORMAL SPEED: the point is to watch a bug happen. A bug that only makes
// sense at 30 Hz — a hitbox overlapping for two ticks, a spawn landing inside a
// wall — is unreadable fast-forwarded, and this is at most two seconds. The
// replay is driven by the SAME fixed-timestep accumulator as live play
// (`SIM_DT` in main.ts's frame loop), so it is not merely "about" normal speed,
// it is the identical clock the sim always runs on.
//
// WHY A BANNER: without one, a viewer whose inputs do nothing for two seconds
// concludes the game is broken. It says a replay is running, how far along it
// is, and — loudly — when it ends.
//
// THE VERIFY IS THE FEATURE, NOT A TEST. Replaying from T-1s must land exactly
// on the state captured at T. That comparison runs HERE, on the real played
// world, on every load. Match means determinism is proven for this capture.
// Mismatch means the capture is incomplete, and a debugging tool that quietly
// shows something plausible and wrong is worse than none — so it turns red and
// names the tick and the field.

import { asRecorded } from '../debug/asRecorded'
import { type StateLinkCheck, type StateLinkPayload } from '../debug/stateLink'
import { compareWorlds } from '../debug/worldCompare'
import { APP_VERSION } from './version'
import { serializeWorld } from '../game/serialize'
import { SIM_RATE, type InputCmd } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { BUTTONS_LEFT, markHudBox, RUN_OVER_TITLE, shortStage } from '../ui/hudRoom'

export interface StateReplay {
  /** True while recorded frames remain. main.ts drives `step()` instead of
   * `session.tick()` for exactly this long. */
  readonly active: boolean
  /** Plays one tick, and says what was pressed in it. */
  step(): Map<number, InputCmd> | undefined
}

// WHERE IT SITS: a caption in the lower left, the only room clear of everything
// on a 740x360 phone (e2e/hud-room.mjs measures it). It starts below the feet of
// a player in mid-screen, and below the tallest player HUD (UNDER_HUD), and short
// texts end above the toasts. Under the top-centre column it would land on his
// head once a boss bar is up; centred below him it would hide him at the foot of
// a map, where the camera stops and he walks down the screen. Its right edge
// stops an arrow's width short of him, because the off-screen arrows pull in to
// dodge a marked box and must not end up on top of him.
//
// ON THE RUN-OVER SCREEN (down, dead, game over; screens.ts sets --sf-run-over to
// 1) the title, loadout and buttons hold the middle and more, so it goes to the top
// of the left column, narrower, over the player HUD that screen has greyed out. The
// line under the title ("A teammate can get you up...") is wider than the title and
// runs beneath that column on a phone, so the caption ends above it: RUN_OVER_ROOM.
// z-index 1 is above that screen's veil and below everything else: pause covers it.
//
// FOR THE LEFT-HANDED the four buttons are in the lower left, so it goes to the lower
// right, below their cards, which have gone there too (ui/hud.ts).
const RUN_OVER = 'var(--sf-run-over, 0)'
/** From the caption's top (10px) to that line: the screen starts at 62px, then the
 * title and a gap. A headline of two rows and ROWS_DOWN rows of text fit in it. */
const RUN_OVER_ROOM = `(57.2px + 1.2 * ${RUN_OVER_TITLE})`
const ROWS_DOWN = 4
/** The foot of the player HUD at its fullest: three rows of mods. */
const UNDER_HUD = 'var(--sf-under-hud, 196px)'
const BASE_STYLE =
  'position:absolute;z-index:1;left:calc(var(--sf-safe-left, 0px) + 12px);' +
  `top:calc((1 - ${RUN_OVER}) * max(50% + 27px, 100% - 260px, ${UNDER_HUD}) + ${RUN_OVER} * (var(--sf-safe-top, 0px) + 10px));` +
  `width:max-content;max-width:min(420px, 50% - 64px - ${RUN_OVER} * 126px - var(--sf-safe-left, 0px));` +
  `max-height:calc((1 - ${RUN_OVER}) * min(50% - 39px, 100% - ${UNDER_HUD} - 10px, 248px) + ${RUN_OVER} * ${RUN_OVER_ROOM});box-sizing:border-box;overflow:hidden;overflow-wrap:anywhere;` +
  'font:600 12px/1.25 system-ui;font-variant-numeric:tabular-nums;padding:4px 9px;border-radius:6px;' +
  'pointer-events:none;box-shadow:0 2px 10px rgba(0,0,0,.45);transition:opacity .4s ease'

/** Cut with an ellipsis after `rows` lines, or `down` on the run-over screen. The
 * console has it whole. */
const cutAfter = (rows: number, down = ROWS_DOWN): string =>
  `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:calc(${rows} + ${down - rows} * ${RUN_OVER});overflow:hidden`
const NOTE_STYLE = cutAfter(3)

/** How long the green banner stays: a glance for the headline alone, and time to
 * read a sentence when the sender wrote one. Then it fades. */
const LIVE_MS = 2200
const LIVE_NOTE_MS = 4600
const FADE_MS = 800

const LEFT_HANDED = `[${BUTTONS_LEFT}]:not([data-run-over]) [data-role=state-replay-banner]{left:auto!important;right:calc(var(--sf-safe-right, 0px) + 12px)!important;--sf-under-hud:208px}`
let cssInjected = false

const banner = (mount: HTMLElement): HTMLDivElement => {
  if (!cssInjected) document.head.appendChild(document.createElement('style')).textContent = LEFT_HANDED
  cssInjected = true
  const el = document.createElement('div')
  el.dataset['role'] = 'state-replay-banner'
  markHudBox(el)
  el.setAttribute('style', BASE_STYLE)
  mount.appendChild(el)
  return el
}

/** `details` go under the headline in `css`, one row per line of text. */
const show = (el: HTMLDivElement, headline: string | (string | Node)[], bg: string, fg = '#fff', details = '', css = ''): void => {
  el.setAttribute('style', `${BASE_STYLE};background:${bg};color:${fg};opacity:1`)
  el.replaceChildren(...[headline].flat())
  if (!details) return
  const block = document.createElement('div')
  block.style.cssText = `font-weight:500;white-space:pre-line;${css}`
  block.textContent = details
  el.append('\n', block)
}

/** Words the headline drops on the run-over screen, where a row is worth more. */
const aside = (words: string): HTMLSpanElement => {
  const el = document.createElement('span')
  el.setAttribute('style', `font-size:calc((1 - ${RUN_OVER}) * 12px)`)
  el.textContent = words
  return el
}

/** The sender's note, on one line and in quotes, or nothing. An uploaded payload
 * is anybody's JSON, so it may not even be a string. */
const quoted = (note: unknown): string => {
  const words = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim() : ''
  return words && `"${words}"`
}

/**
 * Drive a loaded payload's rewind forward.
 *
 * `world` must already BE the rewind world (main.ts injects
 * `payload.rewind.world` before calling this) — this only advances it.
 */
export const startStateReplay = (
  payload: StateLinkPayload,
  getWorld: () => World,
  mount: HTMLElement,
  onDone?: (check: StateLinkCheck) => void,
): StateReplay => {
  const frames = payload.rewind?.frames ?? []
  const total = frames.length
  const el = banner(mount)
  const note = quoted(payload.meta.note)
  const live = (more: string): void => show(el, ['▶ LIVE', aside(more)], 'rgba(20,120,60,.92)', '#fff', note, NOTE_STYLE)
  let i = 0
  // The first replayed tick whose per-tick signature disagreed with the
  // sender's. Those signatures (`StateFrame.sig` = [rng cursor, entity count])
  // are recorded on every capture and were, until now, thrown away on the LOAD
  // path — so a diverging link could say WHICH FIELD ended up wrong but never
  // WHEN it started going wrong. The tick is most of the diagnosis: tick 3 of
  // 60 means the restore itself is incomplete, tick 58 means something late and
  // situational. Two integer compares per tick, so it stays armed for free.
  let divergedAtTick: number | undefined

  const finish = (): void => {
    // Compare the world we actually PLAYED against the frame that was captured.
    //
    // TOLERANT, not bit-exact — and only here. The sim used to call
    // `Math.sin`/`cos`/`atan2`, which engines round their own way, so a link
    // captured before simTrig.ts replaced them can land a fraction of an ULP
    // away on some positions, on any device. Refusing to show the bug over that
    // is the worse failure.
    // Everything that could make the world BEHAVE differently — the PRNG
    // cursors, the entity set, ids, tick, seed, floor and every integer
    // quantity — is still compared exactly; see `worldCompare.ts`.
    //
    // Within tolerance is SILENT. Not a softer banner, not a console.warn: a
    // difference in the last bits of a double is not information, and saying
    // anything about it trains the viewer to ignore the message that matters.
    const played = serializeWorld(getWorld())
    const difference = compareWorlds(payload.world, { ...played, events: asRecorded(payload.world.events, played.events) })
    const check: StateLinkCheck = difference
      ? {
          ok: false,
          rewindTicks: total,
          difference,
          ...(divergedAtTick !== undefined ? { divergedAtTick } : {}),
          // `difference.reason` already names the field, BOTH values, and how
          // far apart they are versus how far apart they were allowed to be —
          // which is what separates "last-bit noise" from "the sim is wrong".
          reason:
            `replay did not reconverge` +
            `${divergedAtTick !== undefined ? ` from tick ${divergedAtTick}` : ''}; ${difference.reason}`,
        }
      : { ok: true, rewindTicks: total }

    // Publish the verdict AND the exact world the replay landed on. Read live
    // by `e2e/state-link-roundtrip.mjs`: the game keeps ticking the instant
    // control is handed back, so "what did it reconverge to" is unobservable a
    // few frames later. Anyone automating a bug report can read this too.
    ;(window as unknown as { __stateReplay: unknown }).__stateReplay = {
      ok: check.ok,
      reason: check.reason,
      difference: check.difference,
      tick: played.tick,
      world: played,
      // A still has no run-up: the verdict is that the captured frame loaded
      // as captured, not that a replay reconverged.
      still: total === 0,
    }

    if (check.ok) {
      live(' — you have control')
      const stay = note ? LIVE_NOTE_MS : LIVE_MS
      setTimeout(() => (el.style.opacity = '0'), stay)
      setTimeout(() => el.remove(), stay + FADE_MS)
    } else {
      // Deliberately persistent and red: this link does NOT reproduce what the
      // sender saw, and silently continuing would waste the viewer's time.
      // The MAGNITUDE line is the point of the whole feature. Anything that
      // reaches here is already past the float tolerance, so the reader's next
      // question is "past it by a hair, or by a mile?" — a position out by
      // 1e-11 means the tolerance wants widening; one out by 3 means the sim is
      // wrong. Telling those apart is the judgement this check exists to serve.
      const scale =
        difference!.kind === 'float'
          ? `off by ${difference!.delta!.toExponential(2)} · relative ${difference!.relative!.toExponential(2)} · tolerance ${difference!.tolerance!.toExponential(0)}`
          : `${difference!.kind} field — always compared exactly, never with tolerance`
      // BUILD SKEW IS THE FIRST THING TO SUSPECT, so say it on the banner
      // rather than burying it in the console line main.ts already logs. A link
      // captured on a different build replays against different sim CODE, which
      // is not a determinism failure at all — it is the expected outcome, and a
      // viewer who does not know that will go hunting for a bug that is not
      // there. It is the first row, because the run-over screen cuts the last ones.
      const skew =
        payload.meta.build && payload.meta.build !== APP_VERSION
          ? `captured on build ${payload.meta.build}, you are on ${APP_VERSION} — likely the cause\n`
          : ''
      // It stays, so it is thin enough to see a player through it: he stands behind
      // it in the south-west corner of a map.
      show(
        el,
        ['⚠ REPLAY DIVERGED', shortStage() ? '' : aside(` — this link does not reproduce the sender's state`)],
        'rgba(160,30,30,.72)',
        '#fff',
        skew +
          `${divergedAtTick !== undefined ? `first drifted at tick ${divergedAtTick}\n` : ''}` +
          `first difference: ${difference!.path}\n` +
          `expected ${difference!.expected} · got ${difference!.actual}\n` +
          scale,
        `font-size:11px;margin-top:2px;${shortStage() ? cutAfter(6, 3) : cutAfter(99)}`,
      )
      console.error(`sporefall: ${check.reason}`)
    }
    onDone?.(check)
  }

  const step = (): Map<number, InputCmd> | undefined => {
    const frame = frames[i]
    if (!frame) return undefined
    i++
    const world = getWorld()
    const inputs = new Map(frame.inputs.map(([slot, cmd]: [number, InputCmd]) => [slot, { ...cmd }]))
    tickWorld(world, inputs)
    // Signature check, deliberately EXACT: both halves are integers (a PRNG
    // cursor and an entity count), and neither is subject to float noise.
    if (divergedAtTick === undefined && frame.sig) {
      const [rng, entityCount] = frame.sig
      if (world.rng.state() !== rng || world.entities.length !== entityCount) divergedAtTick = world.tick
    }
    const left = ((total - i) / SIM_RATE).toFixed(1)
    show(el, `⏵ REPLAY  ${i}/${total} ticks  ·  ${left}s to live`, 'rgba(30,30,40,.88)', '#ffd479')
    if (i >= total) finish()
    return inputs
  }

  if (total === 0) {
    // No run-up was recorded (no ring armed, or an online host whose run-up
    // could not replay). The captured frame is already loaded, so there is
    // nothing to play — but the verdict is still published, so a check that
    // waits on `__stateReplay` passes or fails rather than hanging.
    finish()
    if (el.textContent?.startsWith('▶ LIVE')) live(' — captured frame')
  } else {
    show(el, `⏵ REPLAY  0/${total} ticks  ·  ${(total / SIM_RATE).toFixed(1)}s to live`, 'rgba(30,30,40,.88)', '#ffd479')
  }

  return {
    get active(): boolean {
      return i < total
    },
    step,
  }
}
