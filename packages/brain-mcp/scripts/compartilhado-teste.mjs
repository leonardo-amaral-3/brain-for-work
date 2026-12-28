// O processo compartilhado e a ponte, de ponta a ponta: sobe `dist/index.js` como o Claude Code sobe, contra
// um índice temporário e com embeddings falsos. Não toca na instalação nem no socket em uso (XDG_RUNTIME_DIR
// próprio). Rode depois de `npm run build`. Código 0 verde, 1 vermelho.
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") { console.log("sem modo compartilhado no Windows; nada a testar"); process.exit(0); }
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(root, "scripts", "embeddings-falso-hook.mjs");
const dir = mkdtempSync(join(tmpdir(), "brain-comp-"));
const run = join(dir, "run");
mkdirSync(run); mkdirSync(join(dir, "docs")); mkdirSync(join(dir, "decisoes"));
writeFileSync(join(dir, "docs", "nota.md"), "# Canoa\n\nA canoa azul atravessa a represa com acentuação: ção, ã, é.\n");
const config = join(dir, "brain.config.json");
writeFileSync(config, JSON.stringify({ roots: [{ path: join(dir, "docs"), source: "docs" }, { path: join(dir, "decisoes"), source: "decisao" }], github: { repos: [] }, git: { repos: [] } }));

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BRAIN_|TYPESAFE_|CLAUDE_CODE_)/.test(k)));
Object.assign(env, { BRAIN_COMPARTILHADO: "1", BRAIN_DB: join(dir, "brain.db"), BRAIN_CONFIG: config, XDG_RUNTIME_DIR: run, BRAIN_OCIOSO_MS: "1500", BRAIN_ESPERA_VETORES_MS: "300", BRAIN_LEASE_TTL_MS: "2000" });
const vivas = new Set();

function sessao(nome, extra = {}) {
  const p = spawn(process.execPath, ["--import", hook, join(root, "dist", "index.js")], { env: { ...env, CLAUDE_CODE_SESSION_ID: nome, ...extra }, stdio: ["pipe", "pipe", "pipe"] });
  vivas.add(p);
  const s = { p, err: "", espera: new Map(), estranhas: [], n: 0 };
  p.stderr.on("data", (d) => (s.err += d));
  p.on("exit", () => vivas.delete(p));
  let buf = "";
  p.stdout.setEncoding("utf8").on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      if (s.espera.has(m.id)) { s.espera.get(m.id)(m); s.espera.delete(m.id); } else if (m.id !== undefined) s.estranhas.push(m);
    }
  });
  const manda = (m) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  s.pedir = (method, params) => new Promise((ok, no) => {
    const id = ++s.n;
    const t = setTimeout(() => no(new Error(`${nome}: sem resposta em ${method}\n${s.err}`)), 30_000);
    s.espera.set(id, (m) => { clearTimeout(t); ok(m); });
    manda({ id, method, params });
  });
  s.abrir = async () => {
    const r = await s.pedir("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "teste", version: "0" } });
    manda({ method: "notifications/initialized" });
    return r;
  };
  s.usar = (name, args = {}) => s.pedir("tools/call", { name, arguments: args });
  s.buscar = async (q = "canoa represa") => (await s.usar("search_context", { query: q })).result?.content?.[0]?.text ?? "";
  s.fechar = () => new Promise((ok) => { p.once("exit", ok); p.stdin.end(); });
  return s;
}
/** Os processos compartilhados desta prova: os que têm o socket daqui no ambiente. */
const servidores = () => readdirSync("/proc").filter((d) => /^\d+$/.test(d)).filter((d) => {
  try { return readFileSync(`/proc/${d}/environ`, "utf8").includes(`BRAIN_SOCKET=${run}`) && !/^State:\s+Z/m.test(readFileSync(`/proc/${d}/status`, "utf8")); } catch { return false; }
}).map(Number);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, ms = 15_000) => { for (const t = Date.now(); Date.now() - t < ms; await dormir(100)) if (f()) return true; return false; };

let ruins = 0;
async function prova(nome, f) {
  try { await f(); console.log(`ok     ${nome}`); } catch (e) { ruins++; console.log(`FALHOU ${nome}\n       ${e.message}`); }
}
const certo = (c, m) => { if (!c) throw new Error(m); };

try {
  let ss;
  await prova("nove sessões subindo juntas dividem um processo só", async () => {
    ss = Array.from({ length: 9 }, (_, i) => sessao(`sessao-${i}`));
    const r = await Promise.all(ss.map((s) => s.abrir()));
    certo(r.every((x) => x.result?.serverInfo?.name === "brain"), JSON.stringify(r.find((x) => !x.result)));
    certo(await ate(() => servidores().length === 1), `processos: ${servidores().length}`);
  });
  await prova("todas buscam ao mesmo tempo, com acento inteiro", async () => {
    const t = await Promise.all(ss.map((s) => s.buscar()));
    certo(t.every((x) => x.includes("nota.md") && !x.includes("\ufffd")), t[0]);
  });
  await prova("a telemetria grava a sessão de quem chamou", async () => {
    const db = new DatabaseSync(env.BRAIN_DB, { readOnly: true });
    const l = db.prepare("SELECT sessao, count(*) n FROM uso GROUP BY sessao ORDER BY sessao").all(); db.close();
    certo(l.length === 9 && l.every((x, i) => x.sessao === `sessao-${i}` && x.n === 1), JSON.stringify(l));
  });
  await prova("pasta 0700 e socket 0600", async () => {
    const d = join(run, `brain-mcp-${process.getuid()}`);
    const sock = readdirSync(d).find((f) => f.endsWith(".sock"));
    certo((statSync(d).mode & 0o777) === 0o700, "pasta aberta");
    certo((statSync(join(d, sock)).mode & 0o777) === 0o600, "socket aberto");
  });
  await prova("matar o processo: a chamada seguinte de cada sessão responde", async () => {
    const [velho] = servidores(); process.kill(velho, "SIGKILL"); await dormir(300);
    const t = await Promise.all(ss.map((s) => s.buscar()));
    certo(t.every((x) => x.includes("nota.md")), t.find((x) => !x.includes("nota.md")));
    certo(await ate(() => servidores().length === 1) && servidores()[0] !== velho, `processos: ${servidores()}`);
    certo(ss.every((s) => s.estranhas.length === 0), "a resposta do initialize repetido vazou para o cliente");
  });
  await prova("queda no meio: leitura é refeita, gravação avisa e não repete", async () => {
    const [pid] = servidores(); process.kill(pid, "SIGSTOP");
    const busca = ss[0].buscar(); const grava = ss[1].usar("lembrar", { fato: "a canoa azul foi pintada de verde" });
    await dormir(300); process.kill(pid, "SIGKILL");
    certo((await busca).includes("nota.md"), "a busca não foi refeita");
    certo(/pode ter sido feita/.test((await grava).error?.message ?? ""), JSON.stringify(await grava));
    certo(readdirSync(join(dir, "decisoes")).length === 0, "gravou mesmo assim");
  });
  await prova("gravar funciona e as outras sessões enxergam", async () => {
    const r = await ss[2].usar("lembrar", { fato: "a jangada amarela fica no cais do norte" });
    certo(!r.error && !r.result.isError, JSON.stringify(r));
    certo((await ss[3].buscar("jangada amarela cais")).includes("amarela fica"), "a outra sessão não achou");
  });
  await prova("documento criado com o processo no ar ganha vetor", async () => {
    const semVetor = () => { const db = new DatabaseSync(env.BRAIN_DB, { readOnly: true }); const r = db.prepare("SELECT count(*) n, sum(c.embedding IS NULL) sem FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path LIKE '%tarde.md'").get(); db.close(); return r; };
    // Quem morreu num caso acima ainda pode ser o dono do índice até o lease vencer.
    await new Promise((r) => setTimeout(r, 3500));
    writeFileSync(join(dir, "docs", "tarde.md"), "# Farol\n\nO farol novo acende depois que o processo subiu.\n");
    certo(await ate(() => { const r = semVetor(); return r.n > 0 && r.sem === 0; }, 20_000), JSON.stringify(semVetor()));
  });
  await prova("o sync do GitHub não para a busca das sessões", async () => {
    // Um `gh` falso e lento, noutra configuração: cada chamada leva 1,5 s, e um sync faz quatro.
    const bin = join(dir, "bin"); mkdirSync(bin);
    writeFileSync(join(bin, "gh"), `#!/bin/sh\necho x >> ${join(dir, "gh.log")}\nsleep 1.5\n[ "$1" = api ] || echo "[]"\n`, { mode: 0o755 });
    const cfg2 = join(dir, "com-github.json");
    writeFileSync(cfg2, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), github: { repos: ["org/falso"] } }));
    const s = sessao("github", { PATH: `${bin}:${process.env.PATH}`, BRAIN_CONFIG: cfg2, BRAIN_DB: join(dir, "github.db"), BRAIN_DATA: join(dir, "dados") });
    await s.abrir();
    certo(await ate(() => { try { return readFileSync(join(dir, "gh.log"), "utf8").length > 0; } catch { return false; } }), "o sync não começou");
    let pior = 0;
    for (let i = 0; i < 15; i++) { const t = Date.now(); await s.buscar(); pior = Math.max(pior, Date.now() - t); await dormir(200); }
    certo(pior < 1000, `uma busca esperou ${pior} ms pelo sync`);
    certo(await ate(() => { try { return JSON.parse(readFileSync(join(dir, "dados", "github", "state.json"), "utf8")).lastError === null; } catch { return false; } }), "o sync não terminou bem");
    await s.fechar();
    certo(await ate(() => servidores().length === 1), `processos: ${servidores().length}`);
  });
  await prova("config nova: sessão nova vai para um processo novo, as antigas seguem", async () => {
    const t = new Date(Date.now() + 5000); utimesSync(config, t, t);
    const s = sessao("nova"); await s.abrir();
    certo((await s.buscar()).includes("nota.md"), "a nova não buscou");
    certo(servidores().length === 2, `processos: ${servidores().length}`);
    certo((await ss[4].buscar()).includes("nota.md"), "a antiga parou");
    await s.fechar();
  });
  await prova("sem sessão nenhuma, o processo se encerra", async () => {
    await Promise.all(ss.map((s) => s.fechar()));
    certo(await ate(() => servidores().length === 0), `sobraram ${servidores().length}`);
  });
  await prova("processo que não sobe: erro claro, sem pendurar", async () => {
    const s = sessao("quebrada", { BRAIN_CONFIG: join(dir, "docs"), BRAIN_ESPERA_MS: "2000" });
    const r = await s.abrir(); certo(/brain indisponível/.test(r.error?.message ?? ""), JSON.stringify(r));
    await s.fechar();
  });
  await prova("pasta do socket aberta a outros: recusa", async () => {
    const d = join(run, `brain-mcp-${process.getuid()}`); chmodSync(d, 0o755);
    const s = sessao("aberta", { BRAIN_ESPERA_MS: "2000" }); const r = await s.abrir();
    certo(/não é uma pasta só sua/.test(r.error?.message ?? ""), JSON.stringify(r)); await s.fechar();
  });
} finally {
  for (const p of vivas) p.kill("SIGKILL");
  for (const pid of servidores()) process.kill(pid, "SIGKILL");
  await dormir(200);
  rmSync(dir, { recursive: true, force: true });
}
console.log(ruins ? `\n${ruins} falha(s)` : "\ntudo certo");
process.exit(ruins ? 1 : 0);
