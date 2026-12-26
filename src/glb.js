// Reads what matters to a game out of a GLB: triangles, size and textures.
import { createHash } from 'node:crypto'

function imageSize(data) {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47)
    return [data.readUInt32BE(16), data.readUInt32BE(20)]
  return null
}

function parse(data) {
  if (data.length < 20 || data.toString('latin1', 0, 4) !== 'glTF') throw Error('Not a GLB file')
  const jsonLength = data.readUInt32LE(12)
  return { doc: JSON.parse(data.toString('utf8', 20, 20 + jsonLength)), binary: data.subarray(28 + jsonLength) }
}

export function inspectGlb(data) {
  const { doc } = parse(data)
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
  for (const [name, image] of Object.entries(baseColours(data)))
    baseColour[name] = { size: imageSize(image), sha256: createHash('sha256').update(image).digest('hex').slice(0, 16) }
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

export const materialsOf = (data) => parse(data).doc.materials ?? []

// The base colour images inside a GLB, by material name.
export function baseColours(data) {
  const { doc, binary } = parse(data)
  const out = {}
  for (const material of doc.materials ?? []) {
    const texture = material.pbrMetallicRoughness?.baseColorTexture
    const view = doc.bufferViews?.[doc.images?.[doc.textures?.[texture?.index]?.source]?.bufferView]
    if (view) out[material.name] = binary.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
  }
  return out
}

// Removes the images. Materials keep their names, so that an engine can put
// shared ones in their place.
export function stripTextures(data) {
  const { doc, binary } = parse(data)
  const unused = new Set((doc.images ?? []).map((image) => image.bufferView))
  for (const material of doc.materials ?? [])
    for (const holder of [material, material.pbrMetallicRoughness ?? {}, ...Object.values(material.extensions ?? {})])
      for (const key of Object.keys(holder)) if (key.endsWith('Texture')) delete holder[key]
  for (const key of ['images', 'textures', 'samplers']) delete doc[key]
  const parts = []
  const views = []
  const moved = new Map()
  let length = 0
  doc.bufferViews.forEach((view, index) => {
    if (unused.has(index)) return
    const start = view.byteOffset ?? 0
    const part = Buffer.alloc(Math.ceil(view.byteLength / 4) * 4)
    binary.copy(part, 0, start, start + view.byteLength)
    moved.set(index, views.length)
    views.push({ ...view, byteOffset: length })
    parts.push(part)
    length += part.length
  })
  for (const accessor of doc.accessors) accessor.bufferView = moved.get(accessor.bufferView)
  doc.bufferViews = views
  doc.buffers = [{ byteLength: length }]
  let json = Buffer.from(JSON.stringify(doc))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, ' ')])
  const head = Buffer.alloc(20)
  head.write('glTF', 0, 'latin1')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(28 + json.length + length, 8)
  head.writeUInt32LE(json.length, 12)
  head.write('JSON', 16, 'latin1')
  const middle = Buffer.alloc(8)
  middle.writeUInt32LE(length, 0)
  middle.write('BIN\0', 4, 'latin1')
  return Buffer.concat([head, json, middle, ...parts])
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
