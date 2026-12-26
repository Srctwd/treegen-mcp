import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { buildList } from './list.js'
import { readGlb, readRecipe, save, target } from './files.js'
import { installList } from './godot.js'
import { compareTextures, inspectGlb } from './glb.js'
import * as plants from './plants.js'

const instructions = `Design procedural trees, bushes and other plants and export them as game assets.
Every call describes the whole plant: a species or a recipe, then optional seed, dress_as and changes. The
same description always gives the same plant. Usual order: search_plants, compare_variants, export_model, save_recipe.
- species decides how a plant grows. For a bush, start from a shrub, not from a shrunken tree.
- dress_as gives the plant another one's leaves, bark and colours. Use it to match an existing tree.
- Useful form settings: height (metres), radius, branches, forks, spread, start, density, leafSize.
- Set max_triangles and the settings are found for you. By hand: branchCards "single" (leaf clusters as cards)
  saves the most, then lower ringRes, curveRes, branches and forks, and raise density or leafSize to fill gaps.
- A project may keep an asset list, a JSON file of every plant it uses. Add plants there and run build_assets,
  or install_in_godot when the list is inside a Godot project.
- widthCap and heightCap flatten leaves against a box. Avoid them unless a clipped hedge is wanted.
- Look at the pictures. Settings alone do not show whether a plant is sparse or boxy.`

const settings = z.record(z.string(), z.any())
const plant = {
  species: z.string().optional().describe('Exact library name from search_plants, such as "English Oak"'),
  recipe: z
    .union([z.string(), settings])
    .optional()
    .describe('Instead of species: path of a TreeGen .json recipe, or the recipe itself'),
  seed: z.number().int().min(0).max(999999).optional(),
  dress_as: z
    .union([z.string(), settings])
    .optional()
    .describe('Copy the leaves, bark and colours of this species, .json recipe path or recipe'),
  keep_flowers: z.boolean().optional().describe('Keep flowers and fruit when dress_as is used'),
  changes: settings.optional().describe('Settings to change, for example {"height": 2, "branches": 11}. See list_controls'),
  max_triangles: z.number().int().min(1).optional().describe('Simplify the plant to fit. Settings given in changes are kept'),
  mesh_profile: z.enum(['full', 'game', 'mobile']).optional().describe('Mesh detail. Default: the recipe\'s own, or game'),
}
const angle = z.number().min(-360).max(360).default(0).describe('Turn the camera around the plant, in degrees')

// Agents may name recipe files; plain HTTP requests may not.
async function open({ recipe, dress_as, ...request }) {
  return {
    ...request,
    ...(recipe && { recipe: typeof recipe === 'string' ? await readRecipe(recipe) : recipe }),
    ...(dress_as && {
      dress_as: typeof dress_as === 'string' && /\.json$/i.test(dress_as) ? await readRecipe(dress_as) : dress_as,
    }),
  }
}
const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 1) }] })
const picture = (png, value) => ({
  content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, ...text(value).content],
})

export function createMcp(version) {
  const server = new McpServer({ name: 'treegen', version }, { instructions })
  const tool = (name, description, inputSchema, run, writes = false) =>
    server.registerTool(
      name,
      { description, inputSchema, annotations: { readOnlyHint: !writes, destructiveHint: writes, openWorldHint: false } },
      run,
    )

  tool(
    'search_plants',
    'Search the library of over 2,000 plants by common name, botanical name, habitat or tag.',
    {
      search: z.string().max(120).optional(),
      kind: z.string().optional().describe('For example tree, shrub, bush, fern, grass, flower, rock'),
      limit: z.number().int().min(1).max(30).default(15),
      offset: z.number().int().min(0).default(0),
    },
    async (args) => text(await plants.search(args)),
  )

  tool(
    'list_controls',
    'List the settings that changes accepts for a plant, with their limits, choices and variants.',
    { ...plant, filter: z.string().optional().describe('Only settings whose name contains this') },
    async ({ filter = '', ...request }) => {
      const controls = Object.entries(await plants.controls(await open(request)))
      return text(Object.fromEntries(controls.filter(([key]) => key.toLowerCase().includes(filter.toLowerCase()))))
    },
  )

  tool(
    'preview',
    'Take a picture of a plant, with its triangle count and size in metres.',
    { ...plant, width: z.number().int().min(100).max(1600).default(700), angle },
    async ({ width, angle, ...request }) => {
      const { png, info } = await plants.preview(await open(request), { width, angle })
      return picture(png, info)
    },
  )

  tool(
    'compare_variants',
    'Show up to nine versions of a plant side by side in one numbered picture, with triangle counts and sizes. Each variant is laid over the base plant, and its changes are added to the base changes.',
    {
      ...plant,
      variants: z.array(z.object({ label: z.string().max(60).optional(), ...plant })).min(1).max(9),
      width: z.number().int().min(300).max(2400).default(1500),
      angle,
      same_scale: z.boolean().default(false).describe('Draw all at one scale to compare sizes, instead of filling each picture'),
    },
    async ({ variants, width, angle, same_scale, ...base }) => {
      const result = await plants.compare(await open(base), await Promise.all(variants.map(open)), {
        width, angle, same_scale,
      })
      return picture(result.png, result.plants)
    },
  )

  tool(
    'export_model',
    'Export a plant to a file. GLB suits most engines. For glb, also reports size and texture hashes.',
    {
      ...plant,
      path: z.string().describe('Output file. Relative paths start at TREEGEN_OUTPUT_DIR or the working folder'),
      format: z.enum(Object.keys(plants.formats)).default('glb'),
      textures: z.boolean().default(true).describe('false leaves the images out of a glb, for a game that shares materials'),
      overwrite: z.boolean().default(false),
    },
    async ({ path, format, textures, overwrite, ...request }) => {
      const output = await target(path, plants.formats[format][0], overwrite)
      const { data, info } = await plants.exportModel(await open(request), format, { textures })
      const file = await save(output, data)
      return text({ file, ...info, ...(format === 'glb' ? inspectGlb(data) : { bytes: data.length }) })
    },
    true,
  )

  tool(
    'save_recipe',
    'Save a plant as a full .json recipe, which also opens on the TreeGen website.',
    { ...plant, path: z.string(), overwrite: z.boolean().default(false) },
    async ({ path, overwrite, ...request }) => {
      const output = await target(path, '.json', overwrite)
      const { project, ...notes } = await plants.resolve(await open(request))
      const file = await save(output, JSON.stringify(project, null, 2) + '\n')
      return text({ file, species: project.species, ...notes })
    },
    true,
  )

  tool(
    'build_assets',
    'Build the plants in an asset list and write each file that changed. The list is JSON: {"assets": {"OakBush": {"file": "bushes/oak.glb", "textures": false, "plant": {"species": "...", ...}}}}. Paths in it start at its own folder.',
    {
      path: z.string().describe('The list, a .json file'),
      only: z.array(z.string()).optional().describe('Names to build. Default: all'),
    },
    async ({ path, only }) => text(await buildList(path, only)),
    true,
  )

  tool(
    'install_in_godot',
    'Build the plants in an asset list that is inside a Godot 4 project, and install them: writes each .glb, makes <Name>.tscn if there is none, links shared materials, imports, then loads every scene in Godot to check it. An entry with "materials": "english_oak" and "textures": false uses english_oak_bark.tres, english_oak_leaf.tres and so on, which are made from the plant when missing. Only share a set between plants with the same look. The list may say where they are: "godot": {"materials": "res://materials", "textures": "res://textures"}. Needs Godot on PATH or in GODOT.',
    {
      path: z.string().describe('The list, a .json file inside the Godot project'),
      only: z.array(z.string()).optional().describe('Names to install. Default: all'),
    },
    async ({ path, only }) => text(await installList(path, only)),
    true,
  )

  tool(
    'inspect_glb',
    'Report triangles, size and textures of a GLB. With compare_to, tells which base colour textures are byte-identical, so that two models can share a material.',
    { path: z.string(), compare_to: z.string().optional() },
    async ({ path, compare_to }) => {
      const info = inspectGlb(await readGlb(path))
      if (compare_to) info.texturesComparedTo = compareTextures(info, inspectGlb(await readGlb(compare_to)))
      return text(info)
    },
  )
  return server
}
