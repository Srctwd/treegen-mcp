import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readRecipe, save, target } from '../src/files.js'
import { compareTextures, inspectGlb } from '../src/glb.js'
import { checkRecipe } from '../src/plants.js'
import { adjustments, dress } from '../src/recipe.js'

function glb(image) {
  const doc = {
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    accessors: [{ count: 4, min: [-1, 0, -2], max: [1, 3, 2] }, { count: 6 }],
    materials: [{ name: 'leaf', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 0 }],
    bufferViews: [{ byteOffset: 0, byteLength: image.length }],
  }
  let json = JSON.stringify(doc)
  json += ' '.repeat((4 - (json.length % 4)) % 4)
  const head = Buffer.alloc(20)
  head.write('glTF', 0, 'latin1')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(json.length, 12)
  return Buffer.concat([head, Buffer.from(json), Buffer.alloc(8), image])
}

test('a dressed plant keeps its form and takes the look', () => {
  const bush = { species: 'Hydrangea', seed: 1, height: 1.5, branches: 9, leaf: '#111111', shape: 'bloom', organ: 'native' }
  const oak = { species: 'English Oak', seed: 2, height: 10, branches: 16, leaf: '#375f41', shape: 'oak' }
  assert.deepEqual(dress(bush, oak), {
    species: 'Hydrangea', seed: 1, height: 1.5, branches: 9, leaf: '#375f41', shape: 'oak',
    leafSource: 'English Oak', barkSource: 'English Oak', organ: 'none',
  })
  assert.equal(dress(bush, oak, { keepFlowers: true }).organ, 'native')
})

test('adjustments report clamped and dropped settings, not colour case', () => {
  assert.deepEqual(adjustments({ height: 200, leaf: '#AABBCC', odd: 1 }, { height: 100, leaf: '#aabbcc' }), {
    height: { requested: 200, actual: 100 },
    odd: { requested: 1, actual: null },
  })
})

test('inspects a GLB and compares textures', () => {
  const a = inspectGlb(glb(Buffer.from('one')))
  assert.equal(a.triangles, 2)
  assert.deepEqual(a.trianglesByMaterial, { leaf: 2 })
  assert.deepEqual(a.size, { width: 2, height: 3, depth: 4 })
  assert.deepEqual(compareTextures(a, inspectGlb(glb(Buffer.from('one')))), { leaf: 'identical' })
  assert.deepEqual(compareTextures(a, inspectGlb(glb(Buffer.from('two')))), { leaf: 'different' })
  assert.throws(() => inspectGlb(Buffer.from('not a model, just some text')), /Not a GLB/)
})

test('never replaces a file unless asked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'treegen-'))
  const file = join(dir, 'new/bush.glb')
  await save(await target(file, '.glb', false), 'a')
  await assert.rejects(target(file, '.glb', false), /already exists/)
  await save(await target(file, '.glb', true), 'b')
  await assert.rejects(target(join(dir, 'x.sh'), '.glb', true), /must end in/)
})

test('refuses files that are not plant recipes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'treegen-'))
  await writeFile(join(dir, 'bad.json'), '{')
  await assert.rejects(readRecipe(join(dir, 'bad.json')), /not valid JSON/)
  assert.throws(() => checkRecipe({ height: 2 }), /species/)
  assert.throws(() => checkRecipe({ kind: 'treegen-forest', species: 'x' }), /Only plant/)
})
