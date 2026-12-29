// Tunk. Tunk. Tunk. For a year everything on this station had a sound of its own, the
// doors, the barrels, the brute drawing breath, and the guns had none. Now each kind can
// be told from the next with your eyes shut.
//
// The waves themselves, reckoned out once per kind and then only played back: a gun
// that fires for minutes must cost next to nothing each time.

/** How a kind of gun sounds, and how loud: against 1, the loudest any sound may be. The
 * faster it fires, the softer it is. */
interface Voice {
  /** Seconds. */
  long: number
  loud: number
  /** The wave at `t` seconds in, `u` from 0 to 1 through it. `hiss`: a fresh -1 .. 1. */
  wave: (t: number, u: number, hiss: () => number) => number
}

const TAU = Math.PI * 2
/** A tone that slides from one pitch to another over `long` seconds. */
const slide = (t: number, from: number, to: number, long: number): number => Math.sin(TAU * (from * t + ((to - from) * t * t) / (2 * long)))
/** Gone to a 20th after `long` seconds. */
const fade = (t: number, long: number): number => Math.exp((-3 * t) / long)

/** Hiss with the top taken off it. `keep`: 0 is all of the top, 1 none of anything. */
const dull = (keep: number): ((x: number) => number) => {
  let last = 0
  return (x) => (last = last * keep + x * (1 - keep))
}

const VOICES: Record<string, () => Voice> = {
  // A rivet going home: a tap, and the plate under it.
  rivetDriver: () => ({ long: 0.11, loud: 0.3, wave: (t, _, hiss) => slide(t, 190, 85, 0.11) * fade(t, 0.09) + 0.5 * hiss() * fade(t, 0.01) }),
  // A bucket of bolts, thrown.
  scatterFunnel: () => {
    const bolts = dull(0.8)
    return { long: 0.2, loud: 0.4, wave: (t, _, hiss) => 1.6 * bolts(hiss()) * fade(t, 0.13) + 0.6 * slide(t, 120, 50, 0.2) * fade(t, 0.15) }
  },
  // A sewing machine two rooms off. Six a second, for minutes.
  coilRepeater: () => ({ long: 0.05, loud: 0.12, wave: (t, _, hiss) => slide(t, 420, 240, 0.05) * fade(t, 0.035) + 0.2 * hiss() * fade(t, 0.008) }),
  // A wet finger on a glass.
  frostCondenser: () => ({ long: 0.18, loud: 0.16, wave: (t) => Math.min(1, t / 0.012) * fade(t, 0.15) * (slide(t, 1250, 880, 0.18) + 0.4 * slide(t, 1890, 1330, 0.18)) }),
  // Pft.
  lullDarter: () => {
    const breath = dull(0.6)
    return { long: 0.09, loud: 0.2, wave: (t, _, hiss) => Math.min(1, t / 0.008) * fade(t, 0.06) * (breath(hiss()) + 0.4 * slide(t, 520, 260, 0.09)) }
  },
  // Each one runs into the next, as fire does.
  phosphorHose: () => {
    const flame = dull(0.88)
    return { long: 0.26, loud: 0.1, wave: (_, u, hiss) => 2.5 * flame(hiss()) * Math.sin(Math.PI * u) }
  },
  // A loose wire that has made up its mind.
  sparkCoil: () => ({ long: 0.14, loud: 0.2, wave: (t, _, hiss) => fade(t, 0.12) * (Math.sin(TAU * 95 * t) > 0.2 ? 0.6 + 0.4 * hiss() : -0.4) }),
  // The siege gun, which has its own news (SimEvent `lob`): somebody shut a very big door.
  lob: () => ({ long: 0.32, loud: 0.45, wave: (t, _, hiss) => slide(t, 95, 38, 0.32) * fade(t, 0.28) + 0.3 * hiss() * fade(t, 0.02) }),
}

export const hasVoice = (gun: string): boolean => Object.hasOwn(VOICES, gun)

/** What is reckoned for a gun, 1 at its loudest, and how loud that is to be played. */
export const reckon = (gun: string, rate: number): { wave: Float32Array; loud: number } => {
  const v = VOICES[gun]()
  const wave = new Float32Array(Math.ceil(v.long * rate))
  // Our own hiss, the same on every phone.
  let seed = 9
  const hiss = (): number => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1
  let top = 0
  for (let i = 0; i < wave.length; i++) {
    const u = i / wave.length
    // The last tenth closes softly, or its end is a click of its own.
    wave[i] = v.wave(i / rate, u, hiss) * Math.min(1, (1 - u) * 10)
    top = Math.max(top, Math.abs(wave[i]))
  }
  for (let i = 0; i < wave.length; i++) wave[i] /= top
  return { wave, loud: v.loud }
}

/** No two shots quite alike: how fast the nth is played, within 6 percent either way. */
export const pitchOf = (n: number): number => 0.94 + 0.12 * ((n * 0.618034) % 1)
