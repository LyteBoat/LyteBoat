/**
 * The hills on the upper half of the overview, which the river winds between.
 * Drawn for a width of 1440; other widths stretch them sideways only.
 * @module @lyteboat/studio-web/client/studio-overview-voyage-hills
 */

import type { StudioHill, StudioHillLayer } from './studio-drawing-hills.tsx'
import { studioVoyageX } from './studio-overview-voyage-geometry.ts'

const HILLS: Readonly<Record<StudioHillLayer, readonly StudioHill[]>> = {
  far: [
    { x: 350, baseY: 118, height: 50, left: 130, right: 130, lean: 0 },
    { x: 1150, baseY: 112, height: 54, left: 130, right: 130, lean: 0 },
  ],
  main: [
    { x: 742, baseY: 132, height: 66, left: 82, right: 84, lean: 6 },
    { x: 640, baseY: 132, height: 108, left: 104, right: 92, lean: -3 },
  ],
  mid: [
    { x: 1068, baseY: 124, height: 40, left: 62, right: 64, lean: 4 },
    { x: 1000, baseY: 124, height: 70, left: 72, right: 92, lean: 3 },
  ],
  near: [
    { x: 1416, baseY: 236, height: 104, left: 92, right: 84, lean: 6 },
    { x: 1334, baseY: 236, height: 164, left: 92, right: 112, lean: 3 },
    { x: 590, baseY: 312, height: 50, left: 62, right: 66, lean: 4 },
    { x: 526, baseY: 312, height: 84, left: 72, right: 86, lean: -2 },
    { x: 22, baseY: 320, height: 112, left: 104, right: 96, lean: -4 },
    { x: 118, baseY: 320, height: 180, left: 112, right: 108, lean: -4 },
  ],
}

/** One layer's hills at `width`. */
export function studioVoyageHills(layer: StudioHillLayer, width: number): StudioHill[] {
  return HILLS[layer].map(hill => ({
    ...hill,
    x: studioVoyageX(hill.x, width),
    left: studioVoyageX(hill.left, width),
    right: studioVoyageX(hill.right, width),
    lean: studioVoyageX(hill.lean, width),
  }))
}
