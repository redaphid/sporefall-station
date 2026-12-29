/**
 * Player-tweakable feel settings: vibration and visual-effects
 * quality. Persisted to localStorage so a choice survives a reload. The
 * clamp/parse helpers are pure so they can be unit-tested without a DOM.
 */

import { clampFlags, defaultFlags } from './featureFlags'
import { shelf } from './shelf'
import { migrateLegacyKey } from './storageMigration'

export type EffectsQuality = 'off' | 'low' | 'high'

/** Backbuffer shader pipeline budget: 'full' = distortion + feedback trails +
 * fractal flourishes, 'reduced' = distortion only (no feedback/fractals),
 * 'off' = direct render, pipeline bypassed entirely. */
export type ShaderFxMode = 'full' | 'reduced' | 'off'

export interface GameSettings {
  /** Master switch for vibration: the phone's, and that of every controller. */
  hapticsEnabled: boolean
  /** 0..1 scale on vibration strength. */
  hapticsIntensity: number
  /** Visual juice budget: 'off' for low-end devices, 'high' for GPU filters. */
  effectsQuality: EffectsQuality
  /** Backbuffer weapon-FX pipeline budget (see render/backbuffer.ts). */
  shaderFx: ShaderFxMode
  /** Active visual theme id (public/themes/<id>/). Pure presentation — never
   * touches the sim; peers in a net game may each use a different theme. */
  theme: string
  /** Opt-in feature flags, keyed by `FEATURE_FLAGS[].key` (see featureFlags.ts).
   *
   * A MAP rather than named fields on purpose: new work ships dark behind a flag
   * routinely now, and one registry the settings panel renders automatically
   * beats a growing drawer of bespoke booleans he has to discover.
   *
   * PURELY LOCAL PRESENTATION, exactly like `theme` — never travels over the
   * wire. Nothing in `src/game/` or `src/net/` may read this. */
  flags: Record<string, boolean>
  /** Browser fullscreen on run-start (desktop/web only; the native Capacitor
   * shell is already fullscreen). Requested from the run-start user gesture. */
  fullscreen: boolean
  /** A picture that never shakes, stops, ripples or bobs. Absent: they never touched
   * the switch, and it is as their phone or computer was told (app/steady.ts). */
  steady?: boolean
  /** The thumbs change places: walk with the right one, shoot with the left. Phone only,
   * and only this one. */
  leftHanded?: boolean
  /** Not a sound. Absent: they never asked for quiet. */
  muted?: boolean
}

const STORAGE_KEY = 'sporefall.settings'
/** Pre-rebrand key, read-migrated once into STORAGE_KEY. */
const LEGACY_STORAGE_KEY = 'sor.settings'

export const defaultSettings = (): GameSettings => ({
  hapticsEnabled: true,
  hapticsIntensity: 0.7,
  effectsQuality: 'high',
  shaderFx: 'full',
  theme: 'swampspace-hires',
  flags: defaultFlags(),
  fullscreen: true,
})

const QUALITIES: readonly EffectsQuality[] = ['off', 'low', 'high']
const FX_MODES: readonly ShaderFxMode[] = ['full', 'reduced', 'off']

/** Mirrors theme.ts isValidThemeId without importing the render layer. */
const THEME_ID_RE = /^[a-z0-9][a-z0-9-]*$/

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n)

/** Coerce arbitrary/partial input into a valid settings object, filling gaps
 * from defaults and clamping out-of-range values. Pure — safe to test. */
export const clampSettings = (raw: unknown): GameSettings => {
  const base = defaultSettings()
  if (typeof raw !== 'object' || raw === null) return base
  const r = raw as Record<string, unknown>
  return {
    hapticsEnabled: typeof r.hapticsEnabled === 'boolean' ? r.hapticsEnabled : base.hapticsEnabled,
    hapticsIntensity:
      typeof r.hapticsIntensity === 'number' && Number.isFinite(r.hapticsIntensity)
        ? clamp01(r.hapticsIntensity)
        : base.hapticsIntensity,
    effectsQuality: QUALITIES.includes(r.effectsQuality as EffectsQuality)
      ? (r.effectsQuality as EffectsQuality)
      : base.effectsQuality,
    shaderFx: FX_MODES.includes(r.shaderFx as ShaderFxMode) ? (r.shaderFx as ShaderFxMode) : base.shaderFx,
    flags: clampFlags(r.flags),
    theme:
      typeof r.theme === 'string' && r.theme.length <= 64 && THEME_ID_RE.test(r.theme)
        ? r.theme
        : base.theme,
    fullscreen: typeof r.fullscreen === 'boolean' ? r.fullscreen : base.fullscreen,
    ...(typeof r.steady === 'boolean' && { steady: r.steady }),
    ...(r.leftHanded === true && { leftHanded: true }),
    ...(r.muted === true && { muted: true }),
  }
}

export const loadSettings = (): GameSettings => {
  try {
    const store = shelf()
    if (!store) return defaultSettings()
    migrateLegacyKey(store, STORAGE_KEY, LEGACY_STORAGE_KEY)
    const raw = store.getItem(STORAGE_KEY)
    if (!raw) return defaultSettings()
    return clampSettings(JSON.parse(raw))
  } catch {
    return defaultSettings()
  }
}

export const saveSettings = (s: GameSettings): void => {
  try {
    shelf()?.setItem(STORAGE_KEY, JSON.stringify(clampSettings(s)))
  } catch {
    // Private-mode / quota failures are non-fatal; settings just won't persist.
  }
}
