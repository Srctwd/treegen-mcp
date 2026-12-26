# Guide for agents

treegen-mcp makes 3D plants on request. It runs TreeGen's generator in Node.js (no browser) and offers it over HTTP, MCP and a build command. [README.md](README.md) lists every request and field. This file is about how to work.

## Making plants

If you have the `treegen` MCP tools, use them. Otherwise run `npm start` and send HTTP requests, or use the build command. In a Godot project, use `install_in_godot` on its asset list: it also handles materials and importing. If the project has its own install script, use that instead.

1. **Pick the species for the shape** with `search_plants`. For a bush, start from a shrub, never from a shrunken tree.
2. **Match the look** with `dress_as`: a species name, or the recipe `.json` of a plant the project already has.
3. **Set `max_triangles`** to the project's budget. Only put settings in `changes` that you really want fixed, because the budget search will not touch them.
4. **Compare** with `compare_variants`: a few species, seeds or budgets in one picture. Use `same_scale` to judge size.
5. **Look at the picture** before you export. Check for bare branches, holes, a boxy outline and long flat spikes. Numbers do not show these.
6. **Export** with `export_model`, or better, add the plant to the asset list and run `build_assets`. Then it can be rebuilt.
7. **Check it in the game** when you can. The pictures here have simple light and are only a guide.

Example:

```json
{ "species": "Bigleaf Hydrangea", "dress_as": "English Oak", "seed": 7, "max_triangles": 1800 }
```

### What to know

- The same description always gives the same plant and the same bytes. Nothing is remembered between requests, so send the whole description each time.
- Order of the steps: species or recipe, `seed`, `dress_as`, `changes`, `max_triangles`.
- Library plants draw every leaf by default (an English Oak is about 39,000 triangles). `max_triangles`, or `branchCards: "single"`, fixes that.
- `textures: false` is for games that share materials. Plants can share them when they have the same `dress_as` look. The leaf image has slots that the mesh points at, so another species' leaf material will look wrong, and nothing reports it.
- `widthCap` and `heightCap` press leaves flat against a box. Avoid them.
- `height` is a growth setting. The real size is `size` in the result. Some leaves can hang below ground, which counts in `size`.
- Rocks work too, but cannot be simplified with `max_triangles`.
- Not available: forests, impostors, LOD bundles, wind previews.

## Changing the code

```sh
npm install
npm test        # under a minute; run it before every commit
```

| File | Job |
| --- | --- |
| `src/plants.js` | The centre: turns a description into a recipe, a mesh, a file or a picture |
| `src/recipe.js` | `dress_as`: which settings are form and which are look |
| `src/budget.js` | The `max_triangles` search |
| `src/render.js` | Draws the pictures |
| `src/glb.js` | Reads GLB files and removes their textures |
| `src/list.js` | Asset lists |
| `src/godot.js`, `src/godot.gd` | Installs an asset list in the Godot project around it |
| `src/http.js`, `src/mcp.js`, `src/index.js` | HTTP routes, MCP tools, command line |
| `src/files.js` | Reading and writing files for agents |
| `src/dom.js`, `src/png.js` | Stand-ins for the few browser features TreeGen's exporters use |
| `vendor/treegen.js` | TreeGen itself, generated |

- **Never edit `vendor/`.** `npm run vendor` rebuilds it. To move to a newer TreeGen, change the commit in `scripts/vendor.sh` and run that. If the first server test then fails, the meshes changed: every plant in every project may look different, so tell the user before you update the test's hash.
- **A new description field** goes in `resolve` in `src/plants.js`, in `plant` in `src/mcp.js` and in the README table. HTTP passes fields straight through.
- **HTTP requests must not read or write files by path.** Only MCP tools and the build command may. Keep the checks on `Host`, `Origin` and `Content-Type` in `src/http.js`: they stop websites from using the server.
- **With `--stdio`, standard output belongs to MCP.** Log with `console.error`.
- `vendor/treegen.js` has very long lines. Cut the output when you print errors or search it.
- **Nothing about one computer or one game in the code.** Paths come from the asset list, `project.godot`, `PATH` or `GODOT`.
- Keep dependencies few. There is no native code, so it installs anywhere.
