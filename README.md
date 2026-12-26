# treegen-mcp

A small local server that makes procedural trees, bushes and other plants. Send it a request and get back a game-ready model or a picture. Scripts use plain HTTP, and AI agents use [MCP](https://modelcontextprotocol.io).

The plants come from [TreeGen (ProcThreeTree)](https://github.com/SamG-Coder/ProcThreeTree) by SamG-Coder. This project runs TreeGen's generator directly in Node.js, so it needs **no browser** and no internet connection. It is not affiliated with TreeGen.

## Start

You need Node.js 22.2 or later.

```sh
git clone git@github.com:Srctwd/treegen-mcp.git
cd treegen-mcp
npm install
npm start          # http://127.0.0.1:8765, or: npm start -- --port 9000
```

## Use it from Python

```python
import requests

bush = {
    "species": "Bigleaf Hydrangea",   # how it grows
    "dress_as": "English Oak",        # what it looks like
    "seed": 32462,
    "changes": {"branchCards": "single", "leafSize": 0.6, "density": 0.9, "branches": 11, "forks": 4},
}

r = requests.post("http://127.0.0.1:8765/model", json={**bush, "format": "glb"})
r.raise_for_status()
open("bush.glb", "wb").write(r.content)
print(r.headers["X-Plant"])           # triangles, size in metres
```

[examples/bush.py](examples/bush.py) also saves a picture.

## Describing a plant

Every request describes the whole plant, and the same description always gives the same plant.

| Field | Meaning |
| --- | --- |
| `species` | A library plant by exact name. Decides how it grows |
| `recipe` | Instead of `species`: a TreeGen recipe, the JSON its website saves |
| `seed` | 0 to 999999. A different plant of the same kind |
| `dress_as` | A species or recipe to copy leaves, bark and colours from |
| `keep_flowers` | Keep flowers and fruit when `dress_as` is used |
| `changes` | Any TreeGen settings, such as `height`, `branches`, `density` or `leafSize` |
| `max_triangles` | Simplify the plant until it fits. Settings given in `changes` are kept |
| `mesh_profile` | `full`, `game` (default) or `mobile` |

## Requests

| Request | Returns |
| --- | --- |
| `GET /plants?search=oak&kind=tree&limit=10` | Matching library plants |
| `POST /recipe` | The full recipe |
| `POST /controls` | The settings `changes` accepts, with their limits |
| `POST /model` + `format`, `textures` | The model: `glb`, `gltf`, `fbx`, `obj`, `usdz`, `ply` or `stl`. `textures: false` leaves the images out of a `glb` |
| `POST /preview` + `width`, `angle` | A PNG |
| `POST /compare` + `variants`, `same_scale`, `width`, `angle` | One PNG with up to nine numbered versions |

`variants` is a list of plant descriptions, each laid over the main one. Files come with an `X-Plant` header: JSON with triangle counts and sizes. Errors are JSON: `{"error": "Invalid height. Allowed: 1 to 100 (number)"}`.

## Keep a list of assets

Put every plant a project uses in one JSON file. Paths start at the file's own folder.

```json
{
  "assets": {
    "OakBush": {
      "file": "models/oak-bush.glb",
      "textures": false,
      "plant": { "species": "Bigleaf Hydrangea", "dress_as": "recipes/oak.json", "seed": 7, "max_triangles": 1800 }
    }
  }
}
```

```sh
node src/index.js build plants.json            # all of them
node src/index.js build plants.json OakBush    # only this one
```

It needs no running server. Files whose content did not change are left alone, and other fields in the list are ignored, so a project can keep its own notes there.

## Put plants in a Godot project

Keep the asset list anywhere inside a Godot 4 project, then:

```sh
node /path/to/treegen-mcp/src/index.js godot plants.json            # all of them
node /path/to/treegen-mcp/src/index.js godot plants.json OakBush    # only this one
```

For each plant it writes the `.glb`, makes `OakBush.tscn` beside it if there is none, imports it, and loads the scene in Godot to check its triangles and textures. It finds `project.godot` by itself and runs `godot` from your `PATH`, or the file named in the `GODOT` environment variable. Needs Godot 4.3 or later; tested with 4.6.

Plants with the same look can share materials instead of each carrying its own textures:

```json
{
  "godot": { "materials": "res://nature/materials", "textures": "res://nature/textures" },
  "assets": {
    "OakBush": {
      "file": "../nature/oak-bush.glb",
      "materials": "english_oak",
      "textures": false,
      "plant": { "species": "Bigleaf Hydrangea", "dress_as": "English Oak", "seed": 7, "max_triangles": 1800 }
    }
  }
}
```

This uses `english_oak_bark.tres`, `english_oak_leaf.tres` and so on, and makes those that are missing from the plant's colour textures. Existing materials and scenes are never replaced. `godot` is optional: materials go to `res://materials` and textures beside them.

To import new textures in your project's own way, name the settings as Godot's `.import` files do: `"godot": { "texture_import": { "process/size_limit": 256, "compress/mode": 2 } }`. It only applies to textures made in that run. Mipmaps are on unless you turn them off.

## Use it from an AI agent

With the server running:

```sh
claude mcp add --transport http --scope user treegen http://127.0.0.1:8765/mcp
```

Or let the agent's program start it when needed, with no server to keep running:

```sh
claude mcp add --scope user treegen -- node /path/to/treegen-mcp/src/index.js --stdio
```

The tools are `search_plants`, `list_controls`, `preview`, `compare_variants`, `export_model`, `save_recipe`, `build_assets`, `install_in_godot` and `inspect_glb`. Then ask, for example:

> Make a bush that matches the oak in `english-oak.json`. Start from a real shrub, keep it under 2,000 triangles, show me a few options, then export the best one as `oak-bush.glb`.

Relative paths start at `TREEGEN_OUTPUT_DIR`, or the folder the server runs in.

## Tips

- **Pick the species for the shape.** A shrub dressed as an oak makes a better bush than an oak shrunk to 2 m.
- **Set `max_triangles`** and let the server find the settings. To do it by hand:
- **`branchCards: "single"`** draws leaf clusters as flat cards and saves the most triangles.
- **Then lower** `branches`, `forks`, `ringRes` and `curveRes`, and raise `density` or `leafSize` to fill the gaps.
- **Avoid `widthCap` and `heightCap`** unless you want a clipped hedge.

## Good to know

- Models are the same as those TreeGen's website exports. Pictures are drawn by a simple built-in renderer, so their light and colours differ from the website's.
- Forests, impostors, LOD bundles and wind previews need a graphics card and are not included.
- The server only accepts connections from your own computer, and refuses requests made by websites. Agents can write files anywhere your account can, but replace one only when they pass `overwrite: true` or build an asset list that names it. Installing in Godot also runs that project's editor plugins, as opening it would.

## Development

AI agents working with this project should read [AGENTS.md](AGENTS.md).

```sh
npm test           # under a minute
npm run vendor     # rebuild vendor/treegen.js from the pinned TreeGen commit
```

## Licence

MIT. `vendor/treegen.js` contains TreeGen, three.js, fflate and fbx-exporter-three, all MIT licensed: see [vendor/LICENSES](vendor/LICENSES).
