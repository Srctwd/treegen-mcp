// The few browser features TreeGen's exporters use to write textures. The
// canvas only copies pixels, and unlike a real one it does so without loss.
import { encodePng } from './png.js'

class ImageData {
  constructor(data, width, height = data.length / 4 / width) {
    Object.assign(this, { data, width, height })
  }
}
class Context {
  #flip = false
  constructor(canvas) {
    this.canvas = canvas
  }
  translate() {}
  scale(x, y) {
    if (x !== 1 || Math.abs(y) !== 1) throw Error('Unsupported canvas scale')
    if (y < 0) this.#flip = !this.#flip
  }
  createImageData(width, height) {
    return new ImageData(new Uint8ClampedArray(width * height * 4), width, height)
  }
  getImageData(x, y, width, height) {
    const image = this.createImageData(width, height)
    copy(this.canvas, image, x, y)
    return image
  }
  // As in a browser, transforms do not apply here.
  putImageData(image) {
    copy(image, this.canvas)
  }
  drawImage(image, x, y, width = image.width, height = image.height) {
    if (x || y || width !== this.canvas.width || height !== this.canvas.height)
      throw Error('Unsupported canvas drawing')
    const { data } = this.canvas
    for (let row = 0; row < height; row++) {
      const from = Math.floor(((row + 0.5) * image.height) / height)
      const to = this.#flip ? height - 1 - row : row
      for (let column = 0; column < width; column++) {
        const source = 4 * (from * image.width + Math.floor(((column + 0.5) * image.width) / width))
        for (let i = 0; i < 4; i++) data[4 * (to * width + column) + i] = image.data[source + i]
      }
    }
  }
}
function copy(from, to, x = 0, y = 0) {
  const width = Math.min(from.width - x, to.width) * 4
  for (let row = 0; row < Math.min(from.height - y, to.height); row++) {
    const start = ((row + y) * from.width + x) * 4
    to.data.set(from.data.subarray(start, start + width), row * to.width * 4)
  }
}
class Canvas {
  #width = 1
  #height = 1
  #context
  data = new Uint8ClampedArray(4)
  #resize(width, height) {
    this.#width = width
    this.#height = height
    this.#context = undefined
    this.data = new Uint8ClampedArray(width * height * 4)
  }
  get width() {
    return this.#width
  }
  set width(value) {
    this.#resize(value, this.#height)
  }
  get height() {
    return this.#height
  }
  set height(value) {
    this.#resize(this.#width, value)
  }
  getContext(type) {
    if (type !== '2d') throw Error('Only 2D canvases are available')
    return (this.#context ??= new Context(this))
  }
  toBlob(done) {
    done(new Blob([encodePng(this.data, this.width, this.height)], { type: 'image/png' }))
  }
  toDataURL() {
    return 'data:image/png;base64,' + encodePng(this.data, this.width, this.height).toString('base64')
  }
}

globalThis.ImageData ??= ImageData
globalThis.HTMLCanvasElement ??= Canvas
globalThis.document ??= {
  createElement(name) {
    if (name !== 'canvas') throw Error('Not available outside a browser: ' + name)
    return new Canvas()
  },
}
globalThis.FileReader ??= class {
  #read(blob, convert) {
    blob.arrayBuffer().then(
      (data) => {
        this.result = convert(data)
        this.onload?.()
        this.onloadend?.()
      },
      (error) => {
        this.error = error
        this.onerror?.(error)
      },
    )
  }
  readAsArrayBuffer(blob) {
    this.#read(blob, (data) => data)
  }
  readAsDataURL(blob) {
    this.#read(blob, (data) => `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`)
  }
}
