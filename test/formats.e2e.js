import assert from 'node:assert/strict'
import { test } from 'node:test'
import { call } from './client.js'

test('dress_as by species leaves the shape alone', async () => {
  const before = await call('load_plant', { name: 'Big Sagebrush', seed: 7 })
  const dressed = await call('dress_as', { species: 'English Oak' })
  assert.deepEqual([dressed.species, dressed.seed, dressed.height], [before.species, 7, before.height])
})

test('recipes round-trip, and bad ones are refused', async () => {
  const saved = await call('save_recipe', { path: 'a.json' })
  const loaded = await call('load_recipe', { path: saved.file })
  assert.equal(loaded.adjusted, undefined)
  await assert.rejects(call('load_recipe', { recipe: { species: 'Not A Plant' } }), /Unknown model/)
})

test('studio tools and other formats', async () => {
  const { list } = await call('studio_call')
  assert.ok(list.some((t) => t.name === 'treegen_growth'))
  await call('studio_call', { name: 'treegen_history', args: { action: 'undo' } })
  const files = {
    gltf: 'b.gltf', fbx: 'b.fbx', objFile: 'b.obj', obj: 'b.zip', usdz: 'b.usdz', ply: 'b.ply', stl: 'b.stl',
    engine: 'b.treegen', nanite: 'n.treegen', maps: 'maps.zip', atlas: 'atlas.zip', bundle: 'lods.zip', snap: 'b.png',
  }
  for (const [format, path] of Object.entries(files))
    assert.ok((await call('export_model', { format, path })).bytes > 1000, format)
})
