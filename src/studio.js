// Runs TreeGen Studio in a hidden browser and drives the interface the app
// itself offers to agents, window.treeGenStudio. Launched on first use.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { studioHtml } from './build.js'
import { adjustments } from './recipe.js'

const timeout = 120_000

// Installed before the app starts. Exports end in a click on a download link;
// this keeps the file in the page instead.
function hook() {
  const click = HTMLAnchorElement.prototype.click
  const createObjectURL = URL.createObjectURL
  let latest
  URL.createObjectURL = (object) => {
    const url = createObjectURL.call(URL, object)
    if (window.__capture) latest = { url, object }
    return url
  }
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && window.__capture && latest?.url === this.href) {
      const { resolve } = window.__capture
      window.__capture = null
      resolve(latest.object)
      latest = null
      // The app would hold it for 30 s, and the browser's blob storage is finite.
      URL.revokeObjectURL(this.href)
    } else click.call(this)
  }
  window.__toast = () => {
    const toast = document.getElementById('toast')
    return toast && !toast.hidden ? toast.textContent.trim() : ''
  }
  window.__idle = async () => {
    while (document.body.inert || (await window.treeGenStudio.call('treegen_state')).busy)
      await new Promise((r) => setTimeout(r, 50))
  }
  window.__export = async (id) => {
    await window.__idle()
    const button = document.getElementById(id)
    if (!button || button.disabled) throw Error('This export is unavailable for the current plant')
    let capture
    const file = new Promise((resolve) => (capture = window.__capture = { resolve }))
    button.click()
    // The app reports a failed export only in its message line.
    const failed = (async () => {
      await new Promise((r) => setTimeout(r, 250))
      while (document.body.inert) await new Promise((r) => setTimeout(r, 100))
      await new Promise((r) => setTimeout(r, 1500))
      // By now a later export may be waiting. Only give up on this one.
      if (window.__capture === capture) {
        window.__capture = null
        throw Error(window.__toast() || 'TreeGen produced no file')
      }
      return file
    })()
    return Promise.race([file, failed])
  }
  // Files leave over the local server. As evaluated values, large ones stall
  // the debugger connection and get lost.
  window.__send = async (blob, path) => {
    const response = await fetch(path, { method: 'POST', body: blob })
    if (!response.ok) throw Error('Could not hand over the file')
  }
}

export class Studio {
  #started
  #server
  #browser
  #page
  #incoming = new Map()
  constructor(log = () => {}) {
    this.log = log
  }

  async #start() {
    const html = await studioHtml(this.log)
    this.#server = createServer((req, res) => {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return res.writeHead(403).end()
      const receive = req.method === 'POST' && this.#incoming.get(req.url)
      if (receive) {
        const parts = []
        req.on('data', (part) => parts.push(part))
        req.on('end', () => {
          receive(Buffer.concat(parts))
          res.writeHead(204).end()
        })
        return
      }
      if (req.method !== 'GET' || req.url !== '/') return res.writeHead(404).end()
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
    })
    await new Promise((resolve, reject) =>
      this.#server.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    this.#browser = await this.#launch()
    this.#browser.on('disconnected', () => this.close())
    this.#page = await this.#browser.newPage({ viewport: { width: 1500, height: 950 } })
    this.#page.setDefaultTimeout(timeout)
    this.#page.on('pageerror', (error) => this.log('Page error: ' + error.message))
    await this.#page.addInitScript(hook)
    await this.#page.goto(`http://127.0.0.1:${this.#server.address().port}/`, { timeout })
    await this.#page.waitForFunction(() => !!window.treeGenStudio)
    await this.#page.evaluate(() => window.__idle())
  }

  async #launch() {
    const options = {
      headless: true,
      // The app needs no network, so the page gets none.
      args: ['--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
    }
    if (process.env.TREEGEN_BROWSER)
      return chromium.launch({ ...options, executablePath: process.env.TREEGEN_BROWSER })
    const errors = []
    for (const channel of ['chrome', 'chromium', 'msedge'])
      try {
        return await chromium.launch({ ...options, channel })
      } catch (error) {
        errors.push(channel + ': ' + error.message.split('\n')[0])
      }
    throw Error('No usable browser. Install Chrome or set TREEGEN_BROWSER to a Chromium binary.\n' + errors.join('\n'))
  }

  async page() {
    this.#started ??= this.#start()
    try {
      await this.#started
    } catch (error) {
      await this.close()
      throw error
    }
    return this.#page
  }

  async close() {
    const [browser, server] = [this.#browser, this.#server]
    this.#browser = this.#server = this.#page = this.#started = undefined
    server?.close()
    server?.closeAllConnections()
    await browser?.close().catch(() => {})
  }

  // Runs `fn` in the page and returns the file it sends to the path it is given.
  async #file(fn, arg) {
    const path = '/file/' + randomUUID()
    let data
    this.#incoming.set(path, (received) => (data = received))
    try {
      await this.#run(fn, [arg, path])
      return data
    } finally {
      this.#incoming.delete(path)
    }
  }

  // Runs `fn` in the page. The page keeps the job and this side asks for it,
  // because Chrome can garbage-collect a promise that only a debugger awaits.
  async #run(fn, arg = null) {
    const page = await this.page()
    await page.evaluate(`{
      const job = (window.__job = {})
      Promise.resolve(${JSON.stringify(arg)}).then(${fn}).then(
        (value) => Object.assign(job, { done: true, value }),
        (error) => Object.assign(job, { done: true, error: String(error?.message ?? error) }),
      )
      undefined // or Playwright would wait for the promise after all
    }`)
    const end = Date.now() + timeout
    for (let wait = 5; ; wait = Math.min(wait * 1.5, 100)) {
      const job = await page.evaluate(() => (window.__job.done ? window.__job : null))
      if (job?.error !== undefined) throw Error(job.error)
      if (job) return job.value
      if (Date.now() > end) {
        await this.close()
        throw Error('TreeGen Studio did not answer in time and was restarted. Open the plant again')
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }

  call(name, args = {}) {
    return this.#run(([name, args]) => window.treeGenStudio.call(name, args), [name, args])
  }
  tools() {
    return this.#run(() => window.treeGenStudio.list())
  }
  async recipe() {
    return (await this.call('treegen_project')).project
  }

  // Opens a recipe through the app's own file input, which validates it.
  async load(recipe) {
    const message = await this.#run(async (text) => {
      await window.__idle()
      const input = document.getElementById('file')
      const files = new DataTransfer()
      files.items.add(new File([text], 'recipe.json', { type: 'application/json' }))
      document.getElementById('toast').hidden = true
      input.files = files.files
      input.dispatchEvent(new Event('change'))
      // The app clears the input once the recipe is built or refused.
      const end = Date.now() + 60_000
      while (input.files.length) {
        if (Date.now() > end) throw Error('Timed out building the plant')
        await new Promise((r) => setTimeout(r, 20))
      }
      await window.__idle()
      return window.__toast()
    }, JSON.stringify(recipe))
    const actual = await this.recipe()
    if (actual.species !== recipe.species || (recipe.seed !== undefined && actual.seed !== recipe.seed))
      throw Error(message || 'TreeGen refused the recipe')
    return adjustments(recipe, actual)
  }

  stats() {
    return this.#run(async () => {
      await window.__idle()
      const text = document.getElementById('stats').textContent.replace(/\s+/g, ' ')
      const number = (unit) => {
        const match = text.match(new RegExp('([\\d,.]+) ?' + unit))
        return match ? Number(match[1].replace(/\D/g, '')) : null
      }
      return { triangles: number('tris'), leaves: number('leaves') }
    })
  }

  // Keeps a picture of the current plant in the page, for sheet().
  shoot(label, first) {
    return this.#run(
      async ([label, first]) => {
        if (first) window.__shots = []
        window.__shots.push({ label, image: await createImageBitmap(await window.__export('snap')) })
      },
      [label, first],
    )
  }

  // Lays the pictures out side by side and returns one PNG.
  sheet(width) {
    return this.#file(async ([width, path]) => {
      const shots = window.__shots
      window.__shots = []
      const columns = Math.min(3, shots.length)
      const w = Math.floor(width / columns)
      const h = Math.round((w * shots[0].image.height) / shots[0].image.width)
      const canvas = new OffscreenCanvas(w * columns, h * Math.ceil(shots.length / columns))
      const g = canvas.getContext('2d')
      g.fillStyle = '#aab8c2'
      g.fillRect(0, 0, canvas.width, canvas.height)
      g.imageSmoothingQuality = 'high'
      shots.forEach(({ label, image }, i) => {
        const x = (i % columns) * w
        const y = Math.floor(i / columns) * h
        g.drawImage(image, x, y, w, h)
        image.close()
        if (!label) return
        g.font = '600 15px sans-serif'
        g.fillStyle = '#000b'
        g.fillRect(x, y, Math.min(w, g.measureText(label).width + 16), 26)
        g.fillStyle = '#fff'
        g.fillText(label, x + 8, y + 18, w - 16)
      })
      await window.__send(await canvas.convertToBlob({ type: 'image/png' }), path)
    }, width)
  }

  export(id) {
    return this.#file(async ([id, path]) => window.__send(await window.__export(id), path), id)
  }
}
