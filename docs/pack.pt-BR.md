*English: [pack.md](pack.md)*

# Pack de domínio

O núcleo do Brain não sabe nada do seu negócio. Um **pack** é uma pasta com um `pack.json`, só de
dados, que ensina ao núcleo o vocabulário do seu domínio: sinônimos de busca, glossário e exemplos das
descrições das tools. Pack não carrega código nem permissão.

O pack de exemplo, de uma loja fictícia, está em `packs/exemplo-comercio/pack.json`.

## Formato (`schemaVersion` 1)

Chaves obrigatórias: `schemaVersion` (inteiro `1`), `id` (`^[a-z0-9][a-z0-9-]{1,40}$`) e `version`
(`^\d+\.\d+\.\d+$`). As demais são opcionais, e **chave desconhecida é erro**:

| Chave | O que é |
|---|---|
| `nome`, `produto` | texto livre; `produto` entra nas descrições das tools |
| `glossario` | lista de `{termo, definicao}` |
| `sinonimos` | `{palavra: [sinônimos]}`, usado só na passada OR da busca |
| `exemplos` | `buscaPalavraChave`, `buscaPergunta`, `repos` (lista), `card`, `arquivo` |
| `politica` | aceita e ignorada: é da esteira `gm`, que lê o mesmo arquivo |

Toda string é não vazia.

## Regras de mescla

As camadas, da menos para a mais específica: padrão do produto, pack, workspace.

- `produto` e `exemplos`: a última camada que define vence (`exemplos`, campo a campo).
- `sinonimos`: união por chave, normalizada (sem acento, minúsculo).
- Chave `escrita`, `permissoes` ou qualquer outra fora da tabela → erro
  (`chave não permitida em pack: <chave>`). `escrita` e `dados` só vêm do `brain.config.json`.

## CLI

```
node plugins/brain/hooks/brain-resolvedor.cjs validar-pack <pasta-ou-arquivo>
node plugins/brain/hooks/brain-resolvedor.cjs mostrar [--cwd <dir>] [--mcp <brain.config.json>] [--json]
```

`validar-pack` roda o esquema: código `0` se válido, `1` com um erro por linha.

## Declarar um pack

1. Copie `packs/exemplo-comercio/` para uma pasta sua e ajuste o `pack.json`.
2. `node plugins/brain/hooks/brain-resolvedor.cjs validar-pack <sua-pasta>` até sair `0`.
3. Aponte o pack em **dois** lugares, que são lidos por processos diferentes:
   - `brain.config.json` (o MCP): `"pack": "packs/exemplo-comercio"`
   - `brain-workspaces.json` (opcional, para outras ferramentas), na entrada do workspace:
     `"pack": "packs/exemplo-comercio"`

   O valor aceita a pasta ou o arquivo, com `${VAR}` (`HOME`, `CLAUDE_HOME`, `BRAIN_ROOT`).
4. `node plugins/brain/hooks/brain-resolvedor.cjs mostrar --mcp <brain.config.json> --cwd <workspace>` confere o
   resultado.

Atenção: um processo MCP atende **todos** os workspaces da config dele, então o pack do MCP vale
para todos eles; já o pack do `brain-workspaces.json` é lido por outras ferramentas (como o `gm`) e pelo `mostrar`, e não muda a busca. Quando os dois
divergem, o `mostrar --mcp` imprime `aviso: pack do MCP (<a>) difere do pack do workspace <nome> (<b>)`.

Os arquivos de exemplo (`brain.config.example.json` e `templates/brain-workspaces.example.json`) não
trazem `pack` de propósito: um caminho que não existe derrubaria uma instalação nova, que os copia.
