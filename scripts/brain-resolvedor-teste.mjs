#!/usr/bin/env node
// Testa plugins/brain/hooks/brain-resolvedor.cjs (o resolvedor da config efetiva) sem rede, sem `gh` e sem `claude`.
// Uso: node scripts/brain-resolvedor-teste.mjs
// Sai 0 se tudo passa, 1 se algum caso falha (vermelho: a PR não abre), 2 se o ambiente não deixa medir.
// Modo privado (só na máquina do mantenedor): `--pack <pasta do pack> --referencia <pasta congelada>`
// confere a equivalência com o pack (R1.5a e R1.5b); sem eles, só o modo público, que depende
// apenas do módulo e dos fixtures do repo.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const caminhoModulo = join(raiz, "plugins", "brain", "hooks", "brain-resolvedor.cjs");
const require = createRequire(import.meta.url);
let M;
try {
  M = require(caminhoModulo);
} catch (e) {
  console.error(`não consegui carregar ${caminhoModulo}: ${e.message}`);
  process.exit(2);
}

let falhas = 0;
function afirmar(ok, msg) {
  console.log(`  ${ok ? "ok  " : "FALHA"} ${msg}`);
  if (!ok) falhas++;
}
const igual = (a, b) => JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));
function canonico(v) {
  if (Array.isArray(v)) return v.map(canonico);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonico(v[k])]));
  return v;
}
const lanca = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};

const tmp = mkdtempSync(join(tmpdir(), "brain-resolvedor-teste-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
const gravar = (nome, conteudo) => {
  const p = join(tmp, nome);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo, null, 2));
  return p;
};
// O ambiente do filho nunca herda a config viva da máquina.
const ambienteLimpo = (extra = {}) => {
  const env = { ...process.env };
  delete env.BRAIN_WORKSPACES;
  delete env.CLAUDE_CONFIG_DIR;
  return { ...env, ...extra };
};
const cli = (args, extraEnv = {}) =>
  spawnSync("node", [caminhoModulo, ...args], { encoding: "utf8", env: ambienteLimpo(extraEnv) });

const exemplo = JSON.parse(readFileSync(join(raiz, "packs", "exemplo-comercio", "pack.json"), "utf8"));
const copia = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------------------------------------
console.log("validarPack: o exemplo é válido e cada regra recusada tem a sua mensagem");
{
  afirmar(igual(M.validarPack(exemplo), []), "packs/exemplo-comercio/pack.json é válido");
  const erros = (mut) => {
    const p = copia(exemplo);
    mut(p);
    return M.validarPack(p);
  };
  const tem = (lista, trecho) => lista.some((e) => e.includes(trecho));

  afirmar(tem(erros((p) => (p.schemaVersion = 2)), "schemaVersion"), "schemaVersion ≠ 1 → erro");
  afirmar(tem(erros((p) => delete p.schemaVersion), "schemaVersion"), "sem schemaVersion → erro");
  afirmar(tem(erros((p) => (p.id = "Maiuscula")), "id fora do formato"), "id fora do formato → erro");
  afirmar(tem(erros((p) => (p.id = "a")), "id fora do formato"), "id curto demais → erro");
  afirmar(tem(erros((p) => (p.version = "1.0")), "version fora do formato"), "version fora do formato → erro");
  afirmar(tem(erros((p) => (p.escrita = { comentarioNoCard: ["a/b"] })), "chave não permitida em pack: escrita"), "chave `escrita` → erro");
  afirmar(tem(erros((p) => (p.permissoes = {})), "chave não permitida em pack: permissoes"), "chave desconhecida → erro");
  afirmar(tem(erros((p) => (p.nome = "")), "nome"), "string vazia → erro");
  afirmar(tem(erros((p) => (p.sinonimos = { a: "b" })), "sinonimos.a"), "sinonimos com valor que não é lista → erro");
  afirmar(tem(erros((p) => (p.sinonimos = { a: [1] })), "sinonimos.a[0]"), "sinonimos com item que não é texto → erro");
  afirmar(tem(erros((p) => (p.exemplos.repos = "loja-api")), "exemplos.repos"), "exemplos.repos tem de ser lista");
  afirmar(tem(erros((p) => (p.exemplos.card = 214)), "exemplos.card"), "exemplos.card tem de ser texto");
  afirmar(igual(erros((p) => (p.politica = { qualquer: 1 })), []), "`politica` é de outra ferramenta: aceita e ignorada");
  afirmar(M.validarPack([]).length === 1 && M.validarPack(null).length === 1, "pack que não é objeto → um erro");
}

// ------------------------------------------------------------------------------------------
console.log("sinônimos, exemplos e glossário: união e precedência");
{
  const arq = gravar("m/brain.config.json", {
    vars: {},
    produto: "Meu Produto",
    sinonimos: { Pedido: ["ENTREGA"], novo: ["Ação"], spec: ["esp"] },
    exemplos: { card: "7" },
    roots: [],
    git: { repos: [] },
    pack: join(raiz, "packs", "exemplo-comercio"),
  });
  const { efetiva: e } = M.resolverMcp({ arquivo: arq, builtins: { HOME: "/h", CLAUDE_HOME: "/h/.claude", BRAIN_ROOT: "/b" } });
  afirmar(e.produto === "Meu Produto" && e.origem.produto === "workspace", "produto: o workspace vence o pack");
  afirmar(igual(e.sinonimos.pedido, ["ordem", "compra", "entrega"]), "sinônimos: união por chave normalizada, valores únicos na ordem de chegada");
  afirmar(igual(e.sinonimos.novo, ["acao"]), "sinônimos: valor normalizado (sem acento, minúsculo)");
  afirmar(igual(e.sinonimos.spec, ["especificacao", "tech-spec", "esp"]), "sinônimos: o padrão entra");
  afirmar(e.exemplos.card === "7" && e.exemplos.arquivo === "estornoParcial.ts" && e.origem["exemplos.card"] === "workspace" && e.origem["exemplos.arquivo"] === "pack", "exemplos: campo a campo, a última camada vence");
  afirmar(igual(e.glossario.map((g) => g.termo), ["estorno"]) && e.pack.id === "exemplo-comercio" && e.pack.version === "1.0.0", "glossário e identidade do pack");
}

// ------------------------------------------------------------------------------------------
console.log("resolverMcp: config legada (sem chave nova) devolve o `bruto` de hoje (R1.4)");
{
  const fixture = join(raiz, "scripts", "fixtures", "config-legado", "brain.config.json");
  const { bruto, efetiva } = M.resolverMcp({
    arquivo: fixture,
    builtins: { HOME: "/home/teste", CLAUDE_HOME: "/home/teste/.claude", BRAIN_ROOT: "/brain-raiz" },
  });
  // Gerado uma vez com o `loadConfig` do `dist/` de origin/dev (c538920), HOME=/home/teste,
  // CLAUDE_CONFIG_DIR=/home/teste/.claude, a raiz do pacote trocada por /brain-raiz.
  const ESPERADO = {
    "_comentario": [
      "Copie para brain.config.json e ajuste. Caminhos aceitam ${VAR}:",
      "  ${HOME}         -> pasta do usuario",
      "  ${CLAUDE_HOME}  -> ~/.claude (ou $CLAUDE_CONFIG_DIR)",
      "  ${BRAIN_ROOT}   -> a pasta deste brain-mcp",
      "  qualquer chave do bloco vars abaixo, e qualquer variavel de ambiente",
      "Caminho absoluto tambem funciona; a variavel so evita reescrever o arquivo em cada maquina.",
      "",
      "produto   -> citado na descricao das tools, para o modelo saber de que indice se trata.",
      "sinonimos -> termos do SEU dominio, somados aos embutidos em src/search.ts. Entram so na",
      "             passada OR da busca: e o que faz a pergunta alcancar o jeito que o documento",
      "             foi escrito. No AND destruiriam a precisao."
    ],
    "vars": {
      "WS": "${HOME}/meu-workspace"
    },
    "produto": "Meu Produto (o que ele faz em 3 palavras)",
    "sinonimos": {
      "nfe": [
        "nota",
        "fiscal"
      ],
      "conciliacao": [
        "conciliar",
        "conciliado"
      ]
    },
    "roots": [
      {
        "path": "/home/teste/meu-workspace/planning",
        "source": "planning",
        "repo": "meu-repo",
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/meu-repo/planning",
        "source": "planning",
        "repo": "meu-repo",
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/meu-repo/docs",
        "source": "docs",
        "repo": "meu-repo",
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/meu-repo",
        "source": "docs",
        "repo": "meu-repo",
        "recursive": false
      },
      {
        "path": "/home/teste/meu-workspace/claude/diario",
        "source": "diario",
        "repo": null,
        "excludeFiles": [
          "index.md"
        ],
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/claude/decisoes",
        "source": "decisao",
        "repo": null,
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/claude/mapas",
        "source": "mapa",
        "repo": null,
        "recursive": true
      },
      {
        "path": "/home/teste/.claude/projects/C--Users-voce-meu-workspace/memory",
        "source": "memoria",
        "repo": null,
        "excludeFiles": [
          "MEMORY.md"
        ],
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/notas",
        "source": "notas",
        "repo": null,
        "recursive": true
      },
      {
        "path": "/home/teste/meu-workspace/meu-repo",
        "source": "code",
        "repo": "meu-repo",
        "kind": "code",
        "recursive": true
      },
      {
        "path": "/brain-raiz/data/github/docs",
        "source": "github",
        "repo": null,
        "recursive": true
      },
      {
        "path": "/brain-raiz/data/git/docs",
        "source": "git",
        "repo": null,
        "recursive": true
      }
    ],
    "github": {
      "repos": [
        "minha-org/meu-repo"
      ],
      "syncIntervalMin": 30,
      "commentsSinceDays": 180,
      "maxItems": 2000
    },
    "codeExtensions": [
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".py",
      ".sql",
      ".prisma",
      ".zmodel",
      ".sh",
      ".ps1",
      ".yml",
      ".yaml",
      ".toml"
    ],
    "excludeDirs": [
      "node_modules",
      ".git",
      "cdk.out",
      "dist",
      "coverage",
      ".obsidian",
      ".pytest_cache",
      "__pycache__",
      ".venv",
      "build",
      ".next",
      ".serverless",
      ".turbo",
      "out",
      ".worktrees",
      ".agents",
      ".claude"
    ],
    "excludeFiles": [],
    "maxCodeFileBytes": 400000,
    "git": {
      "repos": [
        {
          "path": "/home/teste/meu-workspace/meu-repo",
          "repo": "meu-repo"
        }
      ],
      "desde": "24 months ago",
      "maximo": 4000
    }
  };
  afirmar(igual(bruto, ESPERADO), "bruto = loadConfig de origin/dev para o fixture legado");
  afirmar(efetiva.pack === null && efetiva.escrita === null && efetiva.dados === null, "sem pack, sem escrita, sem dados");
  afirmar(efetiva.produto === ESPERADO.produto && igual(efetiva.sinonimos.nfe, ["nota", "fiscal"]), "produto e sinônimos do config entram na efetiva");
  afirmar(efetiva.exemplos.card === "123", "sem exemplos no config: o vocabulário genérico");
  afirmar(efetiva.schemaVersion === 1, "schemaVersion da efetiva é 1");
}

// ------------------------------------------------------------------------------------------
console.log("resolverMcp: erros de config e de pack");
{
  const base = { roots: [], git: { repos: [] } };
  const b = { HOME: "/h", CLAUDE_HOME: "/h/.claude", BRAIN_ROOT: "/b" };
  const e1 = lanca(() => M.resolverMcp({ arquivo: join(tmp, "nao-existe.json"), builtins: b }));
  afirmar(e1 && e1.codigo === "config-ilegivel", "arquivo ausente → config-ilegivel");
  const e2 = lanca(() => M.resolverMcp({ arquivo: gravar("c2.json", "{ nao é json"), builtins: b }));
  afirmar(e2 && e2.codigo === "config-ilegivel", "JSON quebrado → config-ilegivel");
  const e3 = lanca(() => M.resolverMcp({ arquivo: gravar("c3.json", { ...base, roots: [{ path: "${NAO_DEFINIDA_XYZ}/a", source: "docs", repo: null }] }), builtins: b }));
  afirmar(e3 && e3.codigo === "var-indefinida" && e3.message.includes("NAO_DEFINIDA_XYZ"), "variável indefinida → var-indefinida");
  const e4 = lanca(() => M.resolverMcp({ arquivo: gravar("c4.json", { ...base, roots: [{ path: "${WS-1}/a", source: "docs", repo: null }] }), builtins: b }));
  afirmar(e4 && e4.codigo === "var-malformada", "variável malformada → var-malformada");
  const e5 = lanca(() => M.resolverMcp({ arquivo: gravar("c5.json", { ...base, pack: join(tmp, "nao-existe") }), builtins: b }));
  afirmar(e5 && e5.codigo === "pack-ilegivel", "pack ausente → pack-ilegivel");
  const e6 = lanca(() => M.resolverMcp({ arquivo: gravar("c6.json", { ...base, pack: gravar("p6/pack.json", { ...exemplo, escrita: {} }) }), builtins: b }));
  afirmar(e6 && e6.codigo === "pack-invalido" && e6.message.includes("escrita"), "pack com `escrita` → pack-invalido");

  const alheias = M.resolverMcp({ arquivo: gravar("c7.json", { ...base, preset: "qualquer" }), builtins: b }).efetiva;
  afirmar(!("preset" in alheias) && !("politica" in alheias), "`preset` no config é de outra ferramenta: aceito e ignorado");

  // escrita e dados só do config da máquina; o pack nunca os fornece.
  const m = M.resolverMcp({ arquivo: gravar("c10.json", { ...base, escrita: { comentarioNoCard: ["a/b"] }, dados: "${HOME}/dados" }), builtins: b }).efetiva;
  afirmar(igual(m.escrita, { comentarioNoCard: ["a/b"] }) && m.dados === "/h/dados", "escrita e dados vêm do config da máquina (dados expandido)");
  // pack declarado por pasta ou por arquivo, com ${VAR} do bloco vars
  const viaVar = M.resolverMcp({ arquivo: gravar("c11.json", { ...base, vars: { PK: join(raiz, "packs") }, pack: "${PK}/exemplo-comercio/pack.json" }), builtins: b }).efetiva;
  afirmar(viaVar.pack && viaVar.pack.caminho.endsWith("pack.json"), "pack aceita arquivo e ${VAR} do bloco vars");
}

// ------------------------------------------------------------------------------------------
console.log("expandir: estrito lança, não estrito esvazia");
{
  afirmar(M.expandir("${A}/x", { A: "C:\\p" }, { estrito: true }) === "C:/p/x", "estrito: barras normalizadas");
  afirmar(lanca(() => M.expandir("${QQ_NAO_EXISTE}", {}, { estrito: true })).codigo === "var-indefinida", "estrito: indefinida lança");
  afirmar(lanca(() => M.expandir("${a-b}", {}, { estrito: true })).codigo === "var-malformada", "estrito: malformada lança");
  afirmar(M.expandir("${QQ_NAO_EXISTE}/x", {}) === "/x", "não estrito: ausente vira vazio");
  afirmar(M.expandir("${a-b}", {}) === "${a-b}", "não estrito: malformada passa reto (como o hook de hoje)");
  process.env.QQ_TESTE_ENV = "do-ambiente";
  afirmar(M.expandir("${QQ_TESTE_ENV}", {}) === "do-ambiente" && M.expandir("${QQ_TESTE_ENV}", { QQ_TESTE_ENV: "da-tabela" }) === "da-tabela", "ambiente serve, a tabela vence");
  delete process.env.QQ_TESTE_ENV;
}

// ------------------------------------------------------------------------------------------
console.log("workspaceDoCwd: fronteira de pasta (R1.7) e workspaces legados");
{
  const arq = gravar("ws/brain-workspaces.json", {
    db: "/tmp/x/brain.db",
    workspaces: [
      { nome: "trabalho", prefixo: "/ws/pessoal-x", exceto: ["a"] },
      { nome: "pessoal", prefixo: "/ws/Pessoal/", repos: ["b"] },
    ],
  });
  const nome = (cwd) => (M.workspaceDoCwd(cwd, { arquivo: arq }) || {}).nome ?? null;
  afirmar(nome("/ws/pessoal") === "pessoal", "~/pessoal casa ~/pessoal");
  afirmar(nome("/ws/pessoal/x") === "pessoal", "~/pessoal casa ~/pessoal/x");
  afirmar(nome("/ws/pessoal-y") === null, "~/pessoal NÃO casa ~/pessoal-y");
  afirmar(nome("/ws/pessoal-x/a") === "trabalho", "o prefixo mais longo só casa o próprio");
  afirmar(nome("C:\\ws\\PESSOAL\\z") === null && nome("\\ws\\pessoal\\z") === "pessoal", "barra invertida e caixa são normalizadas");
  afirmar(M.workspaceDoCwd("/ws/pessoal", { arquivo: arq }).db === "/tmp/x/brain.db", "o db vem junto");
  afirmar(M.lerWorkspaces({ arquivo: join(tmp, "nao-existe.json") }) === null, "sem arquivo → null, sem lançar");
  afirmar(M.lerWorkspaces({ arquivo: gravar("ws/ruim.json", "{{") }) === null, "arquivo ilegível → null");
  afirmar(M.lerWorkspaces({ arquivo: gravar("ws/vazio.json", { workspaces: [] }) }) === null, "sem workspaces → null");
  process.env.BRAIN_WORKSPACES = arq;
  afirmar(M.lerWorkspaces().workspaces.length === 2, "sem `arquivo`, vale BRAIN_WORKSPACES");
  delete process.env.BRAIN_WORKSPACES;
}

// ------------------------------------------------------------------------------------------
console.log("CLI: códigos 0/1/2, avisos e `mostrar`");
{
  const semWs = join(tmp, "nao-existe-ws.json");
  const wsExemplo = gravar("cli/ws-exemplo.json", {
    db: "${HOME}/brain.db",
    workspaces: [{ nome: "loja", prefixo: "/lj", pack: join(raiz, "packs", "exemplo-comercio") }],
  });
  let r = cli(["validar-pack", join(raiz, "packs", "exemplo-comercio")]);
  afirmar(r.status === 0 && r.stderr === "", "validar-pack do exemplo (pasta) → 0");
  r = cli(["validar-pack", join(raiz, "packs", "exemplo-comercio", "pack.json")]);
  afirmar(r.status === 0, "validar-pack do exemplo (arquivo) → 0");

  const ruim = gravar("cli/ruim/pack.json", { ...exemplo, id: "X", escrita: {} });
  r = cli(["validar-pack", ruim]);
  afirmar(r.status === 1 && r.stderr.includes("id fora do formato") && r.stderr.includes("chave não permitida em pack: escrita"), "pack inválido → 1, um erro por linha no stderr");
  r = cli(["validar-pack", join(tmp, "nada")]);
  afirmar(r.status === 1 && r.stderr.includes("ilegível"), "pack ausente → 1");
  r = cli(["validar-pack"]);
  afirmar(r.status === 2 && r.stderr.includes("uso:"), "validar-pack sem caminho → 2, com uso");
  r = cli(["nao-existe"]);
  afirmar(r.status === 2, "comando desconhecido → 2");
  r = cli([]);
  afirmar(r.status === 2, "sem comando → 2");
  r = cli(["mostrar", "--cwd"]);
  afirmar(r.status === 2, "opção sem valor → 2");
  r = cli(["mostrar", "--xyz"]);
  afirmar(cli(["politica"]).status === 2 && cli(["painel"]).status === 2, "os comandos da esteira não existem mais aqui → 2");
  afirmar(r.status === 2, "opção desconhecida → 2");

  // mostrar
  const cfgMcp = gravar("cli/mcp/brain.config.json", {
    vars: { SEGREDO_PATH: "${BRAIN_TESTE_SEGREDO}" },
    produto: "Teste",
    roots: [{ path: "${HOME}/meu/decisoes", source: "decisao", repo: null }],
    git: { repos: [] },
    escrita: { comentarioNoCard: ["org/repo"] },
  });
  r = cli(["mostrar", "--cwd", "/lj/api", "--mcp", cfgMcp], { BRAIN_WORKSPACES: wsExemplo, BRAIN_TESTE_SEGREDO: "valor-secreto-123" });
  afirmar(r.status === 0, "mostrar → 0");
  afirmar(r.stdout.includes("pack: exemplo-comercio@1.0.0 (") && r.stdout.includes("pack.json)"), "mostrar: o pack com id@version e caminho");
  afirmar(r.stdout.includes("db: ") && r.stdout.includes("brain.db"), "mostrar: o banco");
  afirmar(r.stdout.includes("decisoes: ") && r.stdout.includes("/meu/decisoes"), "mostrar: a pasta de decisões (primeira raiz decisao)");
  afirmar(r.stdout.includes("org/repo"), "mostrar: o alvo de escrita externa");
  afirmar(/produto: .*\[origem: (pack|workspace|padrao)\]/.test(r.stdout), "mostrar: cada valor com a camada de origem");
  afirmar(!r.stdout.includes("valor-secreto-123") && !r.stderr.includes("valor-secreto-123"), "mostrar: nunca imprime o valor de BRAIN_TESTE_SEGREDO (R1.8)");
  afirmar(r.stdout.includes("aviso: pack do MCP (sem pack) difere do pack do workspace loja (exemplo-comercio@1.0.0)"), "mostrar: aviso quando o pack do MCP difere do do workspace");

  const cfgMcpComPack = gravar("cli/mcp2/brain.config.json", { roots: [], git: { repos: [] }, pack: join(raiz, "packs", "exemplo-comercio") });
  r = cli(["mostrar", "--cwd", "/lj/api", "--mcp", cfgMcpComPack], { BRAIN_WORKSPACES: wsExemplo });
  afirmar(r.status === 0 && !r.stdout.includes("aviso:"), "mostrar: packs iguais → sem aviso");
  r = cli(["mostrar", "--cwd", "/fora", "--mcp", cfgMcp], { BRAIN_WORKSPACES: wsExemplo, BRAIN_TESTE_SEGREDO: "valor-secreto-123" });
  afirmar(r.status === 0 && !r.stdout.includes("aviso:"), "mostrar: cwd fora de todo workspace → sem aviso");
  r = cli(["mostrar", "--cwd", "/lj/api", "--json"], { BRAIN_WORKSPACES: wsExemplo, BRAIN_TESTE_SEGREDO: "valor-secreto-123" });
  afirmar(r.status === 0 && JSON.parse(r.stdout).workspace.pack.id === "exemplo-comercio" && !r.stdout.includes("valor-secreto-123"), "mostrar --json → JSON válido, sem segredo");
  r = cli(["mostrar", "--cwd", "/lj", "--mcp", gravar("cli/mcp3/brain.config.json", { roots: [{ path: "${QQ_NAO_EXISTE}/a", source: "docs", repo: null }], git: { repos: [] } })], { BRAIN_WORKSPACES: wsExemplo });
  afirmar(r.status === 1 && r.stderr.includes("QQ_NAO_EXISTE"), "mostrar com config inválido → 1");
  r = cli(["mostrar", "--cwd", "/lj"], { BRAIN_WORKSPACES: semWs });
  afirmar(r.status === 0 && r.stdout.includes("workspace: nenhum"), "mostrar sem arquivo de workspaces → o padrão");
}

// ------------------------------------------------------------------------------------------
console.log("fachada hooks/brain-config.js: com o .cjs, sem o .cjs (cai no legado) e a API de sempre");
{
  const copiar = (comResolvedor) => {
    const d = mkdtempSync(join(tmp, "fachada-"));
    writeFileSync(join(d, "brain-config.js"), readFileSync(join(raiz, "plugins", "brain", "hooks", "brain-config.js")));
    if (comResolvedor) writeFileSync(join(d, "brain-resolvedor.cjs"), readFileSync(caminhoModulo));
    return join(d, "brain-config.js");
  };
  const arq = gravar("fachada/ws.json", {
    db: "${HOME}/x/brain.db",
    workspaces: [
      { nome: "trabalho", prefixo: "${HOME}/trabalho", exceto: ["a"] },
      { nome: "pessoal", prefixo: "${HOME}/pessoal", repos: ["b"], pack: "${HOME}/qualquer/pack/que/nao/existe" },
    ],
  });
  const sonda = (fachada, cwd) => {
    const codigo = `const c=require(${JSON.stringify(fachada)});
      const ws=c.doCwd(process.argv[1]);
      console.log(JSON.stringify({nome:ws&&ws.nome,db:ws&&ws.db,prefixo:ws&&ws.prefixo,
        exp:c.expandir("${"$"}{HOME}/a/${"$"}{NAO_EXISTE_QQ}"),barras:c.barras(["C:","x","y"].join(String.fromCharCode(92))),
        carregar:Object.keys(c.carregar()||{}),exports:Object.keys(c).sort()}))`;
    const r = spawnSync("node", ["-e", codigo, cwd], { encoding: "utf8", env: ambienteLimpo({ BRAIN_WORKSPACES: arq, HOME: "/home/teste" }) });
    return r.status === 0 ? JSON.parse(r.stdout) : { erro: r.stderr };
  };
  const com = copiar(true);
  const sem = copiar(false);
  for (const cwd of ["/home/teste/trabalho/x", "/home/teste/pessoal", "/home/teste/pessoal/y/z", "/fora"]) {
    afirmar(igual(sonda(com, cwd), sonda(sem, cwd)), `com e sem o .cjs: o mesmo doCwd para ${cwd}`);
  }
  const a = sonda(com, "/home/teste/pessoal/y");
  afirmar(a.nome === "pessoal" && a.db === "/home/teste/x/brain.db", "doCwd devolve o workspace com o db junto (pack declarado passa sem ser lido)");
  afirmar(igual(a.exports, ["ARQUIVO", "barras", "carregar", "doCwd", "expandir"]), "a fachada exporta os mesmos nomes de sempre");
  afirmar(a.exp === "/home/teste/a/" && a.barras === "C:/x/y", "expandir não estrito e barras como antes");
  afirmar(igual(a.carregar, ["db", "workspaces"]), "carregar devolve {db, workspaces}");
  // a única diferença sabida entre as duas: a fronteira de pasta (R1.7) só existe com o resolvedor.
  afirmar(sonda(com, "/home/teste/pessoal-x").nome === null, "com o resolvedor: ~/pessoal-x não casa ~/pessoal (R1.7)");
  afirmar(sonda(sem, "/home/teste/pessoal-x").nome === "pessoal", "legado: mantém o casamento por prefixo de antes (sem fronteira)");
  const fachadaSemArquivo = spawnSync("node", ["-e", `console.log(JSON.stringify(require(${JSON.stringify(com)}).carregar()))`], { encoding: "utf8", env: ambienteLimpo({ BRAIN_WORKSPACES: join(tmp, "nao-existe.json") }) });
  afirmar(fachadaSemArquivo.status === 0 && fachadaSemArquivo.stdout.trim() === "null", "sem arquivo de workspaces: carregar → null, sem lançar");
}

console.log("cópias de hooks para pasta temporária e listas do sync levam o brain-resolvedor.cjs");
{
  const le = (...p) => readFileSync(join(raiz, ...p), "utf8");
  for (const f of ["injecao.mjs", "jev.mjs", "telemetria.mjs"]) {
    afirmar(le("packages", "brain-mcp", "scripts", f).includes("brain-resolvedor.cjs"), `packages/brain-mcp/scripts/${f} copia o brain-resolvedor.cjs`);
  }
  // Desde a F4c do #113 a lista de hooks versionados mora em manifesto.json; os dois sync leem de lá.
  const manifesto = JSON.parse(le("manifesto.json"));
  afirmar(manifesto.hooks.includes("brain-resolvedor.cjs"), "manifesto.json: hooks inclui brain-resolvedor.cjs");
  afirmar(/manifesto\.json/.test(le("sync.sh")) && /manifesto\.json/.test(le("sync.ps1")), "sync.sh e sync.ps1 leem os hooks do manifesto.json");
}

// ------------------------------------------------------------------------------------------
console.log("as duas cópias do resolvedor (hooks do plugin e MCP) são idênticas");
{
  const outra = join(raiz, "packages", "brain-mcp", "src", "brain-resolvedor.cjs");
  afirmar(readFileSync(caminhoModulo).equals(readFileSync(outra)), "plugins/brain/hooks e packages/brain-mcp/src: byte a byte");
}

console.log(falhas === 0 ? "\ntudo certo" : `\n${falhas} falha(s)`);
process.exit(falhas === 0 ? 0 : 1);
