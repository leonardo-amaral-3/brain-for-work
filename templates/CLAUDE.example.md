# Workspace <nome>

> Modelo do `CLAUDE.md` de um workspace que usa o brain.
> Copie para a raiz do workspace (a pasta que contem `claude/` e os repos) e preencha.

## Regra 1: o cérebro vem antes da exploração

Existe um MCP local chamado `brain` que indexa **todo** o contexto deste produto — specs de
planning (PRD/tech-spec/tasks), docs, diário de sessões, notas de memória, mapas de arquitetura,
cards e PRs do GitHub e o código-fonte dos repos.

**Antes de abrir arquivo na mão, rodar Grep/Glob ou lançar agente de exploração para entender
finalidade, histórico ou localização de algo no produto, consulte o cérebro.** As tools são:

- `mcp__brain__search_context` — busca unificada. É o ponto de partida quase sempre.
- `mcp__brain__read_doc` — lê o documento (ou uma seção) que a busca apontou.
- `mcp__brain__vizinhanca` — o que está ligado a um card, PR, feature ou arquivo. Use **antes de
  mexer em algo** para saber o que aquilo puxa junto.
- `mcp__brain__lembrar` — grava uma decisão no cofre e no grafo. Ver Regra 2.
- `mcp__brain__feature_timeline` — em que pé está uma feature e o que já foi decidido nela.
- `mcp__brain__list_features` — o que já existe, antes de propor algo novo.
- `mcp__brain__recent_activity` — briefing de início de sessão.

Se essas tools aparecerem como *deferred* (só o nome, sem schema), carregue os schemas com
`ToolSearch("select:mcp__brain__search_context,mcp__brain__read_doc")`.

Como buscar bem:

- A busca é **híbrida** (palavra-chave + semântica): tanto `<termo tecnico do dominio>` quanto
  `por que isso acontece duas vezes?` funcionam. Keyword é mais precisa quando você sabe o termo.
- Se a primeira busca vier fraca, **reformule** antes de desistir e cair no Grep — o vocabulário
  do domínio é específico (liste aqui os termos do seu: <termo>, <termo>, <termo>).
- Filtre por `source`: `mapa` (arquitetura de um repo), `code`, `github` (cards/PRs),
  `planning` (specs), `git` (mensagens de commit), `diario`, `decisao`, `memoria`.

Grep e agentes de exploração continuam válidos — só não como **primeiro** movimento.

## Regra 2: registre a decisão na hora

Quando algo for decidido durante a sessão, chame `mcp__brain__lembrar` **naquele momento** —
registre o que foi decidido, **por quê**, e o que foi descartado. Não espere o fim da sessão: se ela
morrer antes, o porquê se perde, e o porquê é a única parte que ninguém reconstrói lendo o diff.

## Onde ficam as coisas

- `<repo>/` — descreva cada repo em uma linha.
- `brain-for-work/packages/brain-mcp/` — o servidor MCP acima (ou aponte para onde ele foi instalado).
  `npm run eval` mede a qualidade da busca (com o seu golden em `BRAIN_GOLDEN`; o repo público traz só o
  do exemplo, `npm run eval:exemplo`), `npm run uso` mostra se ele está sendo usado.
- `claude/brain-for-work-privado/` — o que não pode morar num repo público: specs (`planning/`), golden
  set e casos de smoke.
- `claude/diario/`, `claude/mapas/`, `claude/decisoes/` — cofre Obsidian: sessões, mapas de
  arquitetura e decisões registradas com `lembrar`.
