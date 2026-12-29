import { Container, Sprite } from 'pixi.js'
import { isWallTile, STOREY_SIZE, STOREY_STRIDE, Tile, WALL_CUT_OUTSIDE, type Level, type StairDir } from '../game/levelgen/level'
import { TILE_PX, type ArtRegistry, type OverlaySide } from './art'
import { indoorTileSkin } from './indoorSkin'
import { coordHash, planTileOverlays, type OverlayPlacement } from './tileSelect'
import { CAP_QUARTER_TURNS, CORNER_QUARTER_TURNS, planWallCaps } from './wallCaps'

const CHUNK = 8 // tiles per chunk side

interface Chunk {
  container: Container
  /** Pixel bounds in world space. */
  x: number
  y: number
  size: number
  /** Atlas storey slot this chunk belongs to, or -1 for gutter chunks (never
   * shown). Always 0 on a single-storey level. */
  slot: number
}

/** Quarter turns that rotate art authored facing NORTH (open side south) to a
 * stair shaft's open side `dir`. */
export const STAIR_QUARTER_TURNS: Record<StairDir, number> = { s: 0, w: 1, n: 2, e: 3 }

/** Ground "height" rank for seam shading: water-causeway lowest, then moss/
 * grass, then raised boardwalk decking, then interior floors. A LOWER tile
 * bordering a higher one takes a soft seam shadow on that edge, so surfaces
 * meet deliberately (shoreline, curb) instead of butting flat colors. */
const GROUND_RANK: Record<number, number> = {
  [Tile.Causeway]: 0,
  [Tile.Grass]: 1,
  [Tile.Boardwalk]: 2,
  [Tile.Floor]: 3,
  [Tile.Exit]: 3,
  // Indoor complex: bog seep sits lowest, corridors below the room decks.
  [Tile.Bog]: 0,
  [Tile.Hall]: 2,
  [Tile.Grate]: 2,
  [Tile.Tiled]: 3,
  [Tile.Plating]: 3,
}

const SIDES: readonly { side: OverlaySide; dx: number; dy: number }[] = [
  { side: 'n', dx: 0, dy: -1 },
  { side: 's', dx: 0, dy: 1 },
  { side: 'w', dx: -1, dy: 0 },
  { side: 'e', dx: 1, dy: 0 },
]

/**
 * Static tile layer split into 8x8-tile chunks, each culled against the
 * camera view every frame. Baked once per level.
 */
export class TilemapView {
  /** A group of its own: what is said about a floor that lies still stays said, however
   * much is going on upon it. */
  readonly root = new Container({ isRenderGroup: true })
  private chunks: Chunk[] = []

  build(level: Level, art: ArtRegistry): void {
    this.root.removeChildren().forEach((c) => c.destroy({ children: true }))
    this.chunks = []
    const tileAt = (tx: number, ty: number): number =>
      tx >= 0 && ty >= 0 && tx < level.w && ty < level.h ? level.tiles[ty * level.w + tx] : Tile.Boardwalk
    // Context-keyed overlay decals ("moss as placement, not texture"): for
    // every surface the theme ships a `tile.<name>.overlay` pool for, plan
    // decal placements from the tile grid (wall bases, door thresholds, plate
    // seams…) — deterministic, so the same moss grows on every device. The
    // plan is grouped per tile for O(1) lookup while baking chunks.
    const overlayAt = new Map<number, OverlayPlacement[]>()
    for (const t of [Tile.Floor, Tile.Boardwalk, Tile.Causeway, Tile.Grass, Tile.Exit]) {
      const pool = art.tileOverlayPool(t)
      if (pool.length === 0) continue
      for (const p of planTileOverlays(level, t, pool.length, art.tileMacro(t))) {
        const key = p.ty * level.w + p.tx
        const list = overlayAt.get(key)
        if (list) list.push(p)
        else overlayAt.set(key, [p])
      }
    }
    // Stair shafts: which way each stair tile / landing faces (rotation).
    const stairDir = new Map<number, StairDir>()
    const landingDir = new Map<number, StairDir>()
    for (const l of level.stairs ?? []) {
      stairDir.set(l.from.y * level.w + l.from.x, l.dir)
      landingDir.set(l.landing.y * level.w + l.landing.x, l.dir)
    }
    const chunksX = Math.ceil(level.w / CHUNK)
    const chunksY = Math.ceil(level.h / CHUNK)
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cx = 0; cx < chunksX; cx++) {
        const container = new Container()
        container.position.set(cx * CHUNK * TILE_PX, cy * CHUNK * TILE_PX)
        for (let ty = cy * CHUNK; ty < Math.min((cy + 1) * CHUNK, level.h); ty++) {
          for (let tx = cx * CHUNK; tx < Math.min((cx + 1) * CHUNK, level.w); tx++) {
            // Deterministic per-position hash — variant + accent selection
            const hash = coordHash(tx, ty)
            const tileId = level.tiles[ty * level.w + tx]
            const px = (tx - cx * CHUNK) * TILE_PX
            const py = (ty - cy * CHUNK) * TILE_PX
            // Bevelled wall corner: its texture has a transparent cut triangle,
            // so first lay down the ground tile the bevel exposes (the diagonal
            // outside neighbour's art — falls back to boardwalk).
            const cut = WALL_CUT_OUTSIDE[tileId]
            if (cut) {
              const neighbor = tileAt(tx + cut.dx, ty + cut.dy)
              const exposed = !isWallTile(neighbor)
              const ground = exposed ? neighbor : Tile.Boardwalk
              const groundSkin = exposed ? indoorTileSkin(level, tx + cut.dx, ty + cut.dy) : undefined
              const back = new Sprite(art.tile(ground, hash, tx, ty, groundSkin))
              back.position.set(px, py)
              container.addChild(back)
            }
            const skin = indoorTileSkin(level, tx, ty)
            const sprite = new Sprite(art.tile(tileId, hash, tx, ty, skin))
            const turn = stairDir.get(ty * level.w + tx)
            if (turn !== undefined) {
              // Stair art is authored facing north; turn it to the shaft.
              sprite.anchor.set(0.5)
              sprite.position.set(px + TILE_PX / 2, py + TILE_PX / 2)
              sprite.rotation = (STAIR_QUARTER_TURNS[turn] * Math.PI) / 2
            } else sprite.position.set(px, py)
            container.addChild(sprite)
            const landing = landingDir.get(ty * level.w + tx)
            if (landing !== undefined) {
              const chevron = new Sprite(art.landingOverlay(hash))
              chevron.anchor.set(0.5)
              chevron.position.set(px + TILE_PX / 2, py + TILE_PX / 2)
              chevron.rotation = (STAIR_QUARTER_TURNS[landing] * Math.PI) / 2
              container.addChild(chevron)
            }

            // Context-keyed overgrowth decals sit on the base tile, under the
            // grounding shadows (so AO still darkens moss at wall bases).
            const placements = overlayAt.get(ty * level.w + tx)
            if (placements) {
              const pool = art.tileOverlayPool(tileId, skin)
              for (const p of placements) {
                const tex = pool[p.idx]
                if (!tex) continue
                const decal = new Sprite(tex)
                decal.anchor.set(0.5)
                decal.position.set(px + TILE_PX / 2, py + TILE_PX / 2)
                decal.rotation = (p.rot * Math.PI) / 2
                container.addChild(decal)
              }
            }

            // ---- Grounding pass: wall-contact shadows + surface seams ------
            // Cheap baked ambient occlusion: walls cast onto adjacent ground,
            // and lower surfaces shade where they meet higher ones. Pure
            // function of the (already deterministic) tile grid.
            if (!isWallTile(tileId)) {
              const myRank = GROUND_RANK[tileId] ?? 0
              for (const { side, dx, dy } of SIDES) {
                const nb = tileAt(tx + dx, ty + dy)
                if (isWallTile(nb)) {
                  const shadow = new Sprite(art.wallShadow(side))
                  shadow.position.set(px, py)
                  container.addChild(shadow)
                } else if ((GROUND_RANK[nb] ?? 0) > myRank) {
                  const seam = new Sprite(art.groundSeam(side))
                  seam.position.set(px, py)
                  container.addChild(seam)
                }
              }
            } else {
              // ---- Wall caps: the lit top strip on every edge facing open
              // ground (rotated there), nubs in concave corners — one
              // continuous line along runs, corners and T-junctions.
              const caps = art.wallCap(tileId, skin)
              const plan = caps && planWallCaps(level, tx, ty)
              if (caps && plan) {
                const lay = (tex: typeof caps.edge, quarterTurns: number): void => {
                  const piece = new Sprite(tex)
                  piece.anchor.set(0.5)
                  piece.position.set(px + TILE_PX / 2, py + TILE_PX / 2)
                  piece.rotation = (quarterTurns * Math.PI) / 2
                  container.addChild(piece)
                }
                for (const side of plan.sides) lay(caps.edge, CAP_QUARTER_TURNS[side])
                for (const corner of plan.inner) lay(caps.inner, CORNER_QUARTER_TURNS[corner])
              }
            }
          }
        }
        this.root.addChild(container)
        const x0 = cx * CHUNK
        const slot = !level.storeys ? 0 : x0 % STOREY_STRIDE < STOREY_SIZE ? Math.floor(x0 / STOREY_STRIDE) : -1
        this.chunks.push({ container, x: x0 * TILE_PX, y: cy * CHUNK * TILE_PX, size: CHUNK * TILE_PX, slot })
      }
    }
  }

  /** Show only chunks overlapping the view rect (world pixels) AND on the
   * viewer's storey `slot`. The storey mask is not an optimisation: at the
   * widest zoom the screen spans more than a storey plus its gutter, so view
   * culling alone would draw the next storey beside this one (stairs spec R3).
   * Hidden chunks stay built — a storey change is a visibility flip. */
  cull(viewX: number, viewY: number, viewW: number, viewH: number, slot = 0): void {
    for (const chunk of this.chunks) {
      chunk.container.visible =
        chunk.slot === slot &&
        chunk.x < viewX + viewW &&
        chunk.x + chunk.size > viewX &&
        chunk.y < viewY + viewH &&
        chunk.y + chunk.size > viewY
    }
  }
}
