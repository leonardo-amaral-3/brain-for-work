// Resolvedor da config do brain: um módulo só, em CommonJS e sem dependência, que o servidor MCP e os
// hooks chamam para obter a MESMA resposta.
//
// Por que CJS e por que duas cópias: é o único formato que os dois consumidores carregam sem build próprio
// (o MCP o recebe pelo `dist/`, os hooks por `~/.claude/hooks/`). As cópias são conferidas byte a byte pelo
// scripts/brain-resolvedor-teste.mjs.
//
// Camadas, da menos para a mais específica: padrão do produto → pack → brain.config.json.
// O pack é só dado (JSON): o vocabulário de um domínio. Ele nunca concede permissão — `escrita` e `dados`
// só vêm do `brain.config.json` da máquina, e pack com `escrita` é inválido.
// `politica` (no pack) e `preset`/`painel`/`qa`/`autores` (nos configs) são de outras ferramentas que leem os
// mesmos arquivos: o brain os aceita e ignora.
//
// CLI (só quando executado direto): `mostrar` e `validar-pack`. Códigos: 0 ok, 1 erro de config, 2 argumento
// inválido.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const SCHEMA_VERSION = 1;

const congelar = (o) => {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) congelar(v);
  }
  return o;
};

const PADRAO = congelar({
  produto: "deste workspace",
  sinonimos: { spec: ["especificacao", "tech-spec"] },
  exemplos: {
    buscaPalavraChave: "retry webhook",
    buscaPergunta: "por que o job roda duas vezes?",
    repos: ["api", "web"],
    card: "123",
    arquivo: "retryPolicy.ts",
  },
});

class ErroConfig extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.name = "ErroConfig";
    this.codigo = codigo;
  }
}

// ---------------------------------------------------------------------------------------------
// Utilidades de texto e de caminho
// ---------------------------------------------------------------------------------------------

/** NFD, sem acento, minúsculo: a mesma normalização da busca (search.ts). */
function normalizar(s) {
  return String(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

const BS = String.fromCharCode(92);
const barras = (p) => String(p == null ? "" : p).split(BS).join("/");

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

/**
 * `${VAR}` em caminho. Duas políticas, porque as duas existem hoje e uma não pode herdar o
 * defeito da outra:
 *  - estrito (servidor MCP): variável indefinida ou malformada LANÇA. Um caminho meio-expandido
 *    vira pasta literal na primeira escrita, e a tool que escreveu jura que gravou.
 *  - não estrito (hooks): variável ausente vira "". Hook que lança cala o briefing, e hook mudo
 *    é o pior modo de falhar.
 * `vars` tem precedência sobre o ambiente do processo.
 */
function expandir(valor, vars, { estrito = false } = {}) {
  const tabela = vars || {};
  const saida = String(valor).replace(/\$\{(\w+)\}/g, (_todo, nome) => {
    const v = tabela[nome] !== undefined ? tabela[nome] : process.env[nome];
    if (v === undefined) {
      if (estrito) throw new ErroConfig("var-indefinida", `variavel \${${nome}} nao definida (veja o bloco "vars")`);
      return "";
    }
    return barras(v);
  });
  // Sobrou um `${`? O nome não casou o \w+ (`${WS-1}`, `${ WS }`) e passaria reto.
  if (estrito && saida.includes("${")) {
    throw new ErroConfig(
      "var-malformada",
      `"${valor}" tem variavel malformada — use \${NOME} com letras, numeros ou _`
    );
  }
  return saida;
}

const ehObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ehTexto = (v) => typeof v === "string" && v.trim() !== "";
const unicos = (lista) => [...new Set(lista)];
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---------------------------------------------------------------------------------------------
// Esquema do pack (só dado)
// ---------------------------------------------------------------------------------------------

const RE_ID_PACK = /^[a-z0-9][a-z0-9-]{1,40}$/;
const RE_VERSAO = /^\d+\.\d+\.\d+$/;

const CHAVES_PACK = ["schemaVersion", "id", "version", "nome", "produto", "glossario", "sinonimos", "exemplos", "politica"];
const CHAVES_EXEMPLOS = ["buscaPalavraChave", "buscaPergunta", "repos", "card", "arquivo"];
/**
 * Valida o ESQUEMA de um pack. Devolve a lista de erros; vazia = válido.
 * Chave desconhecida é erro: um pack que "funciona" com uma chave ignorada é um pack que o autor acha que
 * concede algo (`escrita`, `permissoes`) e não concede. A exceção é `politica`, que é de outra ferramenta.
 */
function validarPack(obj) {
  const erros = [];
  if (!ehObjeto(obj)) return ["pack deve ser um objeto JSON"];

  const so = (o, permitidas, onde) => {
    for (const k of Object.keys(o)) if (!permitidas.includes(k)) erros.push(`chave não permitida em ${onde}: ${k}`);
  };
  const texto = (v, onde) => {
    if (!ehTexto(v)) erros.push(`${onde} deve ser um texto não vazio`);
  };
  const listaDeTextos = (v, onde) => {
    if (!Array.isArray(v)) return erros.push(`${onde} deve ser uma lista de textos`);
    v.forEach((x, i) => texto(x, `${onde}[${i}]`));
  };

  so(obj, CHAVES_PACK, "pack");

  if (obj.schemaVersion !== SCHEMA_VERSION) erros.push(`schemaVersion deve ser o inteiro ${SCHEMA_VERSION}`);
  if (typeof obj.id !== "string" || !RE_ID_PACK.test(obj.id)) erros.push(`id fora do formato ${RE_ID_PACK}`);
  if (typeof obj.version !== "string" || !RE_VERSAO.test(obj.version)) erros.push(`version fora do formato ${RE_VERSAO}`);

  if (obj.nome !== undefined) texto(obj.nome, "nome");
  if (obj.produto !== undefined) texto(obj.produto, "produto");

  if (obj.glossario !== undefined) {
    if (!Array.isArray(obj.glossario)) erros.push("glossario deve ser uma lista de {termo, definicao}");
    else
      obj.glossario.forEach((g, i) => {
        if (!ehObjeto(g)) return erros.push(`glossario[${i}] deve ser um objeto {termo, definicao}`);
        so(g, ["termo", "definicao"], `glossario[${i}]`);
        texto(g.termo, `glossario[${i}].termo`);
        texto(g.definicao, `glossario[${i}].definicao`);
      });
  }

  if (obj.sinonimos !== undefined) {
    if (!ehObjeto(obj.sinonimos)) erros.push("sinonimos deve ser um mapa termo → lista de textos");
    else
      for (const [k, v] of Object.entries(obj.sinonimos)) {
        if (!ehTexto(k)) erros.push("sinonimos tem uma chave vazia");
        listaDeTextos(v, `sinonimos.${k}`);
      }
  }

  if (obj.exemplos !== undefined) {
    if (!ehObjeto(obj.exemplos)) erros.push("exemplos deve ser um objeto");
    else {
      so(obj.exemplos, CHAVES_EXEMPLOS, "exemplos");
      for (const k of CHAVES_EXEMPLOS) {
        if (obj.exemplos[k] === undefined) continue;
        if (k === "repos") listaDeTextos(obj.exemplos[k], "exemplos.repos");
        else texto(obj.exemplos[k], `exemplos.${k}`);
      }
    }
  }

  return erros;
}

// ---------------------------------------------------------------------------------------------
// Mescla
// ---------------------------------------------------------------------------------------------

/** Sinônimos: união por chave normalizada, valores normalizados e únicos, na ordem de chegada. */
function unirSinonimos(destino, origem) {
  for (const [k, lista] of Object.entries(origem || {})) {
    const chave = normalizar(k);
    destino[chave] = unicos([...(destino[chave] || []), ...lista.map(normalizar)]);
  }
}

/**
 * Funde as camadas já lidas. `camadas` é uma lista de {nome, produto?, sinonimos?, exemplos?,
 * glossario?}.
 */
function fundir(camadas) {
  const origem = {};
  let produto;
  const sinonimos = {};
  const exemplos = {};
  const glossario = new Map();
  for (const c of camadas) {
    if (c.produto !== undefined) {
      produto = c.produto;
      origem.produto = c.nome;
    }
    if (c.sinonimos) {
      unirSinonimos(sinonimos, c.sinonimos);
      origem.sinonimos = c.nome;
    }
    for (const [k, v] of Object.entries(c.exemplos || {})) {
      exemplos[k] = Array.isArray(v) ? v.slice() : v;
      origem[`exemplos.${k}`] = c.nome;
    }
    for (const g of c.glossario || []) {
      glossario.set(normalizar(g.termo), g);
      origem.glossario = c.nome;
    }
  }
  return { produto, sinonimos, exemplos, glossario: [...glossario.values()], origem };
}

// ---------------------------------------------------------------------------------------------
// Pack
// ---------------------------------------------------------------------------------------------

/** Aceita a pasta do pack ou o arquivo. */
function caminhoDoPack(caminho) {
  try {
    if (fs.statSync(caminho).isDirectory()) return path.join(caminho, "pack.json");
  } catch {
    /* o erro de leitura sai em lerPack, com a mensagem certa */
  }
  return caminho;
}

/** Lê e valida o esquema. Lança ErroConfig (pack-ilegivel ou pack-invalido). */
function lerPack(caminho) {
  const arquivo = caminhoDoPack(caminho);
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (e) {
    throw new ErroConfig("pack-ilegivel", `pack ilegível (${arquivo}): ${e.message}`);
  }
  const erros = validarPack(obj);
  if (erros.length) throw new ErroConfig("pack-invalido", `pack inválido (${arquivo}):\n${erros.join("\n")}`);
  return obj;
}

const resumoPack = (pack, caminho) => (pack ? { id: pack.id, version: pack.version, caminho } : null);

/** padrão → pack → (camada de workspace, se vier). */
function montarEfetiva({ pack, caminhoPack, workspace }) {
  const camadas = [{ nome: "padrao", produto: PADRAO.produto, sinonimos: PADRAO.sinonimos, exemplos: PADRAO.exemplos }];
  if (pack)
    camadas.push({
      nome: "pack",
      produto: pack.produto,
      sinonimos: pack.sinonimos,
      exemplos: pack.exemplos,
      glossario: pack.glossario,
    });
  if (workspace) camadas.push(Object.assign({ nome: "workspace" }, workspace));
  const f = fundir(camadas);
  return {
    schemaVersion: SCHEMA_VERSION,
    produto: f.produto,
    sinonimos: f.sinonimos,
    exemplos: f.exemplos,
    glossario: f.glossario,
    pack: resumoPack(pack, caminhoPack),
    escrita: null,
    dados: null,
    origem: f.origem,
  };
}

// ---------------------------------------------------------------------------------------------
// MCP: brain.config.json
// ---------------------------------------------------------------------------------------------

/**
 * Lê o `brain.config.json` do servidor. `builtins` = {HOME, CLAUDE_HOME, BRAIN_ROOT}, vindos do
 * chamador (só ele sabe onde está o pacote). Devolve:
 *  - `bruto`: o config com os caminhos expandidos e `roots[].recursive` com padrão `true` — o que
 *    o `loadConfig` devolvia antes deste módulo;
 *  - `efetiva`: a config efetiva (produto, sinônimos, exemplos, pack, escrita, dados).
 */
function resolverMcp({ arquivo, builtins }) {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (e) {
    throw new ErroConfig("config-ilegivel", `não consegui ler ${arquivo}: ${e.message}`);
  }
  if (!ehObjeto(cfg)) throw new ErroConfig("config-ilegivel", `${arquivo} deve conter um objeto JSON`);

  const vars = {};
  for (const k of ["HOME", "CLAUDE_HOME", "BRAIN_ROOT"]) vars[k] = barras((builtins || {})[k]);
  // Duas passadas bastam para `vars` citar embutidas e umas as outras sem virar resolvedor de grafo.
  for (const [k, v] of Object.entries(cfg.vars || {})) vars[k] = expandir(v, vars, { estrito: true });
  for (const k of Object.keys(cfg.vars || {})) vars[k] = expandir(vars[k], vars, { estrito: true });
  const est = (v) => expandir(v, vars, { estrito: true });

  const bruto = clone(cfg);
  for (const r of bruto.roots || []) {
    r.path = est(r.path);
    if (r.recursive === undefined) r.recursive = true;
  }
  for (const r of (bruto.git && bruto.git.repos) || []) r.path = est(r.path);

  let pack = null;
  let caminhoPack = null;
  if (cfg.pack !== undefined && cfg.pack !== null) {
    bruto.pack = est(cfg.pack);
    caminhoPack = caminhoDoPack(path.resolve(path.dirname(arquivo), bruto.pack));
    pack = lerPack(caminhoPack);
  }

  const efetiva = montarEfetiva({
    pack,
    caminhoPack,
    workspace: { produto: cfg.produto, sinonimos: cfg.sinonimos, exemplos: cfg.exemplos },
  });
  // `escrita` e `dados` só da máquina: nunca de pack.
  efetiva.escrita = cfg.escrita === undefined ? null : clone(cfg.escrita);
  efetiva.dados = cfg.dados ? est(cfg.dados) : null;
  if (efetiva.escrita !== null) efetiva.origem.escrita = "workspace";
  if (efetiva.dados !== null) efetiva.origem.dados = "workspace";
  return { bruto, efetiva };
}

// ---------------------------------------------------------------------------------------------
// Hooks: brain-workspaces.json
// ---------------------------------------------------------------------------------------------

function arquivoDeWorkspaces(arquivo) {
  return arquivo || process.env.BRAIN_WORKSPACES || path.join(claudeHome(), "brain-workspaces.json");
}

/**
 * Config dos workspaces, ou null (sem arquivo, ilegível ou sem workspaces). Nunca lança: hook sem
 * config não faz nada, de propósito.
 */
function lerWorkspaces({ arquivo } = {}) {
  const alvo = arquivoDeWorkspaces(arquivo);
  try {
    const c = JSON.parse(fs.readFileSync(alvo, "utf8"));
    const vars = { HOME: os.homedir(), CLAUDE_HOME: claudeHome() };
    const exp = (v) => expandir(v, vars);
    const workspaces = (c.workspaces || []).map((w) => {
      const x = Object.assign({}, w, { prefixo: exp(w.prefixo) });
      if (typeof w.pack === "string") x.pack = exp(w.pack);
      return x;
    });
    if (!workspaces.length) return null;
    return { db: c.db ? exp(c.db) : null, workspaces };
  } catch {
    return null;
  }
}

/**
 * O workspace que contém o cwd, com `db`, ou null. O casamento respeita a fronteira de pasta:
 * `~/pessoal` casa `~/pessoal` e `~/pessoal/x`, mas não `~/pessoal-x`. Vence o primeiro na ordem
 * do arquivo.
 */
function workspaceDoCwd(cwd, { arquivo } = {}) {
  const c = lerWorkspaces({ arquivo });
  if (!c) return null;
  const alvo = barras(cwd).toLowerCase();
  const ws = c.workspaces.find((w) => {
    const p = barras(w.prefixo).toLowerCase().replace(/\/+$/, "");
    return alvo === p || alvo.startsWith(p + "/");
  });
  return ws ? Object.assign({}, ws, { db: c.db }) : null;
}

/** Config efetiva do workspace do cwd (sem workspace: o padrão). Lança ErroConfig. */
function resolverWorkspace({ cwd, arquivo } = {}) {
  const ws = workspaceDoCwd(cwd === undefined ? process.cwd() : cwd, { arquivo });
  let pack = null;
  let caminhoPack = null;
  if (ws && typeof ws.pack === "string" && ws.pack) {
    const base = path.dirname(arquivoDeWorkspaces(arquivo));
    caminhoPack = caminhoDoPack(path.resolve(base, ws.pack));
    pack = lerPack(caminhoPack);
  }
  const efetiva = montarEfetiva({ pack, caminhoPack, workspace: null });
  efetiva.workspace = ws ? { nome: ws.nome, prefixo: ws.prefixo, db: ws.db } : null;
  return efetiva;
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

const USO = [
  "uso: brain-resolvedor.cjs <comando> [opções]",
  "  mostrar [--cwd <dir>] [--mcp <brain.config.json>] [--brain-root <dir>] [--json]",
  "  validar-pack <caminho>",
].join("\n");

class ErroDeUso extends Error {}

function lerOpcoes(argv, comValor, comFlag, posicionais = 0) {
  const opts = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (comValor.includes(a)) {
      if (i + 1 >= argv.length) throw new ErroDeUso(`${a} pede um valor`);
      opts[a.slice(2)] = argv[++i];
    } else if (comFlag.includes(a)) opts[a.slice(2)] = true;
    else if (a.startsWith("--")) throw new ErroDeUso(`opção desconhecida: ${a}`);
    else pos.push(a);
  }
  if (pos.length !== posicionais) throw new ErroDeUso(`esperava ${posicionais} argumento(s) posicional(is), vieram ${pos.length}`);
  return { opts, pos };
}

/** Valores de variáveis de ambiente que parecem credencial: nunca saem no `mostrar`. */
function segredosDoAmbiente() {
  const re = /(SECRET|SEGREDO|TOKEN|PASSWORD|PASSWD|SENHA|CREDENTIAL|API_?KEY|PRIVATE)/i;
  return Object.entries(process.env)
    .filter(([k, v]) => re.test(k) && typeof v === "string" && v.length >= 3)
    .map(([, v]) => v);
}

const rotuloPack = (e) => (e.pack ? `${e.pack.id}@${e.pack.version}` : "sem pack");

function descreverEfetiva(titulo, e, extras = []) {
  const o = e.origem;
  const linhas = [titulo];
  linhas.push(`  pack: ${e.pack ? `${e.pack.id}@${e.pack.version} (${e.pack.caminho})` : "sem pack"}`);
  linhas.push(`  produto: ${e.produto}  [origem: ${o.produto}]`);
  linhas.push(`  sinonimos: ${Object.keys(e.sinonimos).length} chave(s)  [origem: ${o.sinonimos}]`);
  for (const [k, v] of Object.entries(e.exemplos)) linhas.push(`  exemplos.${k}: ${JSON.stringify(v)}  [origem: ${o[`exemplos.${k}`]}]`);
  linhas.push(`  glossario: ${e.glossario.length} termo(s)${o.glossario ? `  [origem: ${o.glossario}]` : ""}`);
  linhas.push(...extras.map((x) => `  ${x}`));
  return linhas.join("\n");
}

function comandoMostrar(argv, saida) {
  const { opts } = lerOpcoes(argv, ["--cwd", "--mcp", "--brain-root"], ["--json"]);
  const cwd = opts.cwd || process.cwd();
  const ws = resolverWorkspace({ cwd });
  let mcp = null;
  if (opts.mcp) {
    const arquivo = path.resolve(opts.mcp);
    let raiz = opts["brain-root"];
    if (!raiz) {
      try {
        raiz = path.dirname(fs.realpathSync(arquivo));
      } catch {
        raiz = path.dirname(arquivo);
      }
    }
    const r = resolverMcp({
      arquivo,
      builtins: { HOME: os.homedir(), CLAUDE_HOME: claudeHome(), BRAIN_ROOT: raiz },
    });
    mcp = { arquivo, bruto: r.bruto, efetiva: r.efetiva };
  }

  const avisos = [];
  if (mcp && ws.workspace && rotuloPack(mcp.efetiva) !== rotuloPack(ws)) {
    avisos.push(
      `aviso: pack do MCP (${rotuloPack(mcp.efetiva)}) difere do pack do workspace ${ws.workspace.nome} (${rotuloPack(ws)})`
    );
  }

  if (opts.json) {
    saida(JSON.stringify({ cwd, workspace: ws, mcp: mcp && { arquivo: mcp.arquivo, efetiva: mcp.efetiva }, avisos }, null, 2));
    return 0;
  }
  const wsInfo = ws.workspace;
  saida(
    descreverEfetiva(`Workspace do cwd (${cwd})`, ws, [
      `workspace: ${wsInfo ? `${wsInfo.nome} (${wsInfo.prefixo})` : "nenhum (cwd fora de todos os workspaces)"}`,
      `db: ${wsInfo && wsInfo.db ? wsInfo.db : "(nenhum)"}`,
      "escrita: não se aplica ao workspace (só o brain.config.json da máquina)",
    ])
  );
  if (mcp) {
    const e = mcp.efetiva;
    const dec = (mcp.bruto.roots || []).find((r) => r.source === "decisao");
    saida(
      descreverEfetiva(`MCP (${mcp.arquivo})`, e, [
        `decisoes: ${dec ? dec.path : "(nenhuma raiz decisao)"}`,
        `dados: ${e.dados || "(padrão: <pacote>/data)"}`,
        `escrita: ${e.escrita === null ? "ausente (nunca publica no GitHub)" : JSON.stringify(e.escrita)}`,
        `alvos de escrita externa: ${
          e.escrita && Array.isArray(e.escrita.comentarioNoCard) ? e.escrita.comentarioNoCard.join(", ") || "(nenhum)" : "(nenhum declarado)"
        }`,
      ])
    );
  }
  for (const a of avisos) saida(a);
  return 0;
}

function comandoValidarPack(argv) {
  const { pos } = lerOpcoes(argv, [], [], 1);
  const arquivo = caminhoDoPack(pos[0]);
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (e) {
    process.stderr.write(`pack ilegível (${arquivo}): ${e.message}\n`);
    return 1;
  }
  const erros = validarPack(obj);
  const unicosErros = unicos(erros);
  if (unicosErros.length) {
    process.stderr.write(unicosErros.join("\n") + "\n");
    return 1;
  }
  return 0;
}

function main(argv) {
  const [comando, ...resto] = argv;
  const segredos = segredosDoAmbiente();
  const saida = (txt) => {
    let t = txt;
    for (const s of segredos) t = t.split(s).join("***");
    process.stdout.write(t + "\n");
  };
  try {
    if (comando === "mostrar") return comandoMostrar(resto, saida);
    if (comando === "validar-pack") return comandoValidarPack(resto);
    throw new ErroDeUso(comando ? `comando desconhecido: ${comando}` : "faltou o comando");
  } catch (e) {
    if (e instanceof ErroDeUso) {
      process.stderr.write(`${e.message}\n${USO}\n`);
      return 2;
    }
    if (e instanceof ErroConfig) {
      let m = e.message;
      for (const s of segredos) m = m.split(s).join("***");
      process.stderr.write(`erro: ${m}\n`);
      return 1;
    }
    throw e;
  }
}

module.exports = {
  SCHEMA_VERSION,
  PADRAO,
  ErroConfig,
  normalizar,
  barras,
  expandir,
  validarPack,
  lerPack,
  resolverMcp,
  lerWorkspaces,
  workspaceDoCwd,
  resolverWorkspace,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
