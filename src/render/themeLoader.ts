/**
 * Async half of the theme system: fetch + validate manifests into a theme
 * chain, and bake the chain's sprite files into the SpriteTextures record the
 * ArtRegistry consumes. Every failure here degrades (manifest fetch → shorter
 * chain; file load → procedural art for that key) and logs a warning — a
 * broken theme can never crash or blank the game.
 */

import { Capacitor } from '@capacitor/core'
import { Assets, Container, Sprite, Texture, type Renderer } from 'pixi.js'
import { artSource, packFor, type ArtSource } from './lightArt'
import {
  BASE_THEME_ID,
  CHAR_NAMES,
  charArtKinds,
  DEFAULT_THEME_ID,
  DIRS5,
  ITEM_IDS,
  isValidThemeId,
  PROP_NAMES,
  HELD_WEAPON_IDS,
  resolveMacroTiles,
  resolveSpritePaths,
  resolveWeaponPoints,
  WEAPON_STATES,
  WEAPON_VIEWS,
  TILE_NAMES,
  WALL_CAP_NAMES,
  validateManifest,
  type LoadedTheme,
  type ThemeChain,
} from './theme'
import { CHAR_PX, TILE_PX, type CharSet, type DirPose, type FistBox, type HeldWeaponArt, type SpriteTextures, type WallCapTextures } from './art'
import { MODS } from '../game/data/mods'
import { HAND_ANCHORS } from './handAnchors'
import type { Pixels } from './iceBreak'
import { hullOfPixels, type Hull } from './keepClear'
import { ANIM_STATES, MAX_ANIM_FRAMES, type AnimStateName } from './animState'

const BASE = import.meta.env.BASE_URL

// Bake sizes per slot. Characters follow the 48×48 authoring canvas
// (docs/themes.md "Character art convention" — CHAR_PX in art.ts) —
// deliberately larger than the 32px tile so bodies overhang their tile.
export const CHAR_CANVAS_PX = CHAR_PX
const ITEM_PX = Math.round(TILE_PX * 0.6)
const FLAME_PX = Math.round(TILE_PX * 1.4)
const FX_PX = Math.round(TILE_PX * 1.7)
const PROJECTILE_PX = 12
const GRENADE_PX = 14

/** Art files in flight at once. The pack is ~1000 small files, so the wait is
 * mostly round trips: this keeps a 50 Mbps, 60 ms link busy. */
export const ART_FILES_AT_ONCE = 32
/** Pictures out of the light pack, once they are in, cost no round trip, only the
 * unpacking: on a slow chip 128 at once take three quarters of the time that 32 do.
 * All of them at once are quicker still, and freeze the screen for a third of a second. */
export const LIGHT_PICTURES_AT_ONCE = 128

/** `loaded` of `total` files are in; a file that failed counts, it is over. */
export type ArtProgress = (loaded: number, total: number) => void

/** Runs file loads so many at a time, and counts each file once however
 * many sprites are cut from it. In order, but for pictures still on their way in the
 * light pack: those take their place when they are in. */
const fileQueue = (art: ArtSource, onProgress?: ArtProgress) => {
  const atOnce = art.arrived ? LIGHT_PICTURES_AT_ONCE : ART_FILES_AT_ONCE
  const waiting: (() => void)[] = []
  let active = 0
  let loaded = 0
  const paths = new Set<string>()
  const report = (): void => onProgress?.(loaded, paths.size)
  const run = async <T>(path: string, load: (path: string) => Promise<T>): Promise<T> => {
    const first = !paths.has(path)
    paths.add(path)
    await art.arrived?.(path)
    if (active < atOnce) active++
    else await new Promise<void>((go) => waiting.push(go)) // takes over a finished file's place
    try {
      return await load(path)
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
      if (first) {
        loaded++
        report()
      }
    }
  }
  return { run, report }
}

/** Bake a source PNG to a fixed-size, renderer-friendly texture. Returns
 * undefined on failure so every sprite stays optional and the procedural art
 * in art.ts fills the gap — a missing asset can never blank the screen. */
const bake = async (
  renderer: Renderer,
  art: ArtSource,
  path: string,
  size: number,
  artScale = 1,
  onSource?: (baked: Texture, src: Texture) => void,
): Promise<Texture | undefined> => {
  try {
    const src = await art.load(path)
    const sprite = new Sprite(src)
    // Bake to the SAME logical footprint (`size`) regardless of pack; `artScale`
    // only raises the texture's pixel DENSITY (resolution). A hi-res pack whose
    // art is authored at `size * artScale` px is then captured 1:1 and reads
    // crisp, while the sprite still measures `size` logical px so nothing in the
    // layout/camera/draw code changes.
    sprite.width = size
    sprite.height = size
    const holder = new Container()
    holder.addChild(sprite)
    const tex = renderer.generateTexture({ target: holder, resolution: artScale })
    holder.destroy({ children: true })
    onSource?.(tex, src)
    return tex
  } catch (err) {
    console.warn(`[theme] failed to load ${path}, using procedural fallback`, err)
    return undefined
  }
}

/** The pixels of a source PNG. Undefined where there is no 2D canvas or the
 * image cannot be read back. */
const pixelsOfSource = (src: Texture): Pixels | undefined => {
  try {
    const { pixelWidth: w, pixelHeight: h, resource } = src.source
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return undefined
    ctx.drawImage(resource as CanvasImageSource, 0, 0)
    return { data: ctx.getImageData(0, 0, w, h).data, w, h }
  } catch (err) {
    console.warn('[theme] could not read a character frame', err)
    return undefined
  }
}

/** Fetch + validate one theme's manifest. Undefined when it can't be loaded. */
export const fetchTheme = async (id: string): Promise<LoadedTheme | undefined> => {
  const dir = `themes/${id}/`
  try {
    const res = await fetch(`${BASE}${dir}manifest.json`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const { manifest, warnings } = validateManifest(await res.json())
    for (const w of warnings) console.warn(`[theme:${id}] ${w}`)
    return { id, dir, manifest }
  } catch (err) {
    console.warn(`[theme] could not load theme "${id}"`, err)
    return undefined
  }
}

/** Load a held-weapon frame UNSCALED: its pixels are authored on the pack's
 * character grid, so the texture keeps every texel (nearest filtering) and only
 * declares that grid as its density, making one weapon texel exactly one
 * character texel on screen. */
const bakeNative = async (art: ArtSource, path: string, density: number): Promise<Texture | undefined> => {
  try {
    const src = await art.load(path)
    const source = src.source
    source.resolution = density
    source.scaleMode = 'nearest'
    return new Texture({ source })
  } catch (err) {
    console.warn(`[theme] failed to load ${path}; that weapon frame is not drawn`, err)
    return undefined
  }
}

/** Build the resolution chain for a theme id: [active, swampspace-base]
 * (swampspace alone when it IS the active theme; possibly shorter when a fetch
 * fails). The default hi-res pack thus resolves as [swampspace-hires,
 * swampspace] — any key it doesn't map falls back to the base pack. */
export const loadThemeChain = async (id: string): Promise<ThemeChain> => {
  const wanted = isValidThemeId(id) ? id : DEFAULT_THEME_ID
  const base = await fetchTheme(BASE_THEME_ID)
  const active = wanted === BASE_THEME_ID ? undefined : await fetchTheme(wanted)
  return [active, base].filter((t): t is LoadedTheme => t !== undefined)
}

export interface ThemeInfo {
  id: string
  name: string
}

/** Themes advertised to the settings picker (public/themes/index.json). Any
 * failure falls back to just the default theme — the picker never breaks. */
export const listThemes = async (): Promise<ThemeInfo[]> => {
  const fallback: ThemeInfo[] = [{ id: DEFAULT_THEME_ID, name: 'Sporefall Station (hi-res)' }]
  try {
    const res = await fetch(`${BASE}themes/index.json`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const raw: unknown = await res.json()
    if (!Array.isArray(raw)) throw new Error('index.json: expected an array')
    const themes = raw.filter(
      (t): t is ThemeInfo =>
        typeof t === 'object' && t !== null && isValidThemeId((t as ThemeInfo).id) && typeof (t as ThemeInfo).name === 'string',
    )
    return themes.length > 0 ? themes : fallback
  } catch (err) {
    console.warn('[theme] could not list themes', err)
    return fallback
  }
}

/** Bake every sprite the chain resolves into the ArtRegistry's texture record.
 * Keys nobody maps stay undefined → procedural art. Every file is queued before
 * the first await, so `onProgress` knows the whole total from its first call. */
export const loadSpriteTextures = async (
  renderer: Renderer,
  chain: ThemeChain,
  onProgress?: ArtProgress,
): Promise<SpriteTextures> => {
  // pixi's workers load one file each and there is one per CPU core, so a phone
  // spent its wait on round trips. createImageBitmap still decodes off-thread.
  Assets.setPreferences({ preferWorkers: false })
  // The active (most-specific) theme sets the texture density for the whole
  // bake; the base pack in the chain is only a fallback for missing keys.
  const artScale = chain[0]?.manifest.artScale ?? 1
  // The phone app has every file on the phone already: nothing to download, so the
  // pack stays out of its updates (deploy-web.yml, build-apk.sh).
  const art = artSource(BASE, Capacitor.isNativePlatform() ? undefined : packFor(chain))
  const files = fileQueue(art, onProgress)
  // The pixel grid of the pack a path comes from (a base-pack frame in the
  // hi-res chain is 48px art even though it is baked at the chain's density).
  const gridOf = (path: string): number => chain.find((t) => path.startsWith(t.dir))?.manifest.artScale ?? 1
  // Measured fists (handAnchors.ts) of the character frames, in logical units.
  const fists = new Map<Texture, FistBox>()
  // Character frames are measured when a body first needs it (a kill), once
  // each: most of a pack's thousand frames never die on screen.
  const sources = new Map<Texture, Texture>()
  const hulls = new Map<Texture, Hull | undefined>()
  const bodyHull = (frame: Texture): Hull | undefined => {
    const src = sources.get(frame)
    if (!src) return undefined
    if (!hulls.has(frame)) {
      const px = pixelsOfSource(src)
      hulls.set(frame, px && hullOfPixels(px.data, px.w, px.h, px.w / CHAR_CANVAS_PX))
    }
    return hulls.get(frame)
  }
  const bodyPixels = (frame: Texture): Pixels | undefined => {
    const src = sources.get(frame)
    return src && pixelsOfSource(src)
  }
  const one = async (key: string, size: number): Promise<Texture | undefined> => {
    const paths = resolveSpritePaths(key, chain)
    if (!paths || paths.length === 0) return undefined
    const keep = key.startsWith('char.') ? (baked: Texture, src: Texture): void => void sources.set(baked, src) : undefined
    const tex = await files.run(paths[0], (path) => bake(renderer, art, path, size, artScale, keep))
    const a = HAND_ANCHORS[paths[0].replace(/^themes\//, '')]
    if (tex && a) {
      const g = gridOf(paths[0])
      fists.set(tex, { x0: a[0] / g, y0: a[1] / g, x1: a[2] / g, y1: a[3] / g, gx: a[4] / g, gy: a[5] / g })
    }
    return tex
  }
  const many = async (key: string, size: number): Promise<Texture[]> => {
    const paths = resolveSpritePaths(key, chain) ?? []
    return (await Promise.all(paths.map((p) => files.run(p, (path) => bake(renderer, art, path, size, artScale))))).filter((t): t is Texture => t !== undefined)
  }

  // Animation-state clip: frames n = 0,1,2,… must be CONTIGUOUS from 0 in the
  // manifest — the first unmapped index ends the clip (a bake failure on a
  // mapped frame also truncates there, degrading to a shorter clip).
  const frames = async (key: string, load: (frameKey: string) => Promise<Texture | undefined>): Promise<Texture[]> => {
    const loads: Promise<Texture | undefined>[] = []
    for (let n = 0; n < MAX_ANIM_FRAMES && resolveSpritePaths(`${key}-${n}`, chain)?.length; n++) loads.push(load(`${key}-${n}`))
    const loaded = await Promise.all(loads)
    const gap = loaded.indexOf(undefined)
    return (gap < 0 ? loaded : loaded.slice(0, gap)) as Texture[]
  }
  const clip = (name: string, d: string, state: AnimStateName): Promise<Texture[]> =>
    frames(`char.${name}.${d}-${state}`, (k) => one(k, CHAR_CANVAS_PX))

  // Directional character set: 5 drawn dirs × (legacy idle/step + named-state
  // clips), west half mirrored at draw time. Kept only when at least one
  // direction has an idle pose (legacy frame or idle clip).
  const charSet = async (name: string): Promise<CharSet | undefined> => {
    const poses = await Promise.all(
      DIRS5.map(async (d): Promise<[typeof d, DirPose]> => {
        const [idle, step, stateClips] = await Promise.all([
          one(`char.${name}.${d}-idle`, CHAR_CANVAS_PX),
          one(`char.${name}.${d}-step`, CHAR_CANVAS_PX),
          Promise.all(ANIM_STATES.map((s) => clip(name, d, s))),
        ])
        const clips: DirPose['clips'] = {}
        ANIM_STATES.forEach((s, i) => {
          const frames = stateClips[i]
          if (frames.length > 0) clips[s] = frames
        })
        const pose: DirPose = { idle, step }
        if (Object.keys(clips).length > 0) pose.clips = clips
        return [d, pose]
      }),
    )
    const set: CharSet = {}
    for (const [d, pose] of poses) if (pose.idle || pose.step || pose.clips) set[d] = pose
    return Object.values(set).some((p) => p.idle || p.clips?.idle?.length) ? set : undefined
  }

  const record = async (keys: readonly string[], size: number, prefix: string): Promise<Record<string, Texture>> => {
    const loaded = await Promise.all(keys.map((k) => one(`${prefix}.${k}`, size)))
    const out: Record<string, Texture> = {}
    keys.forEach((k, i) => {
      const tex = loaded[i]
      if (tex) out[k] = tex
    })
    return out
  }

  // Tile variant/accent pools, keyed by tile name. A name with zero loaded
  // frames is dropped so `tiles.grass` is either a non-empty pool or absent
  // (→ procedural art), never a blank tile.
  const tilePools = async (suffix: string): Promise<Record<string, Texture[]>> => {
    const pools = await Promise.all(TILE_NAMES.map((n) => many(`tile.${n}${suffix}`, TILE_PX)))
    const out: Record<string, Texture[]> = {}
    TILE_NAMES.forEach((n, i) => {
      if (pools[i].length > 0) out[n] = pools[i]
    })
    return out
  }

  // Wall-cap pieces (edge strip + concave nub) per wall family; a family is
  // kept only when BOTH pieces load, so the tilemap never lays half a cap.
  const tileCapPairs = async (): Promise<Record<string, WallCapTextures>> => {
    const pairs = await Promise.all(
      WALL_CAP_NAMES.map((n) => Promise.all([one(`tile.${n}.cap`, TILE_PX), one(`tile.${n}.cap.inner`, TILE_PX)])),
    )
    const out: Record<string, WallCapTextures> = {}
    WALL_CAP_NAMES.forEach((n, i) => {
      const [edge, inner] = pairs[i]
      if (edge && inner) out[n] = { edge, inner }
    })
    return out
  }

  // Held weapons: per id, per view, the idle loop and the attack one-shot.
  const weaponClip = (key: string): Promise<Texture[]> =>
    frames(key, (k) => {
      const path = resolveSpritePaths(k, chain)![0]
      return files.run(path, () => bakeNative(art, path, gridOf(path)))
    })
  const heldWeapons = async (): Promise<Record<string, HeldWeaponArt>> => {
    const out: Record<string, HeldWeaponArt> = {}
    await Promise.all(
      HELD_WEAPON_IDS.map(async (id) => {
        const art: HeldWeaponArt = {}
        await Promise.all(
          WEAPON_VIEWS.map(async (v) => {
            const mods: Record<string, Texture[]> = {}
            const [[idle, attack], glow] = await Promise.all([
              Promise.all(WEAPON_STATES.map((s) => weaponClip(`weapon.${id}.${v}-${s}`))),
              weaponClip(`weapon.${id}.${v}-glow`),
              ...Object.keys(MODS).map(async (m) => {
                const layer = await weaponClip(`weapon.${id}.${v}-mod-${m}`)
                if (layer.length > 0) mods[m] = layer
              }),
            ])
            if (idle.length === 0) return // a view is drawn only with its idle loop
            const pts = resolveWeaponPoints(id, v, chain)
            if (!pts) console.warn(`[theme] weapon.${id}.${v} has frames but no grip in the manifest; using its centre`)
            const w = idle[0].source.pixelWidth
            const h = idle[0].source.pixelHeight
            art[v] = {
              idle,
              attack,
              ...(glow.length > 0 ? { glow } : {}),
              ...(Object.keys(mods).length > 0 ? { mods } : {}),
              grip: pts?.grip ?? [Math.floor(w / 2), Math.floor(h / 2)],
              muzzle: pts?.muzzle ?? pts?.grip ?? [w - 1, Math.floor(h / 2)],
            }
          }),
        )
        if (Object.keys(art).length > 0) out[id] = art
      }),
    )
    return out
  }

  const all = Promise.all([
    tilePools(''), tilePools('.accent'), tilePools('.overlay'), tileCapPairs(),
    one('unit.player', CHAR_CANVAS_PX), one('unit.warden', CHAR_CANVAS_PX),
    one('item.default', ITEM_PX), one('prop.default', TILE_PX),
    one('unit.mutant.idle', CHAR_CANVAS_PX), one('unit.scientist.idle', CHAR_CANVAS_PX), one('unit.robot.idle', CHAR_CANVAS_PX),
    one('unit.mutant.step', CHAR_CANVAS_PX), one('unit.scientist.step', CHAR_CANVAS_PX), one('unit.robot.step', CHAR_CANVAS_PX),
    one('projectile', PROJECTILE_PX), one('grenade', GRENADE_PX),
    many('fx.flame', FLAME_PX),
    many('fx.hit', FX_PX),
    many('fx.explosion', FX_PX),
    many('fx.pickup', FX_PX),
    many('fx.blood', FX_PX),
    Promise.all(CHAR_NAMES.map((n) => charSet(n))),
    record(ITEM_IDS, ITEM_PX, 'item'),
    record(PROP_NAMES, TILE_PX, 'prop'),
    heldWeapons(),
  ])
  files.report()
  const [
    tiles, tileAccents, tileOverlays, tileCaps, player, warden, item, prop,
    mutant, scientist, robot, mutantStep, scientistStep, robotStep,
    projectile, grenade,
    flames, hit, explosion, pickup, blood,
    charSets, items, props, weapons,
  ] = await all
  void art.mend?.()

  const chars: Record<string, CharSet> = {}
  CHAR_NAMES.forEach((n, i) => {
    const set = charSets[i]
    if (set) chars[n] = set
  })

  return {
    tiles, tileAccents, tileOverlays, tileCaps, tileMacro: resolveMacroTiles(chain), player, warden, item, prop,
    mutant, scientist, robot, mutantStep, scientistStep, robotStep,
    projectile, grenade,
    flames, hit, explosion, pickup, blood, chars, charKinds: charArtKinds(chain), items, props,
    weapons, fists, bodyHull, bodyPixels, artScale,
  }
}
