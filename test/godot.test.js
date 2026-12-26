// Installs a plant in an empty Godot project. Needs Godot on PATH or in GODOT.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installList } from '../src/godot.js'

const skip = spawnSync(process.env.GODOT || 'godot', ['--version']).status !== 0 && 'Godot not found'
const entry = {
  file: '../nature/oak-bush.glb',
  materials: 'english_oak',
  textures: false,
  plant: {
    species: 'Bigleaf Hydrangea', dress_as: 'English Oak', seed: 7,
    changes: { branchCards: 'single', branches: 7, forks: 2, resolution: 256 },
  },
}
async function project(assets) {
  const root = await mkdtemp(join(tmpdir(), 'treegen-godot-'))
  await mkdir(join(root, 'plants'))
  await writeFile(join(root, 'project.godot'), 'config_version=5\n')
  const list = join(root, 'plants/plants.json')
  await writeFile(list, JSON.stringify({ godot: { materials: 'res://nature/materials', texture_import: { 'process/size_limit': 64 } }, assets }))
  return { root, list }
}

test('installs a plant with shared materials, and changes nothing the second time', { skip }, async () => {
  const { root, list } = await project({ OakBush: entry })
  const [first] = await installList(list)
  assert.equal(first.error, undefined)
  assert.equal(first.scene, 'res://nature/OakBush.tscn')
  assert.equal(first.new_materials.length, 2)
  const files = ['OakBush.tscn', 'oak-bush.glb', 'oak-bush.glb.import', 'materials/english_oak_leaf.tres']
  const read = () => Promise.all(files.map((file) => readFile(join(root, 'nature', file), 'utf8')))
  const before = await read()
  assert.match(before[2], /res:\/\/nature\/materials\/english_oak_leaf\.tres/)
  const texture = await readFile(join(root, 'nature/materials/english_oak_leaf.png.import'), 'utf8')
  assert.match(texture, /^process\/size_limit=64$/m)
  assert.match(texture, /^mipmaps\/generate=true$/m)
  const [again] = await installList(list)
  assert.deepEqual([again.error, again.status, again.new_scene], [undefined, 'unchanged', undefined])
  assert.deepEqual(await read(), before)
})

test('refuses bad entries before building', { skip }, async () => {
  const { list } = await project({
    Out: { ...entry, file: '../../out.glb' },
    'a/b': entry,
    Shared: { ...entry, textures: undefined },
    Bare: { ...entry, materials: undefined },
  })
  const errors = Object.fromEntries((await installList(list)).map(({ name, error }) => [name, error]))
  assert.match(errors.Out, /outside the Godot project/)
  assert.match(errors['a/b'], /letters/)
  assert.match(errors.Shared, /"textures": false/)
  assert.match(errors.Bare, /needs "materials"/)
})

test('says when there is no project or no Godot', async () => {
  const { root, list } = await project({ OakBush: entry })
  const before = process.env.GODOT
  process.env.GODOT = join(root, 'missing')
  try {
    await assert.rejects(installList(list), /Cannot run .*set GODOT/)
  } finally {
    if (before === undefined) delete process.env.GODOT
    else process.env.GODOT = before
  }
  const loose = join(await mkdtemp(join(tmpdir(), 'treegen-')), 'plants.json')
  await writeFile(loose, JSON.stringify({ assets: {} }))
  await assert.rejects(installList(loose), /No project\.godot/)
})
