// Runs the real server and talks to it over HTTP, as scripts and agents do.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { inspectGlb } from '../src/glb.js'

const index = new URL('../src/index.js', import.meta.url).pathname
const cheap = { branchCards: 'single', ringRes: 0.25, curveRes: 0.25, leafSize: 0.6, density: 0.9, branches: 11, forks: 4 }
const bush = { species: 'Bigleaf Hydrangea', seed: 32462, dress_as: 'English Oak', changes: cheap }
let url, child, client, dir

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'treegen-'))
  child = spawn(process.execPath, [index, '--port', '0'], {
    env: { ...process.env, TREEGEN_OUTPUT_DIR: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  url = await new Promise((resolve) =>
    child.stdout.on('data', (data) => resolve(/http:\/\/[\d.:]+/.exec(data.toString())[0])),
  )
  client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
})
after(async () => {
  await client.close()
  child.kill()
})

const post = (route, body, headers = {}) =>
  fetch(url + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
async function call(name, args) {
  const { content, isError } = await client.callTool({ name, arguments: args })
  const body = content.find((c) => c.type === 'text').text
  if (isError) throw Error(body)
  return { value: JSON.parse(body), image: content.find((c) => c.type === 'image') }
}
const isPng = (data) => assert.equal(data.readUInt32BE(0), 0x89504e47)

test('builds the same mesh as TreeGen Studio in a browser', async () => {
  const response = await post('/model', { species: 'English Oak', seed: 144510 })
  const data = Buffer.from(await response.arrayBuffer())
  const length = data.readUInt32LE(12)
  const doc = JSON.parse(data.toString('utf8', 20, 20 + length))
  const hash = createHash('sha256')
  for (const mesh of doc.meshes)
    for (const { attributes, indices } of mesh.primitives)
      for (const id of [attributes.POSITION, attributes.TEXCOORD_0, indices]) {
        const { bufferView, byteOffset = 0, count, type, componentType } = doc.accessors[id]
        const start = 28 + length + (doc.bufferViews[bufferView].byteOffset ?? 0) + byteOffset
        const parts = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type] * { 5123: 2, 5125: 4, 5126: 4 }[componentType]
        hash.update(data.subarray(start, start + count * parts))
      }
  // Hash of the file exported by the pinned Studio build in Chrome.
  assert.equal(hash.digest('hex'), '3d24aca0ea0ff74a15e3c776d231873b1e5ba8e337fc6cd6d168b450d70a6318')
  assert.equal(JSON.parse(response.headers.get('x-plant')).triangles, 38920)
})

test('search, recipe and controls', async () => {
  const found = await (await fetch(url + '/plants?search=hydrangea&limit=3')).json()
  assert.equal(found.assets.length, 3)
  const { recipe } = await (await post('/recipe', bush)).json()
  assert.deepEqual(
    [recipe.species, recipe.leafSource, recipe.organ, recipe.branches],
    ['Bigleaf Hydrangea', 'English Oak', 'none', 11],
  )
  // A resolved recipe describes the same plant and loads without adjustments.
  const again = await (await post('/recipe', { recipe })).json()
  assert.deepEqual(again, { recipe })
  assert.ok((await (await post('/controls', { species: 'English Oak' })).json()).height.maximum)
})

test('every format', async () => {
  const { formats } = await (await fetch(url)).json()
  for (const format of formats) {
    const response = await post('/model', { ...bush, format })
    assert.equal(response.status, 200, format)
    assert.ok((await response.arrayBuffer()).byteLength > 10_000, format)
  }
})

test('pictures show a plant, and turn with the angle', async () => {
  const shots = []
  for (const angle of [0, 90]) {
    const response = await post('/preview', { ...bush, width: 300, angle })
    assert.equal(response.headers.get('content-type'), 'image/png')
    shots.push(Buffer.from(await response.arrayBuffer()))
    isPng(shots.at(-1))
    assert.ok(shots.at(-1).length > 20_000)
  }
  assert.ok(!shots[0].equals(shots[1]))
})

test('fits a triangle budget, and the recipe it finds repeats the result', async () => {
  const request = { species: 'Silver Birch', max_triangles: 2000 }
  const { recipe, fitted } = await (await post('/recipe', request)).json()
  assert.equal(fitted.branchCards, 'single')
  const { triangles } = JSON.parse((await post('/preview', { recipe, width: 100 })).headers.get('x-plant'))
  assert.ok(triangles <= 2000 && triangles > 1200, `${triangles} triangles`)
  // Settings the caller chose are not touched, even if the budget then fails.
  const failed = await (await post('/recipe', { ...request, max_triangles: 300, changes: { branches: 40 } })).json()
  assert.match(failed.error, /the least is \d+\. Settings in changes are kept as given: branches/)
})

test('leaves textures out but keeps the mesh and material names', async () => {
  const [full, bare] = await Promise.all(
    [true, false].map(async (textures) => Buffer.from(await (await post('/model', { ...bush, textures })).arrayBuffer())),
  )
  const [a, b] = [inspectGlb(full), inspectGlb(bare)]
  assert.ok(bare.length < full.length / 5)
  assert.equal(bare.readUInt32LE(8), bare.length)
  assert.deepEqual(b.baseColourTextures, {})
  assert.deepEqual([b.trianglesByMaterial, b.bounds], [a.trianglesByMaterial, a.bounds])
  assert.equal((await post('/model', { ...bush, textures: false, format: 'fbx' })).status, 400)
})

test('builds an asset list, and only writes what changed', async () => {
  const list = join(dir, 'plants.json')
  const assets = {
    Bush: { file: 'made/bush.glb', textures: false, plant: { ...bush, dress_as: 'look.json' }, materials: 'ignored' },
    Bad: { file: 'made/bad.glb', plant: { species: 'Oakk' } },
  }
  await writeFile(list, JSON.stringify({ assets }))
  await writeFile(join(dir, 'look.json'), JSON.stringify((await (await post('/recipe', { species: 'English Oak' })).json()).recipe))
  const { value: first } = await call('build_assets', { path: 'plants.json' })
  assert.deepEqual([first[0].status, first[1].error], ['created', 'No plant named "Oakk".'])
  assert.equal((await readFile(join(dir, 'made/bush.glb'))).length, first[0].bytes)

  const again = spawnSync(process.execPath, [index, 'build', list, 'Bush'], { encoding: 'utf8' })
  assert.equal(JSON.parse(again.stdout).status, 'unchanged')
  assert.equal(again.status, 0)
  assets.Bush.plant.seed = 5
  await writeFile(list, JSON.stringify({ assets }))
  assert.equal((await call('build_assets', { path: 'plants.json', only: ['Bush'] })).value[0].status, 'updated')
})

test('clear errors', async () => {
  const error = async (route, body, status, pattern) => {
    const response = await post(route, body)
    assert.equal(response.status, status)
    assert.match((await response.json()).error, pattern)
  }
  await error('/model', { species: 'Hydrangea' }, 400, /Close matches: .*Bigleaf Hydrangea/)
  await error('/model', { species: 'English Oak', changes: { height: 5000 } }, 400, /Invalid height. Allowed: 1 to/)
  await error('/model', { species: 'English Oak', changes: { nonsense: 1 } }, 400, /nonsense/)
  await error('/model', { species: 'English Oak', format: 'exe' }, 400, /format must be/)
  await error('/model', {}, 400, /either species or recipe/)
  await error('/preview', { ...bush, width: 1e9 }, 400, /width/)
  await error('/nothing', {}, 404, /Unknown route/)
})

test('other websites cannot use the server', async () => {
  assert.equal((await post('/recipe', bush, { Origin: 'https://example.com' })).status, 403)
  assert.equal((await post('/mcp', {}, { Origin: 'http://localhost.example.com' })).status, 403)
  assert.equal((await post('/recipe', bush, { 'Content-Type': 'text/plain' })).status, 415)
  const { port } = new URL(url)
  const status = await new Promise((resolve, reject) =>
    request({ host: '127.0.0.1', port, headers: { Host: 'example.com' } }, (r) => resolve(r.resume().statusCode))
      .on('error', reject)
      .end(),
  )
  assert.equal(status, 403)
})

test('an agent compares, exports and saves over MCP', async () => {
  const { value: list, image } = await call('compare_variants', {
    ...bush,
    width: 900,
    same_scale: true,
    variants: [{ label: 'base' }, { label: 'wild', species: 'Big Sagebrush' }, { label: 'light', changes: { branches: 5 } }],
  })
  isPng(Buffer.from(image.data, 'base64'))
  assert.deepEqual(list.map((p) => p.species), ['Bigleaf Hydrangea', 'Big Sagebrush', 'Bigleaf Hydrangea'])
  assert.ok(list[2].triangles < list[0].triangles)

  const { value: recipe } = await call('save_recipe', { ...bush, path: 'bush.json' })
  const { value: model } = await call('export_model', { recipe: recipe.file, path: 'bush.glb' })
  assert.equal(model.triangles, list[0].triangles)
  assert.equal(inspectGlb(await readFile(model.file)).triangles, model.triangles)
  await assert.rejects(call('export_model', { ...bush, path: 'bush.glb' }), /already exists/)

  await call('export_model', { species: 'English Oak', seed: 32462, path: 'oak.glb' })
  const { value: compared } = await call('inspect_glb', { path: 'bush.glb', compare_to: 'oak.glb' })
  assert.equal(compared.texturesComparedTo.bark, 'identical')
})

test('MCP over standard input and output', async () => {
  const stdio = new Client({ name: 'test', version: '1' })
  await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [index, '--stdio'] }))
  assert.equal((await stdio.listTools()).tools.length, 9)
  await stdio.close()
})
