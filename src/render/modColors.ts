// The mod-pickup diamond palette — the SINGLE SOURCE OF TRUTH mapping each
// weapon-mod TYPE to a unique, distinctive gem colour, so a kid can tell at a
// glance which mod a diamond is from across a room. Colour is a RENDER concern
// (it never crosses the wire and never touches the sim), so it lives here and is
// keyed off the mod id declared in `src/game/data/mods.ts`.
//
// Palette design: hues are spread around the wheel for maximum mutual
// separation (drawn from a curated glasbey-style distinct set), with a few
// SEMANTIC anchors so the elemental mods read intuitively — frost=cyan,
// incendiary=fire-orange, shock=electric-yellow, lifesteal=blood-maroon,
// explosive=red. Every colour is distinct from every other AND from the
// fallback (enforced by test in `modColors.test.ts`). Lightness is varied
// between neighbours so adjacent-hue pairs stay separable.


/** Neutral slate used for any mod id with no explicit colour (a brand-new mod
 * added to the registry before its swatch is chosen). Deliberately a desaturated
 * grey so it (a) never collides with a real mod's saturated hue and (b) reads as
 * "unclassified" rather than masquerading as a specific mod. */
export const MOD_PICKUP_FALLBACK = 0x9aa0b0

/** mod id -> diamond fill colour (0xRRGGBB). One entry per mod in `MODS`. */
export const MOD_PICKUP_COLORS: Record<string, number> = {
  // ---- STAT ----------------------------------------------------------------
  overload: 0x4363d8, // blue      — big damage
  bulk: 0xbfef45, //     lime      — extra pellets
  rapid: 0x469990, //    teal      — fast fire
  heavy: 0x9a6324, //    brown     — heavy / rocky rounds (semantic)
  choke: 0x808000, //    olive     — tight spread
  velocity: 0x3cb44b, // green     — projectile speed
  glassCannon: 0x911eb4, // purple — arcane legendary (🔮)
  // ---- BEHAVIOR: elements (semantic anchors) -------------------------------
  frost: 0x42d4f4, //    cyan      — ice (semantic)
  incendiary: 0xf58231, // orange  — fire (semantic)
  shock: 0xffe119, //    yellow    — electricity (semantic)
  tether: 0x8a4dff, //   violet    — the line between two (tetherLines.ts)
  // ---- BEHAVIOR: bullet mechanics ------------------------------------------
  bounce: 0xaaffc3, //   mint      — ricochet
  pierce: 0x000075, //   navy      — punch-through
  homing: 0xdcbeff, //   lavender  — curve toward target
  explosive: 0xe6194b, // red      — blast (semantic)
  split: 0xffd8b1, //    apricot   — shards
  splinterShot: 0xff5fa2, // rose  — shrapnel shatter burst
  lifesteal: 0x800000, // maroon   — blood (semantic)
  // ---- TRIGGER -------------------------------------------------------------
  detonator: 0xf032e6, // magenta  — chain-explosion legendary
}

/** Pure mod-id -> colour. Returns the mod's unique gem colour, or the neutral
 * fallback for any id absent from the table (e.g. a newly-registered mod). */
export const modPickupColor = (id: string): number => MOD_PICKUP_COLORS[id] ?? MOD_PICKUP_FALLBACK

/** The gun cards are this dark. A gem lies on lit deck plates with a sparkle over it;
 * a chip's rim is one pixel of its colour on this and nothing else. */
export const CARD_INK = 0x141822
/** How much lighter than the card a rim has to be. Navy is 1.06 of it: there, and not
 * to be seen. */
const RIM = 2.5

const light = (c: number): number =>
  [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const v = ((c >> (16 - 8 * i)) & 255) / 255
    return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  }, 0)
export const contrast = (a: number, b: number): number => {
  const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y)
  return (bright + 0.05) / (dark + 0.05)
}

/** The mod's colour on a card: its gem's own, and where that is too dark for one, the
 * same with just as much white in it as it takes. */
export const modRimColor = (id: string): number => {
  const gem = modPickupColor(id)
  for (let white = 0; white < 1; white += 0.02) {
    const c = [16, 8, 0].reduce((sum, at) => {
      const v = (gem >> at) & 255
      return sum | (Math.round(v + (255 - v) * white) << at)
    }, 0)
    if (contrast(c, CARD_INK) >= RIM) return c
  }
  return 0xffffff
}
