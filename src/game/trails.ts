import { anchor, arch, bridges, docks, obstructed, seaGate, walkingSurface } from '../world/islandLayout'
import { distance, islandPaths, steps, terrainHeight, trail } from '../world/islandTerrain'
import type { Point } from '../world/islandTerrain'

function breadcrumbs(path: Point[], spacing: number) {
  let traveled = spacing * .65
  return path.filter((point, index) => {
    if (index) traveled += distance(point, path[index - 1])
    if (traveled < spacing || obstructed(point.x, 0, point.z)) return false
    traveled -= spacing
    return true
  })
}

export const piles = islandPaths.flatMap((path, island) => [18, 48, 79].map(index => ({
  ...anchor(path[index].x, path[index].z), id: `leaves-${island}-${index}`, spring: !island,
})))

function treasure(point: Point, id: string, kind: 'pinecone' | 'glass', pile?: string) {
  const { x, z } = point
  return { x, z, y: Math.max(0, walkingSurface(x, z)) + .68, kind, id, pile }
}

export const cones = [
  ...breadcrumbs(trail, 14), ...breadcrumbs(steps, 12), ...islandPaths.flatMap(path => breadcrumbs(path, 8)),
  ...[[0, 76], [-7, 66], [-18, 62], [-29, 57], [-45, 53], [11, 60], [24, 55], [44, 45],
    [-75, -31], [-75, -22], [-67, -35], [-4.6, -120], [4.7, -120], [139.7, 109], [-153, 98]].map(([east, south]) => anchor(east, south)),
].map((point, index) => treasure(point, `cone-${index}`, 'pinecone'))
for (const bridge of bridges) {
  cones.push({ ...treasure(bridge, `under-${bridge.x}`, 'pinecone'), y: terrainHeight(bridge.x, bridge.z) + .44 })
}
for (const pile of piles) cones.push(treasure(pile, `hidden-${pile.id}`, 'pinecone', pile.id))
for (const dock of docks) if (dock.id !== 'main') {
  cones.push(treasure({ x: dock.x, z: dock.start + dock.direction * 3 }, `pier-${dock.id}`, 'pinecone'))
}

export const shards = [
  ...[-9, -4, 0, 5, 9].map((offset, index) => ({ x: seaGate.x + offset, z: seaGate.z + [0, 5, 0, -4, -2][index] })),
  ...[-9, -2, 2, 9].map((offset, index) => ({ x: arch.x + offset, z: arch.z + [-3, -1, 4, 2][index] })),
  ...[[126, 80], [142, 80], [151, 83], [159, 88], [165, 98]].map(([east, south]) => ({ x: east, z: south })),
].map((point, index) => treasure(point, `glass-${index}`, 'glass'))

export const trinkets = [...cones, ...shards]
