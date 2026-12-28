#!/usr/bin/env node
// Testa o hook hooks/brain-contexto.js (UserPromptSubmit) contra um índice mínimo montado aqui (F4c do #113, task 5):
//   - o marcador `[esteira passo=… card=<owner>/<repo>#<n> fase=<k>]` resolve o card que ele nomeia e injeta a
//     vizinhança, e o roteiro do passo que vem depois NÃO vira busca aberta;
//   - slash command e prompt comum saem iguais ao do `origin/dev` (o hook da base roda no mesmo mundo e as
//     saídas são comparadas byte a byte);
//   - o hook nunca bloqueia: payload quebrado, índice ausente e card desconhecido saem 0, em silêncio.
// Sem rede, sem `claude` nem `gh`. O índice é um banco novo numa pasta temporária (nada do índice vivo é lido) e o
// `dist/` do brain-mcp é compilado numa pasta temporária (`tsc --outDir`), sem tocar em `brain-mcp/dist/`.
// Uso: node scripts/brain-contexto-teste.mjs    Sai 0 se tudo passa, 1 se algum caso falha, 2 se o ambiente não deixa medir.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const tmp = mkdtempSync(join(tmpdir(), "brain-contexto-teste-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));

let falhas = 0;
function afirmar(ok, msg) {
  console.log(`  ${ok ? "ok  " : "FALHA"} ${msg}`);
  if (!ok) falhas++;
}
const ambiente = (msg) => {
  console.error(`ambiente: ${msg}`);
  process.exit(2);
};

// ── o mundo: <tmp>/inst/brain-mcp/{dist,node_modules,data/brain.db}, <tmp>/ws, <tmp>/cfg
const inst = join(tmp, "inst", "brain-mcp");
const ws = join(tmp, "ws");
const cfg = join(tmp, "cfg");
mkdirSync(join(ws, "claude-brain"), { recursive: true });
mkdirSync(cfg, { recursive: true });
const tsc = join(raiz, "packages", "brain-mcp", "node_modules", "typescript", "bin", "tsc");
if (!existsSync(tsc)) ambiente("brain-mcp/node_modules/typescript ausente (o link do node_modules do checkout principal)");
const b = spawnSync(process.execPath, [tsc, "-p", join(raiz, "packages", "brain-mcp"), "--outDir", join(inst, "dist")], { encoding: "utf8", timeout: 240000 });
if (b.status !== 0 || !existsSync(join(inst, "dist", "db.js"))) ambiente(`tsc não compilou o brain-mcp: ${(b.stdout + b.stderr).slice(0, 300)}`);
symlinkSync(join(raiz, "packages", "brain-mcp", "node_modules"), join(inst, "node_modules"));

const { openDb } = await import(pathToFileURL(join(inst, "dist", "db.js")).href);
const dbArq = join(inst, "data", "brain.db");
const db = openDb(dbArq);
// Os documentos moram sob o prefixo do workspace: a busca lexica (passo 5) filtra por caminho.
const P121 = join(ws, "planning", "121-card.md");
const POUTRO = join(ws, "planning", "121-outro.md");
const PSPEC = join(ws, "planning", "spec-esteira.md");
let docId = 0;
const doc = (path, title, doc_type, texto, repo) => {
  const id = ++docId;
  db.prepare("INSERT INTO docs (id, path, title, source, repo, feature, doc_type, status, data) VALUES (?,?,?,?,?,?,?,?,?)").run(id, path, title, "planning", repo, null, doc_type, null, "2026-12-01");
  const c = db.prepare("INSERT INTO chunks (doc_id, breadcrumb, ord, text, token_est) VALUES (?,?,?,?,?)").run(id, title, 0, texto, 10);
  db.prepare("INSERT INTO chunks_fts (rowid, text, breadcrumb, title) VALUES (?,?,?,?)").run(c.lastInsertRowid, texto, title, title);
};
let entId = 0;
const ent = (tipo, chave, titulo, repo, doc_path) => {
  const id = ++entId;
  db.prepare("INSERT INTO entidades (id, tipo, chave, titulo, repo, status, data, doc_path) VALUES (?,?,?,?,?,?,?,?)").run(id, tipo, chave, titulo, repo, "OPEN", "2026-12-01", doc_path);
  return id;
};
doc(P121, "Card 121 do brain", "card", "fase da esteira agentica do brain, despacho pelo condutor", "claude-brain");
doc(POUTRO, "Card 121 de outro repo", "card", "assunto sem relacao nenhuma com o condutor", "outro-repo");
doc(PSPEC, "Spec da esteira agentica", "spec", "a esteira agentica despacha cada passo ao condutor em sessoes headless", "claude-brain");
const idBrain = ent("card", "card:claude-brain#121", "Card 121 do brain", "claude-brain", P121);
ent("card", "card:outro-repo#121", "Card 121 de outro repo", "outro-repo", POUTRO);
const idSpec = ent("doc", "doc:spec-esteira", "Spec da esteira agentica", "claude-brain", PSPEC);
db.prepare("INSERT INTO arestas (de, para, rel, origem) VALUES (?,?,?,?)").run(idBrain, idSpec, "spec", "teste");
db.close();

const wsArq = join(tmp, "brain-workspaces.json");
writeFileSync(wsArq, JSON.stringify({ db: dbArq, workspaces: [{ nome: "teste", prefixo: ws, repos: ["claude-brain", "outro-repo"] }] }));

// O hook da base: os mesmos arquivos de hooks/, com o brain-contexto.js do origin/dev.
const hooksBase = join(tmp, "hooks-base");
cpSync(join(raiz, "plugins", "brain", "hooks"), hooksBase, { recursive: true });
const base = spawnSync("git", ["show", "origin/dev:plugins/brain/hooks/brain-contexto.js"], { cwd: raiz, encoding: "utf8" });
const temBase = base.status === 0 && base.stdout.length > 0;
if (temBase) writeFileSync(join(hooksBase, "brain-contexto.js"), base.stdout);
else console.log("  (origin/dev não está neste clone: a comparação com a base é pulada)");

const rodar = (hooksDir, payload, { cwd = join(ws, "claude-brain"), semIndice = false, hook = "brain-contexto.js", extra = {} } = {}) => {
  const entrada = typeof payload === "string" ? payload : JSON.stringify({ session_id: "s", prompt_id: "p", cwd, hook_event_name: "UserPromptSubmit", ...payload });
  const env = { PATH: process.env.PATH, HOME: tmp, CLAUDE_CONFIG_DIR: cfg, BRAIN_WORKSPACES: semIndice ? join(tmp, "nao-existe.json") : wsArq };
  const r = spawnSync(process.execPath, [join(hooksDir, hook)], { input: entrada, encoding: "utf8", env: { ...env, ...extra }, cwd: tmp, timeout: 30000 });
  let json = null;
  try {
    json = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {}
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, texto: json?.hookSpecificOutput?.additionalContext ?? null };
};
const novo = (p, o) => rodar(join(raiz, "plugins", "brain", "hooks"), p, o);
const antigo = (p, o) => rodar(hooksBase, p, o);

const ROTEIRO = "# Passo implementar\n\nImplemente a task do argumento. A esteira agentica despacha cada passo ao condutor em sessoes headless.\n";
const marcador = (n, repo = "own/claude-brain") => `[esteira passo=implementar card=${repo}#${n} fase=2]\n\n${ROTEIRO}\nArgumento: 1-x --card ${n}\n`;

console.log("marcador [esteira passo=…]: resolve o card nomeado e injeta a vizinhança");
{
  const r = novo({ prompt: marcador(121) });
  afirmar(r.status === 0 && r.texto !== null, `injeta contexto (saída ${r.status})`);
  afirmar(/resolveu `card:claude-brain#121`/.test(r.texto || ""), "a entidade é o card do repo do marcador, card:claude-brain#121");
  afirmar(/o marcador da esteira/.test(r.texto || ""), "o cabeçalho diz que veio do marcador, não de um argumento de comando");
  afirmar(/Spec da esteira agentica/.test(r.texto || "") && r.texto.includes(P121), "o bloco traz o card e o vizinho (a spec)");
  afirmar(!/Card 121 de outro repo/.test(r.texto || ""), "o card de mesmo número de outro repo não entra");
  // O repo vem do marcador, não do cwd: o mesmo prompt na raiz do workspace (cwd sem repo) resolve igual.
  const raizWs = novo({ prompt: marcador(121) }, { cwd: ws });
  afirmar(/resolveu `card:claude-brain#121`/.test(raizWs.texto || ""), "o repo vem do marcador: na raiz do workspace (cwd sem repo) resolve igual");
  // O marcador nomeia um repo que o índice não tem: o fallback por número não pode trazer o card de outro repo.
  const outroNoCwd = novo({ prompt: marcador(121, "own/repo-sem-indice") }, { cwd: join(ws, "outro-repo") });
  afirmar(!/Card 121 de outro repo|Card 121 do brain/.test(outroNoCwd.texto || ""), "marcador de repo fora do índice: o #121 do repo do cwd (ou de outro) não entra");
  const slashAmbiguo = novo({ prompt: "/gm-implement #121 mais um texto qualquer" }, { cwd: ws });
  afirmar(slashAmbiguo.texto === null, "contraste: o slash `#121` na raiz do workspace é ambíguo (2 repos) e não injeta");
}

console.log("[brain=off] na primeira mensagem: nenhum contexto na sessão inteira");
{
  const texto = ROTEIRO + "\nsem marcador, é texto comum\n";
  afirmar(novo({ prompt: `[brain=off]\n\n${texto}` }).stdout === "", "sozinho: não injeta");
  afirmar(novo({ prompt: `[papel=x] [brain=off]\n\n${texto}` }).stdout === "", "ao lado de outro marcador: não injeta");
  afirmar(novo({ prompt: `Background (from the session): abc\n\nTask:\n[papel=x] [brain=off]\n${texto}` }).stdout === "", "na tarefa de uma sessão filha: não injeta");
  afirmar(novo({ prompt: `o que faz o [brain=off]? ${texto}` }).texto !== null, "no meio de uma frase não é marcador: injeta");
  const tr = join(tmp, "t.jsonl");
  const linha = (t) => JSON.stringify({ type: "user", message: { content: t } }) + "\n";
  writeFileSync(tr, linha("[brain=off] comece") + linha(texto));
  afirmar(novo({ prompt: texto, transcript_path: tr }).stdout === "", "vale para as mensagens seguintes, pelo transcript");
  writeFileSync(tr, linha("[brain=off] " + "x".repeat(3 << 20)) + linha(texto));
  afirmar(novo({ prompt: texto, transcript_path: tr }).stdout === "", "vale mesmo com a primeira mensagem de 3 MB");
  writeFileSync(tr, linha("<command-name>/model</command-name>\n<command-args>opus</command-args>") + linha("<local-command-stdout>ok</local-command-stdout>") + linha("[brain=off] comece") + linha(texto));
  afirmar(novo({ prompt: texto, transcript_path: tr }).stdout === "", "um comando do app antes não conta como primeira mensagem");
  writeFileSync(tr, linha("<command-name>/revisar</command-name>\n<command-args>a tela de pedidos</command-args>") + JSON.stringify({ type: "assistant", message: { content: "ok" } }) + "\n" + linha("[brain=off] depois"));
  afirmar(novo({ prompt: texto, transcript_path: tr }).texto !== null, "sessão aberta por um comando respondido: a marca depois dele não vale");
  writeFileSync(tr, linha("<command-name>/revisar</command-name>") + JSON.stringify({ type: "assistant", message: { content: "ok" } }) + "\n" + linha("[brain=off] depois"));
  afirmar(novo({ prompt: texto, transcript_path: tr }).texto !== null, "depois da primeira resposta não se procura mais a marca");
  writeFileSync(tr, linha("comece") + linha("[brain=off] depois"));
  afirmar(novo({ prompt: texto, transcript_path: tr }).texto !== null, "só a primeira mensagem conta");
}

console.log("marcador: o roteiro do passo não vira busca aberta");
{
  const r = novo({ prompt: marcador(999) });
  afirmar(r.status === 0 && r.stdout === "", "card que o índice não tem: nada é injetado, mesmo com texto de roteiro casando com o índice");
  const p = novo({ prompt: ROTEIRO + "\nsem marcador, é texto comum\n" });
  afirmar(p.texto !== null && /busca lexica automatica/.test(p.texto), "contraste: o mesmo texto SEM marcador cai na busca lexica e injeta");
  const meio = novo({ prompt: "olha isto:\n" + marcador(121) });
  afirmar(!/resolveu `card:/.test(meio.texto || ""), "marcador que não está na primeira linha não é marcador");
  const malFormado = novo({ prompt: "[esteira passo=Implementar card=own/claude-brain#121 fase=2]\n\n" + ROTEIRO });
  afirmar(!/o marcador da esteira/.test(malFormado.texto || ""), "marcador malformado (passo fora de [a-z0-9-]) não resolve entidade");
}

console.log("slash command e prompt comum: saem iguais ao origin/dev");
if (temBase) {
  const casos = [
    ["slash com card (#121 no repo do cwd)", { prompt: "/gm-implement #121" }],
    ["slash ambíguo na raiz", { prompt: "/gm-implement #121 e mais algum texto" }, { cwd: ws }],
    ["slash sem argumento", { prompt: "/clear" }],
    ["slash com texto livre", { prompt: "/gm-explore como a esteira agentica despacha ao condutor" }],
    ["prompt comum que casa", { prompt: "como a esteira agentica despacha cada passo ao condutor" }],
    ["prompt comum curto", { prompt: "ok" }],
    ["prompt comum sem relação", { prompt: "qual a receita de bolo de cenoura com cobertura" }],
    ["prompt de wakeup (source != user)", { prompt: "esteira agentica condutor despacho passo", source: "loop" }],
  ];
  for (const [nome, p, o] of casos) {
    const a = antigo(p, o);
    const n = novo(p, o);
    afirmar(a.status === n.status && a.stdout === n.stdout && a.stderr === n.stderr, `${nome}: saída idêntica à da base (${a.stdout ? "injeta" : "silêncio"})`);
  }
  const injeta = antigo({ prompt: "/gm-implement #121" });
  afirmar(injeta.texto !== null, "controle: a base injeta no slash com card, a comparação não é de silêncio com silêncio");
}

console.log("\ndecisão gravada por agente");
{
  // Depois da comparação com a base, que ainda a injeta.
  const d = openDb(dbArq);
  for (const [t, arq] of [...Array.from({ length: 80 }, (_, i) => [`[agente] Decisao plantada ${i} zebra listrada corre veloz`, `agente-${i}.md`]), ["Decisao humana", "humana.md"]]) {
    const p = join(ws, "planning", arq);
    const texto = `${t}: zebra listrada corre veloz`;
    d.prepare("INSERT INTO docs (id, path, title, source, repo, feature, doc_type, status, data) VALUES (?,?,?,?,?,?,?,?,?)").run(++docId, p, t, "planning", "claude-brain", null, "decisao", null, "2026-12-01");
    const c = d.prepare("INSERT INTO chunks (doc_id, breadcrumb, ord, text, token_est) VALUES (?,?,?,?,?)").run(docId, t, 0, texto, 10);
    d.prepare("INSERT INTO chunks_fts (rowid, text, breadcrumb, title) VALUES (?,?,?,?)").run(c.lastInsertRowid, texto, t, t);
    d.prepare("INSERT INTO entidades (id, tipo, chave, titulo, repo, status, data, doc_path) VALUES (?,?,?,?,?,?,?,?)").run(++entId, "decisao", `decisao:${arq}`, t, "claude-brain", null, "2026-12-01", p);
    d.prepare("INSERT INTO arestas (de, para, rel, origem) VALUES (?,?,?,?)").run(idBrain, entId, "decisao", "teste");
  }
  d.close();
  const viz = novo({ prompt: marcador(121) }).texto || "";
  afirmar(/Decisao humana/.test(viz) && !/plantada/.test(viz), "o vizinho gravado por agente não entra; o de pessoa entra");
  const lex = novo({ prompt: "a zebra listrada corre veloz?" }).texto || "";
  afirmar(/Decisao humana/.test(lex) && !/plantada/.test(lex), "nem pela busca léxica, e 80 notas de agente não tiram a vaga da de pessoa");
}

console.log("BRAIN_INJETAR=0 desliga os dois hooks que injetam");
{
  const extra = { BRAIN_INJETAR: "0" };
  const falso = { BRAIN_INJETAR: "false" };
  // O briefing só fala quando há o que contar: uma sessão no diário.
  const d = openDb(dbArq);
  d.prepare("INSERT INTO docs (id, path, title, source, repo, feature, doc_type, status, data) VALUES (?,?,?,?,?,?,?,?,?)").run(++docId, join(ws, "claude", "diario", "sessao.md"), "Sessao de teste", "diario", null, null, "diario", null, "2026-12-01");
  const hoje = new Date().toISOString().slice(0, 10);
  for (const t of ["Decisao de pessoa", "[agente] Decisao plantada"]) d.prepare("INSERT INTO docs (id, path, title, source, repo, feature, doc_type, status, data) VALUES (?,?,?,?,?,?,?,?,?)").run(++docId, join(ws, "claude", "decisoes", `${docId}.md`), t, "decisao", null, null, "decisao", null, hoje);
  d.close();
  const briefing = { hook: "brain-briefing.js" };
  afirmar(novo({ prompt: marcador(121) }).texto && novo({ prompt: marcador(121) }, { extra }).stdout === "", "o de contexto se cala");
  afirmar(novo({ prompt: marcador(121) }, { extra: falso }).stdout === "" && novo({ source: "startup" }, { ...briefing, extra: falso }).stdout === "", "`false` cala os dois também");
  const b = novo({ source: "startup" }, briefing).texto;
  afirmar(/Decisao de pessoa/.test(b) && !/plantada/.test(b), "o briefing não leva decisão de agente");
  afirmar(novo({ source: "startup" }, briefing).texto && novo({ source: "startup" }, { ...briefing, extra }).stdout === "", "o de briefing se cala");
}

console.log("diário: sessão no perfil de agente não grava nota");
{
  const tr = join(tmp, "diario.jsonl");
  writeFileSync(tr, ["user", "assistant", "assistant"].map((type) => JSON.stringify({ type, message: { content: "uma sessao qualquer de teste" } })).join("\n"));
  const dir = join(ws, "claude", "diario");
  const notas = () => (existsSync(dir) ? readdirSync(dir).filter((x) => x.includes("sessao qualquer")).length : 0);
  const o = { hook: "obsidian-diario.js" };
  novo({ transcript_path: tr }, { ...o, extra: { DIARIO_ENRIQUECER: "0", BRAIN_SOMENTE_CONSULTA: "1" } });
  afirmar(notas() === 0, "com BRAIN_SOMENTE_CONSULTA no ambiente da sessão: nenhuma nota");
  novo({ transcript_path: tr }, { ...o, extra: { DIARIO_ENRIQUECER: "0" } });
  afirmar(notas() === 1, "contraste: sem ela, a nota sai");
}

console.log("o hook nunca bloqueia");
{
  afirmar(novo("{não é json").status === 0 && novo("{não é json").stdout === "", "payload malformado: sai 0 sem imprimir nada");
  const semIdx = novo({ prompt: marcador(121) }, { semIndice: true });
  afirmar(semIdx.status === 0 && semIdx.stdout === "", "sem índice/workspace: sai 0 em silêncio");
  const fora = novo({ prompt: marcador(121) }, { cwd: tmp });
  afirmar(fora.status === 0 && fora.stdout === "", "cwd fora de todo workspace: sai 0 em silêncio");
}

console.log(falhas === 0 ? "\ntudo certo" : `\n${falhas} falha(s)`);
process.exit(falhas === 0 ? 0 : 1);
