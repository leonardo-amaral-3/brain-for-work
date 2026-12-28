// O lado do processo compartilhado: garante que só existe um, abre o socket e atende as sessões.
import { chmodSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { DatabaseSync } from "node:sqlite";

/** Sem sessão conectada por este tempo, o processo se encerra. A próxima sessão sobe outro. */
const OCIOSO_MS = Number(process.env.BRAIN_OCIOSO_MS) || 10 * 60_000;
/** Código de saída de quem perdeu a corrida para subir: outro processo já atende. */
const JA_EXISTE = 3;

/**
 * A trava de "só um": uma transação exclusiva aberta enquanto o processo viver. Quem a solta na morte é o
 * sistema operacional, então não há arquivo de pid velho para conferir nem para apagar por engano.
 * Chamada antes de carregar índice e modelo: quem perde a corrida sai sem gastar memória.
 */
let trava: DatabaseSync | undefined;
export function travarOuSair(caminho: string): void {
  try {
    trava = new DatabaseSync(`${caminho}.trava`);
    trava.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE");
  } catch {
    process.exit(JA_EXISTE);
  }
}

type Conectar = (socket: Socket, sessao: string | undefined) => Promise<() => void>;

export async function atender(caminho: string, conectar: Conectar): Promise<void> {
  let abertas = 0;
  let relogio: NodeJS.Timeout | undefined;
  const descansar = (): void => {
    clearTimeout(relogio);
    if (abertas === 0) relogio = setTimeout(() => process.exit(0), OCIOSO_MS);
  };

  const servidor = createServer((socket) => {
    abertas++;
    clearTimeout(relogio);
    let fechar: (() => void) | undefined;
    let morto = false;
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      morto = true;
      abertas--;
      fechar?.();
      descansar();
    });

    // A primeira linha é da ponte, não do MCP: diz de qual sessão é a conexão.
    let lido = Buffer.alloc(0);
    const apresentar = (pedaco: Buffer): void => {
      lido = Buffer.concat([lido, pedaco]);
      const fim = lido.indexOf(10);
      if (fim < 0) return void (lido.length > 4096 && socket.destroy());
      socket.off("data", apresentar);
      socket.pause();
      let sessao: unknown;
      try {
        sessao = JSON.parse(lido.toString("utf8", 0, fim)).sessao;
      } catch {
        return void socket.destroy();
      }
      const resto = lido.subarray(fim + 1);
      if (resto.length) socket.unshift(resto);
      conectar(socket, typeof sessao === "string" ? sessao : "")
        .then((f) => {
          fechar = f;
          if (morto) f();
          else socket.resume();
        })
        .catch((err) => {
          console.error("[brain] conexão recusada:", err);
          socket.destroy();
        });
    };
    socket.on("data", apresentar);
  });

  // Com a trava na mão, um socket que já esteja no disco é de um processo morto.
  rmSync(caminho, { force: true });
  await new Promise<void>((ok, falhou) => servidor.once("error", falhou).listen(caminho, ok));
  chmodSync(caminho, 0o600);
  descansar();
}
