import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { call, png } from './client.js'

test('search, load and helpful name errors', async () => {
  const { assets } = await call('search_plants', { search: 'hydrangea' })
  assert.ok(assets.some((a) => a.name === 'Bigleaf Hydrangea'))
  await assert.rejects(call('load_plant', { name: 'Hydrangea' }), /Close matches: .*Hydrangea/)
  const oak = await call('load_plant', { name: 'English Oak', seed: 144510 })
  assert.equal(oak.seed, 144510)
  assert.ok(oak.triangles > 100)
  await call('save_recipe', { path: 'oak.json' })
  await call('export_model', { path: 'oak.glb' })
})

test('edits apply, and bad values fail without changing the plant', async () => {
  assert.equal((await call('edit_plant', { changes: { height: 6 } })).height, 6)
  await assert.rejects(call('edit_plant', { changes: { height: 5000 } }), /height/i)
  await assert.rejects(call('edit_plant', { changes: { nonsense: 1 } }), /nonsense/)
  assert.equal((await call('get_recipe')).height, 6)
})

test('a shrub dressed as the oak, compared and exported', async () => {
  await call('load_plant', { name: 'Bigleaf Hydrangea', seed: 32462 })
  const bush = await call('dress_as', { recipe_path: 'oak.json' })
  assert.equal(bush.species, 'Bigleaf Hydrangea')
  const before = await call('get_recipe')
  assert.equal(before.leafSource, 'English Oak')
  const cheap = { ringRes: 0.25, curveRes: 0.25, leafSize: 0.6, density: 0.9, branches: 11, forks: 4 }
  const result = await call('compare_variants', {
    variants: [
      { label: 'as is', changes: {} },
      { label: 'cheap', changes: cheap },
      { label: 'sagebrush', changes: { ...cheap, species: 'Big Sagebrush' } },
      { label: 'too tall', changes: { height: 9999 } },
    ],
  })
  await png('compare.png', result)
  assert.ok(result.list[1].triangles < result.list[0].triangles)
  assert.ok(result.list[3].adjusted.height, 'clamped height is reported')
  assert.deepEqual(await call('get_recipe'), before, 'the open plant is restored')

  const edited = await call('edit_plant', { changes: { ...cheap, seed: 144510 } })
  await png('preview.png', await call('preview'))
  const model = await call('export_model', { path: 'bush.glb' })
  assert.equal(model.triangles, edited.triangles)
  assert.equal((await readFile(model.file)).length, model.bytes)
  await assert.rejects(call('export_model', { path: 'bush.glb' }), /already exists/)
  const { texturesComparedTo } = await call('inspect_glb', { path: 'bush.glb', compare_to: 'oak.glb' })
  assert.equal(texturesComparedTo.bark, 'identical')
})

