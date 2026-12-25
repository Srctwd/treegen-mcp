# treegen-mcp

An [MCP](https://modelcontextprotocol.io) server that lets AI agents design trees, bushes and other plants, look at them, and export them as game-ready models.

It runs [TreeGen Studio (ProcThreeTree)](https://github.com/SamG-Coder/ProcThreeTree) by SamG-Coder in a hidden browser on your computer. All the plant generation is TreeGen's work. This project only connects it to agents and is not affiliated with it.

## Install

You need Node.js 20 or later and Chrome, Chromium or Edge.

```sh
git clone git@github.com:Srctwd/treegen-mcp.git
cd treegen-mcp
npm install
```

Add it to Claude Code:

```sh
claude mcp add --scope user treegen -- node /path/to/treegen-mcp/src/index.js
```

Or to any other MCP client:

```json
{
  "mcpServers": {
    "treegen": { "command": "node", "args": ["/path/to/treegen-mcp/src/index.js"] }
  }
}
```

The first call downloads TreeGen Studio 2.26.0 (about 50 MB) and keeps it in `~/.cache/treegen-mcp`. After that it works offline.

## Try it

> Make a bush that matches the oak in `english-oak.json`. Start from a real shrub, keep it under 2,000 triangles, show me a few options, then export the best one as `oak-bush.glb`.

## Tools

One plant is open at a time.

| Tool | What it does |
| --- | --- |
| `search_plants` | Search the library of over 2,000 plants |
| `load_plant` | Open a library plant by name |
| `load_recipe` / `save_recipe` | Open or save TreeGen `.json` recipes, which also work on the TreeGen website |
| `get_recipe` | Read every setting of the open plant |
| `list_controls` | List the settings that can be changed, with their limits |
| `edit_plant` | Change settings |
| `dress_as` | Give the plant another one's leaves, bark and colours, keeping its shape |
| `preview` | Take a picture |
| `compare_variants` | Show up to nine sets of changes in one picture, with triangle counts |
| `export_model` | Export GLB, glTF, FBX, OBJ, USDZ, PLY, STL, engine packs, textures and more |
| `inspect_glb` | Report a GLB's triangles, size and textures, and whether two models can share textures |
| `studio_call` | Use TreeGen's own tools for growth, wind, shaders, impostors, forests and undo |

## Tips

- **Pick the species for the shape.** A shrub dressed as an oak makes a better bush than an oak shrunk to 2 m.
- **`branchCards: "single"`** draws leaf clusters as flat cards and saves the most triangles.
- **Then lower** `branches`, `forks`, `ringRes` and `curveRes`, and raise `density` or `leafSize` to fill the gaps.
- **Avoid `widthCap` and `heightCap`** unless you want a clipped hedge.

## Settings

All are optional environment variables.

| Variable | Use |
| --- | --- |
| `TREEGEN_OUTPUT_DIR` | Where relative paths start. Default: the folder the server runs in |
| `TREEGEN_BROWSER` | Path to a Chromium-based browser, if none is found |
| `TREEGEN_CACHE` | Where the TreeGen download is kept |
| `TREEGEN_HTML` | Your own TreeGen build (`dist/TreeGen.html`) to use instead of the pinned one |

## Safety

- The TreeGen build is pinned to one commit and checked against a SHA-256 hash.
- The page can't reach the internet. It is served from a random port on `127.0.0.1`.
- Files are only replaced when the agent passes `overwrite: true`, and a path must have the right extension for its format. Otherwise an agent can write anywhere your user account can.

## Tests

```sh
npm test           # quick checks, no browser
npm run test:e2e   # the whole server in a real browser, about 40 seconds
```

## Licence

MIT. TreeGen Studio is also MIT licensed, copyright SamG-Coder and contributors. It is downloaded, not included here.
