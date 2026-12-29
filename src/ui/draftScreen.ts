// The floor-draft screen (#84): "pick 1 of 3" between floors. Pure DOM, drawn
// from sim state every frame. The hand and each player's cursor live on
// `playerCtl.draft`, steered by the player's own InputCmd (stick = move, A or
// interact = take), so pads, keyboard and remote peers all go through the sim.
// A tap or click on a card calls `onPick(index)`, which queues a `draftPick`
// input for the local player; this screen never edits a loadout.
//
// Two layouts. While every local player is choosing, nobody at this screen is
// in the fight, so the hand takes the whole screen. Once any local player is
// back in play (a couch partner picked first), the hand shrinks to an
// undimmed strip along the bottom edge that lets clicks through to the world,
// so the player who picked can see the fight they were returned to.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { MODS } from '../game/data/mods'
import { draftCards, draftLoadout, type DraftCard, type DraftLoadout } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { makesRoom, turnBehind } from '../game/systems/modEffect'
import type { Entity } from '../game/entity'
import { SIM_RATE } from '../game/types'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { markUiChrome } from './chrome'
import { CARDS, markHudBox, shortStage } from './hudRoom'
import { arrow, cardSums, turnWords, type CardSum } from './loadoutModel'
import { arrowColor } from './loadoutPanel'
import type { Hands } from './firstStepsModel'

const RARITY_COLOR: Record<DraftCard['rarity'], string> = {
  common: '#9aa4b2',
  rare: '#5aa9ff',
  legendary: '#ffb347',
}

/** Alone at the screen, the card you point at is framed like anything a menu points at. */
const POINTING = '#ffd76a'
/** How much of a ring there is before the button counts, as the end of a hex colour. */
const FAINT = '48'

/** One local player still choosing: whose cursor sits on which card. */
export interface DraftSeat {
  playerId: number
  cursor: number
  /** Their button takes nothing yet: it was going when the cards came up. */
  restless?: boolean
  /** What they would build on. */
  gun?: DraftLoadout
}

/** A card as this screen shows it, to everybody here who is still choosing. */
interface HandCard extends DraftCard {
  /** What it would not do, one line for each answer. `named`: not true of all of them. */
  notes: { text: string; worse: boolean; named: boolean }[]
  /** It would do nothing for any of them. */
  idle: boolean
  /** What it comes to on each of their guns, in the order of the seats. */
  sums: CardSum[][]
  /** What to do about the card, once it is on the gun. */
  advice?: string
}

/** A reason in as few words as fit beside somebody's name. */
const inShort = (reason: string): string => reason.replace(/( on (this weapon|melee)|: .*)$/, '')

/** One row of cards, and everybody at this screen has a gun of their own: where
 * they would not all get the same out of a card, it says who would not. */
const handCards = (offer: readonly string[], seats: readonly DraftSeat[]): HandCard[] => {
  const each = seats.map((s) => draftCards(offer, s.gun))
  return each[0].map((card, i) => {
    const notes = new Map<string, { worse: boolean; who: string[]; reasons: Set<string> }>()
    const turns = seats.map(({ gun }) => gun && turnBehind(gun.weapon, gun.mods, card.id))
    each.forEach((cards, k) => {
      const v = cards[i].verdict
      const turn = turns[k]
      const reason = !v ? undefined : v.kind !== 'live' ? v.reason : turn && turnWords(turn, seats[k].gun!.weapon)
      if (!reason) return
      const short = inShort(reason)
      // Two elements take turns, and that is no loss.
      const note = notes.get(short) ?? { worse: v!.kind === 'penalty' || turn?.swap !== undefined, who: [], reasons: new Set<string>() }
      notes.set(short, note)
      note.who.push(playerLabel(seats[k].playerId))
      note.reasons.add(reason)
    })
    // Everybody here has a gun of their own on the pause screen. One line of advice has
    // to be right for all of them.
    const [swap, ...others] = new Set(turns.map((t) => t?.swap))
    const [dud, ...otherDuds] = new Set(seats.map(({ gun }) => gun && makesRoom(gun.weapon, gun.mods, card.id)))
    const [harm, ...moreHarm] = new Set(each.map((cards) => cards[i].warn).filter(Boolean))
    const inWords = (short: string, who: string[], reasons: Set<string>): string =>
      who.length < seats.length ? `${short} for ${who.join(', ')}` : reasons.size > 1 ? short : [...reasons][0]
    return {
      ...card,
      // How much, if it is as much for everybody; if not, only that it does.
      warn: moreHarm.length ? MODS[card.id].warn : harm,
      notes: [...notes].map(([short, { worse, who, reasons }]) => ({
        text: inWords(short, who, reasons).toUpperCase(),
        worse,
        named: who.length < seats.length,
      })),
      idle: each.every((cards) => cards[i].verdict?.kind === 'inert'),
      sums: seats.map(({ gun }) => (gun ? cardSums(gun, card.id) : [])),
      ...(dud && otherDuds.length === 0 && { advice: `${MODS[dud].icon} does nothing: to the bag` }),
      ...(swap && others.length === 0 && { advice: `Pause, swap with ${MODS[swap].icon}` }),
    }
  })
}

/** What the local screen should draw for the floor draft this frame. */
export interface LocalDraft {
  offer: readonly string[] | null
  seats: DraftSeat[]
  /** Latest deadline tick among the seats. */
  until: number
  /** A live local player without an open hand is back in the fight and must see it. */
  inPlay: boolean
  /** The offer is the run's opening hand, not a floor-exit one. */
  opening: boolean
}

/**
 * Collect the local players still holding a hand. `answeredUntil` hides the
 * `self` seat after a tap, until a hand with a different deadline arrives
 * (a net client hears its hand closed only on the next state message).
 */
export const localDraft = (
  entities: readonly Entity[],
  localIds: ReadonlySet<number>,
  self: Entity | undefined,
  answeredUntil: number,
  restless: readonly number[] = [],
): LocalDraft => {
  const out: LocalDraft = { offer: null, seats: [], until: 0, inPlay: false, opening: false }
  for (const e of entities) {
    const ctl = e.playerCtl
    if (!ctl || e.dead || !localIds.has(ctl.playerId)) continue
    const hand = ctl.draft
    // A downed player needs the YOU'RE DOWN screen, not cards over the top of it.
    if (!hand || ctl.downed || (e === self && hand.until === answeredUntil)) {
      out.inPlay = true
      continue
    }
    out.offer ??= hand.offer
    if (hand.opening) out.opening = true
    out.until = Math.max(out.until, hand.until)
    // A friend's phone hears of its gun's mods in a letter of their own, a moment after it
    // is back. Until then nothing is said of a gun nobody has looked at.
    const known = !e.combat || e.combat.weapon === 'fists' || weaponStack(e) !== undefined
    out.seats.push({ playerId: ctl.playerId, cursor: hand.cursor, gun: known ? draftLoadout(e) : undefined, restless: restless.includes(ctl.playerId) })
  }
  return out
}

/** Whole seconds before an open hand is taken for you. `until` is a tick on the
 * host's clock, so it is read against that one: a guest's own `tick` counts from when
 * the phone joined, through every run since. */
export const handSecondsLeft = (until: number, view: { tick: number; simTick?: number }): number =>
  Math.max(0, Math.ceil((until - (view.simTick ?? view.tick)) / SIM_RATE))

/** How long a tap may hide the hand it answered. Longer than a net client's
 * wait for the next 2 Hz state message, far shorter than the hand's own 20 s. */
export const ANSWER_HIDE_TICKS = 60

/** Which hand the local player has just tapped an answer to. */
export interface AnsweredHand {
  mark(until: number, runEpoch: number, tick: number): void
  /** The answered hand's deadline while it should stay hidden, else -1. */
  until(runEpoch: number, tick: number): number
}

/**
 * Hide a hand from the tap until the sim closes it, but never for good. The
 * player stands frozen while a hand is open, so an open hand nobody can see is
 * a soft-lock. Two things could cause one: every run's opening hand shares one
 * deadline, so "hide the hand due at tick 600" also matched the NEXT run's; and
 * a tap whose command was dropped left its hand open. So an answer counts only
 * for the run it was given in, and lapses after `ANSWER_HIDE_TICKS`.
 */
export const createAnsweredHand = (): AnsweredHand => {
  let last: { until: number; runEpoch: number; tick: number } | undefined
  return {
    mark(until, runEpoch, tick) {
      last = { until, runEpoch, tick }
    },
    until(runEpoch, tick) {
      if (!last || last.runEpoch !== runEpoch || tick < last.tick || tick >= last.tick + ANSWER_HIDE_TICKS) return -1
      return last.until
    },
  }
}

export const FLOOR_TITLE = 'FLOOR CLEARED — take one mod for your weapon'
export const OPENING_TITLE = 'LANDFALL — take one mod for your weapon'
/** For the friends of a host who ended a run they were still in: it says who. Kept
 * short of the menu button on the smallest phone. */
export const STARTED_OVER_TITLE = `${playerLabel(0)} STARTED OVER — take one mod`

/** For everyone who did not take that step: whose it was. */
const foundTitle = (slot: number): string => `${playerLabel(slot)} FOUND THE EXIT — take one mod`

/** The line over a hand. The whole crew changes floor on one player's step into the
 * exit, and the rest were in the middle of something. `local`: who plays on this
 * screen; nobody is told what their own feet did. */
export const createHandTitle = (): ((view: RenderView, local: ReadonlySet<number>, opening: boolean) => string) => {
  const read = createEventReader()
  let way: { floor: number; bySlot?: number } | undefined
  return (view, local, opening) => {
    for (const ev of read(view)) if (ev.type === 'floorChange') way = ev
    if (opening) return view.startedOver ? STARTED_OVER_TITLE : OPENING_TITLE
    return way?.floor === view.floor && way.bySlot !== undefined && !local.has(way.bySlot) ? foundTitle(way.bySlot) : FLOOR_TITLE
  }
}

/** What holds the game at this screen: `couch` is more than one kind at once. */
export type CardHands = Hands | 'pad' | 'couch'

/** Whose hands are choosing. `mine`: what the player this screen follows (`self`)
 * holds, undefined when the last to act was a controller, theirs or a neighbour's.
 * Everybody else at this screen plays on a controller (`pads`: whose). */
export const cardHands = (seats: readonly DraftSeat[], self: number | undefined, pads: ReadonlySet<number>, mine: Hands | undefined): CardHands => {
  if (self === undefined || !seats.some((s) => s.playerId === self)) return 'pad'
  if (!mine) return pads.has(self) ? 'pad' : 'couch'
  return seats.length > 1 ? 'couch' : mine
}

/** How to take a card, in the words of whoever is asking. All of it to everybody
 * was a puzzle on a phone, where nothing it named could be seen. */
export const cardHint = (hands: CardHands, take: string): string =>
  ({
    thumbs: 'Tap a card to take it',
    keys: '◀ ▶ choose  ·  SPACE takes it  ·  or click a card',
    pad: `◀ ▶ choose  ·  ${take} takes it`,
    couch: `◀ ▶ choose  ·  ${take} or SPACE takes it  ·  or tap a card`,
  })[hands]

export type DraftLayout = 'full' | 'strip'

export interface DraftScreen {
  /** Show `offer` with each seat's cursor, or hide when `offer` is null. A card that
   * would do nothing on a seat's gun says so. `hint` says how to take one (cardHint). */
  update(
    offer: readonly string[] | null,
    seats: readonly DraftSeat[],
    secondsLeft: number,
    layout?: DraftLayout,
    title?: string,
    hint?: string,
  ): void
  readonly visible: boolean
  readonly layout: DraftLayout
}

/** Below this stage height (every phone in landscape) the full-size cards do not fit. */
const SHORT_STAGE_PX = 480
/** Below this width the title at phone size runs under the pause button. */
const NARROW_STAGE_PX = 620

const ROOT_STYLE: Record<DraftLayout, string> = {
  // z 73: over the mission chip (72) and banners (70), which would otherwise be
  // painted across the cards on a phone. The pause button and gear sit above it.
  // `safe` keeps the title reachable if the cards outgrow the screen.
  full:
    'position:absolute;inset:0;align-items:safe center;justify-content:center;' +
    'background:rgba(6,8,14,.82);z-index:73;backdrop-filter:blur(2px);overflow-y:auto;pointer-events:auto',
  // Bottom edge only, no dim or blur, and clicks pass through except on cards.
  strip:
    'position:absolute;left:0;right:0;bottom:0;top:auto;align-items:flex-end;justify-content:center;' +
    'background:none;z-index:60;backdrop-filter:none;overflow:visible;pointer-events:none',
}

/** One card on one gun: "14 → 28 dmg ▲", "1.7/s → 1.2/s ▼". */
const sumLine = (lines: readonly CardSum[]): HTMLElement[] =>
  lines.map(({ from, to, unit, direction }) => {
    const sum = document.createElement('span')
    sum.style.whiteSpace = 'nowrap'
    const now = document.createElement('span')
    now.textContent = `${to}${unit} ${arrow(direction)}`
    now.style.color = arrowColor(direction)
    sum.append(`${from} → `, now)
    return sum
  })
const SUM_FONT = 'font:700 12.5px/1.25 system-ui;color:#c3c8d4'

/** Nobody has to be told whose gun a card's sums are for: there is only one, or they are all alike. */
const oneSum = (cards: readonly HandCard[]): boolean =>
  cards.every(({ sums }) => sums.every((s) => JSON.stringify(s) === JSON.stringify(sums[0])))

/** `onPoint`: the mouse has come to this card. Not a finger, which takes what it lands
 * on, and not an arrow that was lying there when the cards came up under it. */
export const createDraftScreen = (mount: HTMLElement, onPick: (index: number) => void, onPoint?: (index: number) => void): DraftScreen => {
  const root = document.createElement('div')
  root.className = 'draft-screen'
  root.dataset.role = 'draft-screen'
  markUiChrome(root) // press-exempt UI chrome (chrome.ts)
  root.style.cssText = ROOT_STYLE.full + ';display:none'
  mount.appendChild(root)

  let shownKey = ''
  let shownSums = ''
  /** The hand as it was last worked out, and for whom: a frame in which nobody's gun
   * has changed does no sum twice. */
  let dealt: { to: string; cards: HandCard[] } = { to: '', cards: [] }
  let layout: DraftLayout = 'full'
  let compact = false
  /** This hand has more to say than a short stage has room for. */
  let tight = false
  let panelEl: HTMLDivElement | null = null
  let titleEl: HTMLDivElement | null = null
  let hintEl: HTMLDivElement | null = null
  let cardEls: HTMLButtonElement[] = []
  let chipRows: HTMLDivElement[] = []
  let timer: HTMLDivElement | null = null
  let foot: HTMLDivElement | null = null
  let sofa: HTMLDivElement | null = null

  const build = (cards: readonly HandCard[], seats: readonly DraftSeat[], heading: string): void => {
    const alike = oneSum(cards)
    root.replaceChildren()
    const panel = document.createElement('div')
    panelEl = panel

    const title = document.createElement('div')
    titleEl = title
    title.textContent = heading
    title.style.cssText = 'font:800 22px system-ui;color:#ffd75e;text-shadow:0 2px 6px #000;text-align:center'
    panel.appendChild(title)

    const row = document.createElement('div')
    row.className = 'draft-row'
    cardEls = []
    chipRows = []
    cards.forEach((c, i) => {
      const card = document.createElement('button')
      card.className = 'draft-card'
      card.dataset.modId = c.id
      card.dataset.index = String(i)
      card.style.cssText =
        `border-radius:14px;border:2px solid ${RARITY_COLOR[c.rarity]};` +
        'background:linear-gradient(#1a1f2e,#0c0f18);color:#eee;display:flex;flex-direction:column;' +
        'align-items:center;cursor:pointer;box-shadow:0 6px 20px #000a;pointer-events:auto;' +
        'touch-action:manipulation;transition:transform .08s,outline-color .1s'

      const chips = document.createElement('div')
      chips.style.cssText = 'display:flex;gap:6px;min-height:22px'

      const icon = document.createElement('div')
      icon.textContent = c.icon
      icon.style.cssText = 'font-size:56px;line-height:1'

      const name = document.createElement('div')
      name.className = 'draft-name'
      name.textContent = c.name
      name.style.cssText = `font:800 19px system-ui;color:${RARITY_COLOR[c.rarity]}`

      const blurb = document.createElement('div')
      blurb.className = 'draft-blurb'
      blurb.textContent = c.blurb
      blurb.style.cssText = 'font:13px/1.4 system-ui;text-align:center;opacity:.88'

      const rar = document.createElement('div')
      rar.className = 'draft-rarity'
      rar.textContent = c.rarity.toUpperCase()
      rar.style.cssText = `margin-top:auto;font:700 11px system-ui;letter-spacing:1.5px;color:${RARITY_COLOR[c.rarity]}`

      card.append(chips, icon, name, blurb)
      if (alike && c.sums[0].length > 0) {
        const sums = document.createElement('div')
        sums.className = 'draft-sums'
        sums.style.cssText = `display:flex;flex-direction:column;align-items:center;${SUM_FONT}`
        sums.append(...sumLine(c.sums[0]))
        card.appendChild(sums)
      }
      if (c.warn) {
        const warn = document.createElement('div')
        warn.className = 'draft-warn'
        warn.textContent = c.warn
        warn.style.cssText = 'font:700 12px/1.25 system-ui;text-align:center;text-wrap:balance;color:#ffb39e'
        card.appendChild(warn)
      }
      // The blurb says what the mod is for; this says what it would do on YOUR
      // weapon, so a dead pick is visible before you take it.
      for (const { text, worse, named } of c.notes) {
        const verdict = document.createElement('div')
        verdict.className = 'draft-verdict'
        verdict.textContent = text
        if (named) verdict.dataset.named = '1'
        verdict.style.cssText =
          `font:800 11px system-ui;letter-spacing:1px;padding:3px 8px;border-radius:6px;text-wrap:balance;` +
          `color:${worse ? '#ffb39e' : '#c8c8d2'};background:${worse ? '#e0704f33' : '#ffffff14'}`
        card.appendChild(verdict)
      }
      if (c.advice) {
        const advice = document.createElement('div')
        advice.className = 'draft-advice'
        advice.textContent = c.advice
        advice.style.cssText = 'font:600 11.5px/1.25 system-ui;text-align:center;text-wrap:balance;color:#cfd6e4'
        card.appendChild(advice)
      }
      if (c.idle) card.dataset.inert = '1'
      card.appendChild(rar)
      card.onclick = () => onPick(i)
      card.onpointermove = (e) => {
        if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) onPoint?.(i)
      }
      row.appendChild(card)
      cardEls.push(card)
      chipRows.push(chips)
    })
    panel.appendChild(row)

    // Guns that are not alike: a line for each player under the cards, where it keeps its
    // place and speaks of the one card they are on. Four sums on every card nobody reads.
    sofa = null
    if (!alike) {
      sofa = document.createElement('div')
      sofa.className = 'draft-sofa'
      sofa.append(
        ...seats.map(({ playerId }) => {
          const line = document.createElement('div')
          line.className = 'draft-theirs'
          line.style.cssText = 'display:flex;gap:.7em;white-space:nowrap'
          const who = document.createElement('b')
          who.textContent = playerLabel(playerId)
          who.style.color = playerColor(playerId)
          line.append(who)
          return line
        }),
      )
      panel.appendChild(sofa)
    }

    const hint = document.createElement('div')
    hintEl = hint
    hint.style.cssText = 'font:600 14px system-ui;color:#cfd6e4;opacity:.85;text-align:center'
    timer = document.createElement('div')
    timer.style.cssText = 'font:600 13px system-ui;color:#8a93a6'
    foot = document.createElement('div')
    foot.append(hint, timer)
    panel.appendChild(foot)
    root.appendChild(panel)
  }

  /** Size the built hand for `next`. The strip keeps cards tappable but small. */
  const applyLayout = (next: DraftLayout): void => {
    layout = next
    const strip = next === 'strip'
    const small = strip || compact
    // Half the height of the smallest phone would be cards, and the fight is behind them.
    const least = strip && shortStage()
    root.style.cssText = ROOT_STYLE[next] + ';display:flex'
    const narrow = compact && root.clientWidth < NARROW_STAGE_PX
    // With a fight behind it the hand is one more thing on the glass, and what is said
    // meanwhile keeps clear of it. Over everything there is nothing to keep clear of.
    if (panelEl && strip) markHudBox(panelEl, CARDS)
    else delete panelEl?.dataset.hudBox
    if (panelEl)
      panelEl.style.cssText =
        'display:flex;flex-direction:column;align-items:center;' + (least ? 'gap:4px;padding:13px 8px 4px' : strip ? 'gap:6px;padding:6px 8px' : tight ? 'gap:5px;padding:5px 8px' : compact ? 'gap:9px;padding:8px' : 'gap:14px;padding:20px 16px')
    if (titleEl) {
      titleEl.style.display = strip ? 'none' : ''
      titleEl.style.fontSize = !compact ? '22px' : narrow ? '15px' : '18px'
    }
    if (hintEl) hintEl.style.display = strip ? 'none' : ''
    // Four on the smallest phone, two to a row, and the ram has three numbers to say.
    if (sofa) sofa.style.cssText = `${SUM_FONT};display:${strip ? 'none' : 'grid'};grid-template-columns:auto auto;gap:${narrow ? '0 16px' : compact ? '1px 26px' : '4px 40px'}${narrow ? ';font-size:11px' : ''}`
    // One line on a short stage: under the hint, the countdown fell off the smallest
    // phone, and it is the one line that says a card gets taken whether you tap or not.
    if (foot)
      foot.style.cssText = `display:flex;flex-direction:${compact ? 'row' : 'column'};flex-wrap:wrap;justify-content:center;align-items:center;gap:${compact ? '2px 14px' : strip ? '6px' : '14px'}`
    for (const line of [hintEl, timer]) if (line) line.style.fontSize = compact ? '12px' : line === hintEl ? '14px' : '13px'
    const row = root.querySelector<HTMLDivElement>('.draft-row')
    if (row) row.style.cssText = `display:flex;gap:${strip ? 8 : compact ? 12 : 18}px;flex-wrap:${small ? 'nowrap' : 'wrap'};justify-content:center`
    for (const card of cardEls) {
      card.style.position = least ? 'relative' : ''
      card.style.width = least ? '100px' : strip ? '112px' : compact ? '172px' : '190px'
      card.style.minHeight = small ? '0' : '240px'
      card.style.gap = least ? '2px' : strip || tight ? '4px' : compact ? '6px' : '12px'
      card.style.padding = least ? '11px 1px 4px' : strip ? '6px 3px' : tight ? '5px 8px 6px' : compact ? '8px 10px' : '18px 14px'
      card.style.opacity = card.dataset.inert ? '0.6' : strip ? '0.92' : '1'
      // Whose card it is sits on its edge there, like a tab.
      const chips = card.children[0] as HTMLElement | undefined
      if (chips) Object.assign(chips.style, { position: least ? 'absolute' : '', top: least ? '-13px' : '' })
      const icon = card.children[1] as HTMLElement | undefined
      if (icon) icon.style.fontSize = least || tight ? '22px' : strip ? '28px' : compact ? '40px' : '56px'
      const blurb = card.querySelector<HTMLElement>('.draft-blurb')
      if (blurb) blurb.style.display = strip ? 'none' : ''
      // The strip has a fight behind it. The name keeps to one line, and a warning
      // takes the place of the rarity, which the frame's colour tells as well. Who gets
      // nothing out of which card they have read while nobody was fighting yet.
      const name = card.querySelector<HTMLElement>('.draft-name')
      if (name) name.style.fontSize = least ? '13px' : strip ? '14px' : '19px'
      for (const note of card.querySelectorAll<HTMLElement>('.draft-verdict')) {
        note.style.display = least || (strip && note.dataset.named) ? 'none' : ''
        note.style.fontSize = tight ? '10px' : '11px'
        note.style.letterSpacing = tight ? '.2px' : '1px'
      }
      for (const more of card.querySelectorAll<HTMLElement>('.draft-sums, .draft-advice')) more.style.display = strip ? 'none' : more.className === 'draft-sums' ? 'flex' : ''
      const rarity = card.querySelector<HTMLElement>('.draft-rarity')
      if (rarity) rarity.style.display = least || tight || (strip && card.querySelector('.draft-warn')) ? 'none' : ''
    }
  }

  /** Re-read the stage height; true when the cards must change size. `clientHeight`
   * is in stage units (orientation.ts), so a phone held upright counts as short too. */
  const measureCompact = (): boolean => {
    const short = root.clientHeight > 0 && root.clientHeight < SHORT_STAGE_PX
    if (short === compact) return false
    compact = short
    return true
  }

  /** The whole hand on the glass: the title above it, the clock below. What goes first
   * is what the frame's colour says as well, and most of the picture. */
  const fitHand = (): void => {
    tight = false
    applyLayout('full')
    if (!compact || !panelEl || panelEl.offsetHeight <= root.clientHeight) return
    tight = true
    applyLayout('full')
  }

  const screen: DraftScreen = {
    get visible() {
      return shownKey !== ''
    },
    get layout() {
      return layout
    },
    update(offer, seats, secondsLeft, next = 'full', title = FLOOR_TITLE, hint = cardHint('couch', 'A')) {
      if (!offer || offer.length === 0 || seats.length === 0) {
        if (shownKey) {
          root.style.display = 'none'
          root.replaceChildren()
          shownKey = ''
        }
        return
      }
      const to = JSON.stringify([offer, seats.map(({ playerId, gun }) => [playerId, gun?.weapon.id, gun?.mods])])
      if (to !== dealt.to) dealt = { to, cards: handCards(offer, seats) }
      const { cards } = dealt
      if (titleEl && titleEl.textContent !== title) titleEl.textContent = title
      const key = cards.map((c) => `${c.id}:${c.notes.map((n) => n.text).join('/')}:${c.warn ?? ''}`).join(',')
      // Behind the strip nobody reads a number, and a thumb may lie on a card just when
      // a friend has chosen: nothing is built anew under it for the sake of a sum.
      const sums = JSON.stringify(cards.map((c) => [c.advice, oneSum(cards) ? c.sums[0] : seats.map((s, k) => [s.playerId, c.sums[k]])]))
      const fresh = key !== shownKey || (next === 'full' && sums !== shownSums)
      if (fresh) shownSums = sums
      if (fresh) build(cards, seats, title)
      shownKey = key
      const turned = fresh || next !== layout
      if (turned && next === 'strip') {
        tight = false
        applyLayout(next)
      }
      if (hintEl && hintEl.textContent !== hint) hintEl.textContent = hint
      if (timer) timer.textContent = `auto-takes the highlighted card in ${Math.max(0, secondsLeft)}s`
      // Measured with its last line in: that one is the first to fall off the glass.
      if (next === 'full' && (measureCompact() || turned)) fitHand()
      cardEls.forEach((card, i) => {
        const here = seats.filter((s) => s.cursor === i)
        // The ring is what a button takes, so it is faint until a button takes it. The
        // card itself stays as bright as ever: a finger on it counts at any time.
        const lead = here.find((s) => !s.restless) ?? here[0]
        const ready = !!lead && !lead.restless
        card.style.outline = lead ? `3px solid ${seats.length > 1 ? playerColor(lead.playerId) : POINTING}${ready ? '' : FAINT}` : 'none'
        card.style.outlineOffset = '3px'
        // On a short stage the title is close above, and its letters have tails.
        card.style.transform = ready ? `translateY(${compact ? -2 : -6}px)` : 'none'
        const chips = chipRows[i]
        const want = here.map((s) => playerLabel(s.playerId)).join(',')
        if (chips.dataset.seats === want) return
        chips.dataset.seats = want
        chips.replaceChildren(
          ...here.map((s) => {
            const chip = document.createElement('span')
            chip.textContent = playerLabel(s.playerId)
            chip.style.cssText =
              `font:800 12px system-ui;padding:2px 7px;border-radius:9px;color:#111;` +
              `background:${playerColor(s.playerId)}`
            return chip
          }),
        )
      })
      if (next === 'full' && sofa)
        for (const [k, { cursor }] of seats.entries()) {
          const line = sofa.children[k] as HTMLElement
          if (line.dataset.card === String(cursor)) continue
          line.dataset.card = String(cursor)
          const lines = cards[cursor]?.sums[k] ?? []
          line.replaceChildren(line.children[0], ...sumLine(lines))
          line.style.visibility = lines.length > 0 ? '' : 'hidden'
        }
    },
  }
  return screen
}
