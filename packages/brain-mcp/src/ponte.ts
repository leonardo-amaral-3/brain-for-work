// A ponte: o que cada sessão mantém. Repassa as linhas do MCP entre o stdio e o processo compartilhado,
// sobe esse processo quando ele não existe e reconecta se ele cair. Não importa nada pesado, de propósito:
// é a memória dela que se multiplica pelo número de sessões.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, openSync, closeSync, readdirSync, statSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = dirname(fileURLToPath(import.meta.url));
/** Quanto se espera o processo compartilhado subir antes de responder erro ao que estiver pendente. */
const ESPERA_MS = Number(process.env.BRAIN_ESPERA_MS) || 45_000;
/** Repetir uma destas depois de uma queda poderia gravar duas vezes. */
const NAO_REPETE = new Set(["lembrar", "reindex"]);

const mtime = (arq: string): number => statSync(arq, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Pasta só do usuário (0700). É ela que impede outro usuário da máquina de alcançar o socket. */
function pasta(): string {
  const uid = process.getuid!();
  const dir = join(process.env.XDG_RUNTIME_DIR || tmpdir(), `brain-mcp-${uid}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.uid !== uid || st.mode & 0o077) throw new Error(`${dir} não é uma pasta só sua (0700)`);
  return dir;
}

/**
 * O nome do socket sai de tudo o que muda o comportamento do servidor: o código compilado, a config e o
 * ambiente. Versão nova ou config nova dá outro nome, logo outro processo, e o antigo sai quando ficar vazio.
 */
function socketDaVez(): string {
  const h = createHash("sha256").update(process.execPath).update(DIST);
  for (const f of readdirSync(DIST).filter((f) => /\.c?js$/.test(f)).sort()) h.update(`${f}:${mtime(join(DIST, f))};`);
  h.update(String(mtime(process.env.BRAIN_CONFIG || join(DIST, "..", "brain.config.json"))));
  for (const k of Object.keys(process.env).filter((k) => /^(BRAIN_|TYPESAFE_|CLAUDE_CONFIG_DIR$)/.test(k)).sort())
    h.update(`${k}=${process.env[k]};`);
  return join(pasta(), `${h.digest("hex").slice(0, 16)}.sock`);
}

function subir(caminho: string): void {
  const log = openSync(caminho.replace(/sock$/, "log"), "a", 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, BRAIN_SOCKET: caminho };
  delete env.CLAUDE_CODE_SESSION_ID; // é de uma sessão só; cada conexão diz a sua
  const filho = spawn(process.execPath, [...process.execArgv, join(DIST, "servidor.js")], {
    cwd: join(DIST, ".."), detached: true, stdio: ["ignore", log, log], env,
  });
  filho.on("error", (err) => console.error("[brain] não consegui subir o processo compartilhado:", err.message));
  filho.unref();
  closeSync(log);
}

interface Pendente { linha: string; repetiu: boolean; repete: boolean }
const pendentes = new Map<string, Pendente>();
let inicio: string | undefined; // o `initialize` do cliente, reapresentado a cada reconexão
let iniciado: string | undefined; // o `notifications/initialized`
let inicioRespondido = false;
let socket: Socket | undefined;
let conectando = false;
let saindo = false;

const chave = (id: unknown): string => JSON.stringify(id);
const responder = (linha: string): void => void process.stdout.write(linha + "\n");
function falhar(k: string, motivo: string): void {
  if (!pendentes.delete(k)) return;
  responder(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(k), error: { code: -32000, message: motivo } }));
}

/** Junta pedaços em linhas inteiras. Em bytes: um acento pode vir partido entre dois pedaços. */
function emLinhas(usar: (linha: string) => void): (pedaco: Buffer) => void {
  let partes: Buffer[] = [];
  return (pedaco) => {
    let de = 0;
    for (let i; (i = pedaco.indexOf(10, de)) >= 0; de = i + 1) {
      partes.push(pedaco.subarray(de, i));
      const linha = Buffer.concat(partes).toString("utf8").trim();
      partes = [];
      if (linha) usar(linha);
    }
    if (de < pedaco.length) partes.push(pedaco.subarray(de));
  };
}

const tentar = (caminho: string): Promise<Socket | null> =>
  new Promise((ok) => {
    const s = createConnection(caminho);
    s.once("connect", () => { s.removeAllListeners("error"); ok(s); });
    s.once("error", () => ok(null));
  });

async function abrir(): Promise<void> {
  if (conectando || socket || saindo) return;
  conectando = true;
  try {
    const limite = Date.now() + ESPERA_MS;
    let proximaSubida = 0;
    while (!saindo) {
      const caminho = socketDaVez();
      const s = await tentar(caminho);
      if (s) return void ligar(s);
      if (Date.now() > limite) throw new Error(`o processo compartilhado não respondeu em ${ESPERA_MS / 1000} s; veja ${caminho.replace(/sock$/, "log")}`);
      // Subir de novo só de tempos em tempos: quem chega com outro já no ar sai sozinho, pela trava.
      if (Date.now() >= proximaSubida) { subir(caminho); proximaSubida = Date.now() + 5_000; }
      await new Promise((r) => setTimeout(r, 100));
    }
  } catch (err) {
    const motivo = `brain indisponível: ${(err as Error).message}`;
    console.error(`[brain] ${motivo}`);
    for (const k of [...pendentes.keys()]) falhar(k, motivo);
  } finally {
    conectando = false;
  }
}

function ligar(s: Socket): void {
  socket = s;
  let engolir = false; // a resposta do `initialize` reapresentado não é do cliente
  const kInicio = inicio && chave(JSON.parse(inicio).id);
  s.on("data", emLinhas((linha) => {
    let m: { id?: unknown; method?: unknown };
    try { m = JSON.parse(linha); } catch { return; }
    if (m.id !== undefined && m.method === undefined) {
      const k = chave(m.id);
      if (k === kInicio && engolir) { engolir = false; return; }
      if (k === kInicio) inicioRespondido = true;
      pendentes.delete(k);
    }
    responder(linha);
  }));
  s.on("error", () => s.destroy());
  s.on("close", () => {
    socket = undefined;
    if (saindo) return;
    console.error("[brain] o processo compartilhado caiu; reconectando");
    for (const [k, p] of [...pendentes]) {
      if (!p.repete) falhar(k, "o brain caiu no meio desta gravação e ela pode ter sido feita; confira antes de repetir");
      else if (p.repetiu) falhar(k, "o brain caiu duas vezes nesta chamada");
      else p.repetiu = true;
    }
    if (pendentes.size) void abrir(); // sem nada pendente, a próxima chamada reconecta
  });

  s.write(JSON.stringify({ sessao: process.env.CLAUDE_CODE_SESSION_ID ?? "" }) + "\n");
  if (inicio && inicioRespondido) {
    engolir = true;
    s.write(inicio + "\n");
    if (iniciado) s.write(iniciado + "\n");
  }
  for (const p of pendentes.values()) s.write(p.linha + "\n");
}

process.stdin.on("data", emLinhas((linha) => {
  let m: { id?: unknown; method?: string; params?: { name?: string } };
  try { m = JSON.parse(linha); } catch { return; }
  if (m.method === "initialize") inicio = linha;
  if (m.method === "notifications/initialized") iniciado = linha;
  if (m.id !== undefined && m.method) {
    const repete = !(m.method === "tools/call" && NAO_REPETE.has(m.params?.name ?? ""));
    pendentes.set(chave(m.id), { linha, repetiu: false, repete });
  }
  if (socket) socket.write(linha + "\n");
  else if (m.id !== undefined) void abrir(); // `ligar` manda tudo o que estiver pendente
}));
process.stdin.on("end", () => {
  saindo = true;
  socket?.end();
  process.exit(0);
});
