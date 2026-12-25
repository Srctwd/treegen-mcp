// Reads what matters to a game out of a GLB: triangles, size and textures.
import { createHash } from 'node:crypto'

function imageSize(data) {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47)
    return [data.readUInt32BE(16), data.readUInt32BE(20)]
  return null
}

export function inspectGlb(data) {
  if (data.length < 20 || data.toString('latin1', 0, 4) !== 'glTF') throw Error('Not a GLB file')
  const jsonLength = data.readUInt32LE(12)
  const doc = JSON.parse(data.toString('utf8', 20, 20 + jsonLength))
  const binary = data.subarray(28 + jsonLength)
  const materials = {}
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let triangles = 0
  for (const mesh of doc.meshes ?? [])
    for (const primitive of mesh.primitives) {
      const position = doc.accessors[primitive.attributes.POSITION]
      const count = (doc.accessors[primitive.indices] ?? position).count / 3
      const name = doc.materials?.[primitive.material]?.name ?? 'none'
      materials[name] = (materials[name] ?? 0) + count
      triangles += count
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], position.min[i])
        max[i] = Math.max(max[i], position.max[i])
      }
    }
  const baseColour = {}
  for (const material of doc.materials ?? []) {
    const texture = material.pbrMetallicRoughness?.baseColorTexture
    const view = doc.bufferViews?.[doc.images?.[doc.textures?.[texture?.index]?.source]?.bufferView]
    if (!view) continue
    const start = view.byteOffset ?? 0
    const image = binary.subarray(start, start + view.byteLength)
    baseColour[material.name] = {
      size: imageSize(image),
      sha256: createHash('sha256').update(image).digest('hex').slice(0, 16),
    }
  }
  const round = (v) => Math.round(v * 1000) / 1000
  return {
    bytes: data.length,
    triangles,
    trianglesByMaterial: materials,
    bounds: triangles ? { min: min.map(round), max: max.map(round) } : null,
    size: triangles
      ? { width: round(max[0] - min[0]), height: round(max[1] - min[1]), depth: round(max[2] - min[2]) }
      : null,
    baseColourTextures: baseColour,
  }
}

// Which materials of `a` use exactly the texture that `b` has under that name.
export function compareTextures(a, b) {
  const out = {}
  for (const [name, texture] of Object.entries(a.baseColourTextures)) {
    const other = b.baseColourTextures[name]
    out[name] = !other ? 'missing in other file' : other.sha256 === texture.sha256 ? 'identical' : 'different'
  }
  return out
}
