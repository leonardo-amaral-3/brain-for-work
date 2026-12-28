*Português: [pack.pt-BR.md](pack.pt-BR.md)*

# Domain pack

The Brain core knows nothing about your business. A **pack** is a folder with a `pack.json`, data
only, that teaches the core your domain's vocabulary: search synonyms, a glossary and examples for the tool
descriptions. A pack carries no code and no permission.

A pack for a fictional shop is in `packs/exemplo-comercio/pack.json`.

## Format (`schemaVersion` 1)

Required keys: `schemaVersion` (integer `1`), `id` (`^[a-z0-9][a-z0-9-]{1,40}$`) and `version`
(`^\d+\.\d+\.\d+$`). The others are optional, and **an unknown key is an error**:

| Key | What it is |
|---|---|
| `nome`, `produto` | free text; `produto` goes into the tool descriptions |
| `glossario` | list of `{termo, definicao}` |
| `sinonimos` | `{word: [synonyms]}`, used only in the OR pass of the search |
| `exemplos` | `buscaPalavraChave`, `buscaPergunta`, `repos` (list), `card`, `arquivo` |
| `politica` | accepted and ignored: it belongs to the `gm` pipeline, which reads the same file |

Every string is non-empty.

## Merge rules

Layers, from least to most specific: product default, pack, workspace.

- `produto` and `exemplos`: the last layer that defines it wins (`exemplos`, field by field).
- `sinonimos`: union by key, normalized (no accents, lowercase).
- A `escrita`, `permissoes` or any other key outside the table is an error
  (`chave não permitida em pack: <key>`). `escrita` and `dados` come only from `brain.config.json`.

## CLI

```
node plugins/brain/hooks/brain-resolvedor.cjs validar-pack <folder-or-file>
node plugins/brain/hooks/brain-resolvedor.cjs mostrar [--cwd <dir>] [--mcp <brain.config.json>] [--json]
```

`validar-pack` runs the schema: exit `0` if valid, `1` with one error per line.

## Declaring a pack

1. Copy `packs/exemplo-comercio/` to a folder of your own and edit the `pack.json`.
2. Run `node plugins/brain/hooks/brain-resolvedor.cjs validar-pack <your-folder>` until it exits `0`.
3. Point at the pack in **two** places, read by different processes:
   - `brain.config.json` (the MCP server): `"pack": "packs/exemplo-comercio"`
   - `brain-workspaces.json` (optional, for other tools), in the workspace entry:
     `"pack": "packs/exemplo-comercio"`

   The value accepts a folder or a file, with `${VAR}` (`HOME`, `CLAUDE_HOME`, `BRAIN_ROOT`).
4. `node plugins/brain/hooks/brain-resolvedor.cjs mostrar --mcp <brain.config.json> --cwd <workspace>`
   shows the result.

Note: one MCP process serves **all** the workspaces of its config, so the MCP's pack applies to all of
them; the pack in `brain-workspaces.json` is read by other tools (such as `gm`) and by `mostrar`; it does not change the search. When they differ,
`mostrar --mcp` prints `aviso: pack do MCP (<a>) difere do pack do workspace <name> (<b>)`.

The example files (`brain.config.example.json` and `templates/brain-workspaces.example.json`) carry
no `pack` on purpose: a path that does not exist would break a fresh install that copies them.
