// A small software renderer for previews: textured triangles with cut-out
// leaves, simple light and a shadow on the ground. No perspective, so plants
// drawn at one scale can be compared by eye.
import { encodePng } from './png.js'

const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)
const toByte = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(255 * (i / 4096) ** (1 / 2.2)))
const sky = [170, 184, 194]
const ground = [142, 154, 160]
const sun = [0.48, 0.75, 0.46]
const elevation = 0.2

// Screen axes for a camera that looks at the plant from `angle` degrees.
function axes(angle) {
  const a = (angle * Math.PI) / 180
  const [s, c, se, ce] = [Math.sin(a), Math.cos(a), Math.sin(elevation), Math.cos(elevation)]
  return { right: [c, 0, -s], up: [-s * se, ce, -c * se], toward: [s * ce, se, c * ce] }
}
const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z

// Extent of the plant on screen, in metres.
export function extent(model, angle = 0) {
  const { right, up } = axes(angle)
  const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity }
  for (const { geometry } of model.children) {
    const p = geometry.attributes.position.array
    for (const index of geometry.index.array) {
      const i = index * 3
      const y = Math.max(0, p[i + 1])
      const h = dot(right, p[i], y, p[i + 2])
      const v = dot(up, p[i], y, p[i + 2])
      box.left = Math.min(box.left, h)
      box.right = Math.max(box.right, h)
      box.bottom = Math.min(box.bottom, v)
      box.top = Math.max(box.top, v)
    }
  }
  return box
}

// Draws the model in a square and returns its RGBA pixels.
export function render(model, size, { angle = 0, metres } = {}) {
  const box = extent(model, angle)
  const span = metres ?? fit(box)
  const n = size * 2 // drawn at twice the size, then averaged down
  const scale = n / span
  const { right, up, toward } = axes(angle)
  // Plants of different heights stand on the same line.
  const originX = n / 2 - ((box.left + box.right) / 2) * scale
  const originY = metres ? n * 0.86 : n / 2 + ((box.bottom + box.top) / 2) * scale
  const depth = new Float32Array(n * n).fill(-Infinity)
  const colour = new Uint8Array(n * n * 3)
  const shade = new Uint8Array(n * n)
  const height = Math.max(0.01, box.top)
  const x = new Float64Array(3), y = new Float64Array(3), z = new Float64Array(3)
  const id = new Uint32Array(3)
  const light = new Float64Array(9)

  for (const shadow of [true, false])
    for (const mesh of model.children) {
      const { geometry, material } = mesh
      const { position, normal, uv, color } = geometry.attributes
      const image = material.map?.image
      const cutoff = material.alphaTest > 0 ? material.alphaTest * 255 : 0
      const tint = material.vertexColors && color
      const indices = geometry.index.array
      for (let t = 0; t < indices.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const i = (id[k] = indices[t + k])
          let px = position.getX(i), py = position.getY(i), pz = position.getZ(i)
          if (shadow) {
            py = Math.max(0, py)
            px -= (sun[0] / sun[1]) * py
            pz -= (sun[2] / sun[1]) * py
            py = 0
          }
          x[k] = originX + dot(right, px, py, pz) * scale
          y[k] = originY - dot(up, px, py, pz) * scale
          z[k] = dot(toward, px, py, pz)
          if (shadow) continue
          const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i)
          const direct = nx * sun[0] + ny * sun[1] + nz * sun[2]
          // Leaves are lit from both sides. Low and inner parts get less sky.
          const sunlight = cutoff ? Math.abs(direct) * 0.8 + 0.2 : Math.max(0, direct)
          const open = 0.45 + 0.55 * Math.min(1, Math.hypot(px, pz, 0.8 * py) / (0.6 * height))
          const total = open * (0.75 + 0.3 * ny + 1.9 * sunlight)
          for (let c = 0; c < 3; c++)
            light[k * 3 + c] = total * (tint ? tint.array[i * tint.itemSize + c] : 1)
        }
        const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
        if (!area) continue
        const x0 = Math.max(0, Math.ceil(Math.min(x[0], x[1], x[2]) - 0.5))
        const x1 = Math.min(n - 1, Math.floor(Math.max(x[0], x[1], x[2]) - 0.5))
        const y0 = Math.max(0, Math.ceil(Math.min(y[0], y[1], y[2]) - 0.5))
        const y1 = Math.min(n - 1, Math.floor(Math.max(y[0], y[1], y[2]) - 0.5))
        for (let row = y0; row <= y1; row++)
          for (let column = x0; column <= x1; column++) {
            const cx = column + 0.5, cy = row + 0.5
            const a = ((x[1] - cx) * (y[2] - cy) - (x[2] - cx) * (y[1] - cy)) / area
            const b = ((x[2] - cx) * (y[0] - cy) - (x[0] - cx) * (y[2] - cy)) / area
            const c = 1 - a - b
            if (a < 0 || b < 0 || c < 0) continue
            const at = row * n + column
            if (shadow ? shade[at] : a * z[0] + b * z[1] + c * z[2] <= depth[at]) continue
            let texel = -1
            if (image) {
              const u = a * uv.getX(id[0]) + b * uv.getX(id[1]) + c * uv.getX(id[2])
              const v = a * uv.getY(id[0]) + b * uv.getY(id[1]) + c * uv.getY(id[2])
              const tx = Math.min(image.width - 1, Math.floor((u - Math.floor(u)) * image.width))
              const ty = Math.min(image.height - 1, Math.floor((v - Math.floor(v)) * image.height))
              texel = 4 * (ty * image.width + tx)
              if (image.data[texel + 3] < cutoff) continue
            }
            if (shadow) {
              shade[at] = 1
              continue
            }
            // Leaves that hang into the ground are hidden by it.
            const py = a * position.getY(id[0]) + b * position.getY(id[1]) + c * position.getY(id[2])
            if (py < -0.02) continue
            depth[at] = a * z[0] + b * z[1] + c * z[2]
            for (let i = 0; i < 3; i++) {
              const lit = a * light[i] + b * light[3 + i] + c * light[6 + i]
              const base = texel < 0 ? 0.5 : linear[image.data[texel + i]]
              colour[at * 3 + i] = toByte[Math.min(4096, Math.max(0, (base * lit * 4096) | 0))]
            }
          }
      }
    }

  const out = new Uint8Array(size * size * 4)
  const horizon = originY - n * 0.12
  for (let row = 0; row < size; row++)
    for (let column = 0; column < size; column++) {
      const to = 4 * (row * size + column)
      out[to + 3] = 255
      for (let i = 0; i < 3; i++) {
        let sum = 0
        for (const at of [0, 1, n, n + 1].map((d) => 2 * row * n + 2 * column + d)) {
          const blend = Math.min(1, Math.max(0, (Math.floor(at / n) - horizon) / (n * 0.06)))
          const back = sky[i] + (ground[i] - sky[i]) * blend
          sum += depth[at] > -Infinity ? colour[at * 3 + i] : shade[at] ? back * 0.62 : back
        }
        out[to + i] = sum / 4
      }
    }
  return out
}

export const fit = (box) => Math.max(box.right - box.left, (box.top - Math.min(0, box.bottom)) * 1.05) * 1.12

// Digits as 3x5 dots, one row per octal figure.
const digits = ['75557', '26227', '71747', '71717', '55711', '74717', '74757', '71111', '75757', '75717']

// Puts square pictures side by side, numbered from 1 when there are several.
export function sheet(pictures, size) {
  const columns = Math.min(3, pictures.length)
  const width = columns * size
  const height = Math.ceil(pictures.length / columns) * size
  const out = new Uint8Array(width * height * 4)
  for (let i = 3; i < out.length; i += 4) out[i] = 255
  pictures.forEach((picture, index) => {
    const left = (index % columns) * size
    const top = Math.floor(index / columns) * size
    for (let row = 0; row < size; row++)
      out.set(picture.subarray(row * size * 4, (row + 1) * size * 4), ((top + row) * width + left) * 4)
    if (pictures.length === 1) return
    const dot = Math.max(3, Math.round(size / 100))
    for (let row = 0; row < dot * 9; row++)
      for (let column = 0; column < dot * 7; column++) {
        const line = digits[index + 1][Math.floor(row / dot) - 2]
        const place = 2 - (Math.floor(column / dot) - 2)
        const on = line && place >= 0 && place < 3 && (Number(line) >> place) & 1
        out.fill(on ? 255 : 25, ((top + row) * width + left + column) * 4, ((top + row) * width + left + column) * 4 + 3)
      }
  })
  return encodePng(out, width, height)
}
