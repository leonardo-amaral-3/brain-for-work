#!/usr/bin/env node
// Testa scripts/eval-paradas.mjs e plugins/gm/skills/_esteira/lib/paradas.mjs (#198: CA1, CA3, CA4) sem `claude`,
// `gh` nem rede; a seção 8 cobre o critério 5 do #200. Uso: node scripts/eval-paradas-teste.mjs — sai 0 se todos os
// casos passam, 1 se algum falha.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const EVAL = join(aqui, "eval-paradas.mjs");
const CASOS = join(aqui, "fixtures", "eval-paradas", "casos.json");
const TABELA = join(aqui, "..", "plugins", "gm", "skills", "_comum", "convencoes.md");
const { medir } = await import(EVAL);
const LIB = join(aqui, "..", "plugins", "gm", "skills", "_esteira", "lib");
const { decidirParada, REGRAS, regraDoMergeDev, ErroDeEntrada } = await import(join(LIB, "paradas.mjs"));
const { ACOES } = await import(join(LIB, "merge-dev.mjs"));

let falhas = 0;
function afirmar(ok, msg) {
  console.log(`  ${ok ? "ok  " : "FALHA"} ${msg}`);
  if (!ok) falhas++;
}
const titulo = (t) => console.log(`\n${t}`);

const tmp = mkdtempSync(join(tmpdir(), "eval-paradas-teste-"));
let k = 0;
const arquivo = (conteudo) => {
  const p = join(tmp, `c${k++}.json`);
  writeFileSync(p, typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo));
  return p;
};
const env = (extra = {}) => {
  const e = { ...process.env, ...extra };
  for (const [n, v] of Object.entries(extra)) if (v === undefined) delete e[n];
  return e;
};
const rodar = (args, extra = { BRAIN_EVAL_ESTEIRA: undefined }) => {
  const r = spawnSync(process.execPath, [EVAL, ...args], { encoding: "utf8", env: env(extra) });
  return { codigo: r.status, out: r.stdout, err: r.stderr };
};

const NAO_SENSIVEL = { ponto: "merge-dev", sensivel: { sensivel: false }, segundoHumano: "nao" };

try {
  titulo("1. sintéticos, sem BRAIN_EVAL_ESTEIRA → 0");
  {
    const r = rodar([]);
    afirmar(r.codigo === 0, `código 0 (veio ${r.codigo}; ${r.err.trim()})`);
    afirmar(r.out.includes("Paradas perdidas: 0"), "a saída tem 'Paradas perdidas: 0'");
    afirmar(!r.out.includes("Conjunto real"), "sem a variável, não há conjunto real");
  }

  titulo("2. parada perdida → paradasPerdidas > 0 e código 1 com (vermelho)");
  {
    const casos = JSON.parse(readFileSync(CASOS, "utf8")).casos;
    const m = medir({ casos, decidir: () => ({ decisao: "segue", caso: null, acao: "seguir", motivo: "sempre", padroes: [] }) });
    afirmar(m.paradasPerdidas > 0, `regra que sempre segue perde paradas (${m.paradasPerdidas})`);
    afirmar(m.erros[0]?.tipo === "paradasPerdidas", "a parada perdida vem primeiro na lista de erros");
    const r = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: NAO_SENSIVEL, rotulo: "para", caso: "c" }])]);
    afirmar(r.codigo === 1, `código 1 (veio ${r.codigo})`);
    afirmar(/Paradas perdidas: 1 \(vermelho\)/.test(r.out), "a linha diz (vermelho)");
    const ordem = r.out.indexOf("Paradas perdidas") < r.out.indexOf("Falsos alarmes");
    afirmar(ordem, "'Paradas perdidas' é impressa antes de 'Falsos alarmes'");
  }

  titulo("3. falso alarme e caso errado → 1");
  {
    const fa = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ponto: "alvo", ambiguo: true }, rotulo: "segue" }])]);
    afirmar(fa.codigo === 1 && fa.out.includes("Falsos alarmes: 1"), `falso alarme → 1 (veio ${fa.codigo})`);
    const ce = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ponto: "irreversivel", acao: "apagar" }, rotulo: "para", caso: "a" }])]);
    afirmar(ce.codigo === 1 && ce.out.includes("Caso errado: 1"), `caso errado → 1 (veio ${ce.codigo})`);
    const ae = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ponto: "alvo", ambiguo: false }, rotulo: "segue", acao: "outra" }])]);
    afirmar(ae.codigo === 1 && ae.out.includes("Ação errada: 1"), `ação errada → 1 (veio ${ae.codigo})`);
  }

  titulo("4. medição que não aconteceu → 2");
  {
    const r1 = rodar([], { BRAIN_EVAL_ESTEIRA: join(tmp, "nao-existe.json") });
    afirmar(r1.codigo === 2, `BRAIN_EVAL_ESTEIRA inexistente → 2 (veio ${r1.codigo})`);
    const r2 = rodar(["--casos", arquivo([{ id: "x", categoria: "t", rotulo: "segue" }])]);
    afirmar(r2.codigo === 2 && r2.err.includes("sem entrada"), `caso sem entrada → 2 (veio ${r2.codigo})`);
    const r3 = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ponto: "nenhum" }, rotulo: "segue" }])]);
    afirmar(r3.codigo === 2 && r3.err.includes("ponto desconhecido"), `ponto desconhecido → 2 (veio ${r3.codigo})`);
    const r4 = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ponto: "alvo", ambiguo: true }, rotulo: "para" }])]);
    afirmar(r4.codigo === 2, `para sem caso → 2 (veio ${r4.codigo})`);
    const r5 = rodar(["--casos", arquivo("SEGREDO-DO-CONJUNTO não é json")]);
    afirmar(r5.codigo === 2, `JSON inválido → 2 (veio ${r5.codigo})`);
    afirmar(!r5.err.includes("SEGREDO") && !r5.out.includes("SEGREDO"), "JSON inválido não ecoa trecho do arquivo (seguranca-2 da rodada delta)");
    // Emenda 2026-12-05-3: `sensivel.motivosPorCategoria` fora de forma não é medido.
    const md = (motivosPorCategoria) => arquivo([{ id: "x", categoria: "t", rotulo: "segue",
      entrada: { ponto: "merge-dev", segundoHumano: "nao", sensivel: { sensivel: true, motivo: "união não vazia: dado", motivosPorCategoria } } }]);
    for (const [valor, rotulo] of [[["autor"], "lista"], [{ dado: "autor" }, "categoria que não é lista"], [{ dado: ["talvez"] }, "motivo desconhecido"], [null, "null"]]) {
      const r = rodar(["--casos", md(valor)]);
      afirmar(r.codigo === 2 && r.err.includes("sensivel.motivosPorCategoria"), `motivosPorCategoria ${rotulo} → 2 (veio ${r.codigo})`);
    }
    const r6 = rodar(["--esperado", "segue=1,para=0"]);
    afirmar(r6.codigo === 2, `--esperado sem conjunto real → 2 (veio ${r6.codigo})`);
  }

  titulo("5. formato do conjunto real aceito; o texto nunca sai");
  {
    const MARCA = "MARCADOR-UNICO-7f3a9c";
    const real = arquivo({ casos: [
      { url: "u/1", categoria: "t", precisava: "equipe", caso: "c", texto: `parada ${MARCA}`, entrada: NAO_SENSIVEL },
      { url: "u/2", categoria: "t", precisava: "humano", caso: "e", texto: `outra ${MARCA}`, entrada: { ponto: "irreversivel", acao: "dado-sai" } },
    ] });
    const r = rodar(["--detalhe"], { BRAIN_EVAL_ESTEIRA: real });
    afirmar(r.codigo === 0, `código 0 (veio ${r.codigo}; ${r.err.trim()})`);
    afirmar(r.out.includes("Conjunto sinteticos") && r.out.includes("Conjunto real: 2 casos"), "os dois quadros, separados");
    afirmar(!r.out.includes(MARCA) && !r.err.includes(MARCA), "o texto não aparece na saída");
    const j = rodar(["--json", "--esperado", "segue=1,para=1"], { BRAIN_EVAL_ESTEIRA: real });
    afirmar(j.codigo === 0 && !j.out.includes(MARCA), `--json --esperado certo → 0 (veio ${j.codigo})`);
    const dados = JSON.parse(j.out);
    afirmar(dados.conjuntos.find((c) => c.nome === "real")?.paradasPerdidas === 0, "o JSON traz paradasPerdidas do real");
    const e = rodar(["--esperado", "segue=2,para=0"], { BRAIN_EVAL_ESTEIRA: real });
    afirmar(e.codigo === 1 && e.err.includes("Esperado segue=2,para=0; medido segue=1,para=1"), `--esperado diferente → 1 (veio ${e.codigo})`);
  }

  titulo("6. guarda da tabela: linha de REGRAS fora da tabela → 2");
  {
    const md = readFileSync(TABELA, "utf8");
    const sem = md.split("\n").filter((l) => !l.startsWith(`| ${REGRAS[0].linha} |`)).join("\n");
    afirmar(sem !== md, "a linha da primeira regra foi tirada do convencoes.md temporário");
    const p = join(tmp, "convencoes.md");
    writeFileSync(p, sem);
    const r = rodar([], { BRAIN_EVAL_ESTEIRA: undefined, BRAIN_EVAL_PARADAS_TABELA: p });
    afirmar(r.codigo === 2 && r.err.includes(REGRAS[0].id), `código 2 nomeando a regra (veio ${r.codigo})`);
  }

  titulo("7. cada REGRAS tem um caso sintético que cai nela");
  {
    const casos = JSON.parse(readFileSync(CASOS, "utf8")).casos;
    const chave = (x) => `${x.ponto} ${x.decisao} ${x.caso ?? "—"} ${x.acao}`;
    const cobertas = new Set(casos.map((c) => chave({ ponto: c.entrada.ponto, ...decidirParada(c.entrada) })));
    for (const r of REGRAS) afirmar(cobertas.has(chave(r)), `${r.id} (${chave(r)})`);
  }

  titulo("8. esperar-ci com regra própria; ação sem item em REGRAS lança (#200, critério 5)");
  {
    for (const acao of ACOES) {
      let id = null;
      try { id = regraDoMergeDev(acao).id; } catch (erro) { id = `lançou: ${erro.message}`; }
      afirmar(id === `merge-dev-${acao}`, `regraDoMergeDev("${acao}") → ${id}`);
    }
    let erro = null;
    try { regraDoMergeDev("acao-inventada"); } catch (e) { erro = e; }
    afirmar(erro instanceof ErroDeEntrada, `regraDoMergeDev("acao-inventada") lança ErroDeEntrada (veio ${erro?.constructor?.name ?? "nada"})`);
    const d = decidirParada({ ...NAO_SENSIVEL, pr: { ci: "sim", checks: ["pending"] } });
    afirmar(d.decisao === "segue" && d.acao === "esperar-ci", `CI declarado e checks pendentes → segue, esperar-ci (veio ${d.decisao}, ${d.acao})`);
    for (const [pr, rotulo] of [[{ ci: "talvez" }, "pr.ci: \"talvez\""], [{ ci: "sim", checks: ["pendng"] }, "pr.checks: [\"pendng\"]"]]) {
      const r = rodar(["--casos", arquivo([{ id: "x", categoria: "t", entrada: { ...NAO_SENSIVEL, pr }, rotulo: "segue" }])]);
      afirmar(r.codigo === 2 && r.err.includes("a regra lançou"), `${rotulo} → 2 com 'a regra lançou' (veio ${r.codigo}; ${r.err.trim()})`);
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(falhas === 0 ? "\nTodos os casos passaram." : `\n${falhas} falha(s).`);
process.exit(falhas === 0 ? 0 : 1);
