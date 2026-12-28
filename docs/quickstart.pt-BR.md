*English: [quickstart.md](quickstart.md)*

# Quickstart

De um clone novo até uma resposta do cérebro, usando a loja fictícia de `examples/loja-exemplo`
(specs, decisões, cards, PRs, um mapa e código TypeScript; nenhum dado real). Leva alguns minutos; a
primeira execução baixa o modelo de embeddings.

Requisitos: Node 22 ou mais novo, `git` e o [Claude Code](https://claude.com/claude-code). O `gh` só é
preciso para sincronizar seus próprios cards e PRs.

## 1. Clonar e instalar

```sh
git clone https://github.com/leonardo-amaral-3/brain-for-work.git ~/brain-for-work
cd ~/brain-for-work
./install.sh            # Windows PowerShell: .\install.ps1
```

O instalador compila o servidor MCP, copia os hooks para `~/.claude`, liga os hooks no
`~/.claude/settings.json` (guardando um `.bak`), registra o MCP `brain` e cria os dois arquivos de
config locais. É idempotente. `./install.sh --dry-run` mostra o que faria.

## 2. Indexar o exemplo

```sh
export EXEMPLO="$PWD/examples/loja-exemplo"
export BRAIN_CONFIG="$EXEMPLO/brain.config.json"
export BRAIN_DB="$PWD/packages/brain-mcp/data/exemplo.db"
node packages/brain-mcp/dist/brain.js index --full --embed --grafo
node packages/brain-mcp/dist/brain.js doctor
```

O `doctor` sai `0` quando nada está quebrado e imprime avisos para o que só está faltando.

## 3. Perguntar

Abra o Claude Code com as mesmas variáveis, para o servidor MCP ler o índice do exemplo:

```sh
claude
```

> Por que o cancelamento de um pedido exige revisão?

O primeiro resultado é a decisão `examples/loja-exemplo/decisoes/2026-11-05-cancelamento-de-pedido-exige-revisao.md`:
o que foi decidido, por quê e o que foi descartado. É esse o ponto: o motivo mora ao lado do código, e
uma busca o encontra.

Sem o Claude, `npm run eval:exemplo` (dentro de `packages/brain-mcp`) faz o mesmo: indexa o exemplo num
banco temporário, roda o golden set público e confere que essa pergunta põe a decisão no rank 1.

## 4. Apontar para os seus arquivos

Troque a config por uma que liste as suas pastas (veja [configuração](configuration.pt-BR.md)), desfaça as
três variáveis acima e rode `brain index` de novo. A versão de colar de uma vez dos passos 1 a 4 está no
[README](../README.pt-BR.md#install-in-one-step-paste-this-into-claude-code).

## Conferir a instalação do zero

`node scripts/prova-instalacao.mjs` repete este quickstart numa pasta temporária, com `HOME` temporário,
um `claude` de mentira e sem rede, e só sai `0` se a decisão do exemplo voltar no rank 1. Nunca toca o
seu `~/.claude` de verdade.

## Vindo da 0.4

Esta versão é só memória. Antes de instalá-la por cima de uma 0.4:

- **O plugin `gm` e as skills dele saíram deste marketplace.** Se você os usa, fique na tag 0.4 ou desinstale o plugin
  (`/plugin uninstall gm`); não há substituto aqui. O instalador não apaga as skills que já estão em `~/.claude`.
- **Dois hooks antigos seguem ligados, em três entradas, até você tirá-los.** O instalador só acrescenta ao `settings.json`. O `falas.js`
  (`UserPromptSubmit`) continua gravando o texto inteiro de cada prompt em `~/.claude/esteira/falas.jsonl`, e o
  `portao-pr.js` (`PreToolUse`) pode recusar o `gh pr create` e o `gh pr merge` quando as skills do `gm` saírem. Se você não usa mais o `gm`,
  apague as três entradas (o `portao-pr.js` tem duas) do `~/.claude/settings.json`, depois `falas.js`, `portao-pr.js` e `config-efetiva.cjs` de
  `~/.claude/hooks`, e o `falas.jsonl` se não quiser guardá-lo. Se ainda usa o `gm`, deixe: agora são daquele projeto.
- **A tool `criterio` acabou.** Skill que ainda a chama para de funcionar: atualize ou remova antes. Os critérios gravados
  não são apagados: ficam na tabela `criterio_eventos` do `data/brain.db`, que nada daqui lê mais. Exporte-os antes de
  apagar ou refazer esse arquivo.
- **Config sem `escrita` agora quer dizer "nunca comenta no GitHub".** Antes, queria dizer "comenta nos repos indexados".
  Para manter os comentários, liste os repos em `escrita.comentarioNoCard` (veja [configuração](configuration.pt-BR.md)).
