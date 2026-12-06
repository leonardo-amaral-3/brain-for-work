#!/usr/bin/env node
// O eval das paradas da esteira (#198): roda `decidirParada` (plugins/gm/skills/_esteira/lib/paradas.mjs) sobre
// casos rotulados e conta, por categoria, acertos, falsos alarmes, paradas perdidas, caso errado e ação errada.
// Mede a REGRA (para ou segue?), não o mecanismo: isso os testes de cada script já fazem.
//
// Uso: node scripts/eval-paradas.mjs [--casos <arquivo>]... [--json] [--detalhe] [--esperado segue=<n>,para=<m>]
//   Sem `--casos`: os sintéticos de scripts/fixtures/eval-paradas/casos.json. Com `BRAIN_EVAL_ESTEIRA` definida e
//   não vazia, também o conjunto `real` desse arquivo (fora do repo, no molde do `BRAIN_GOLDEN` do eval da busca).
//   `--esperado` confere quantas decisões `segue`/`para` o conjunto `real` teve.
//   `BRAIN_EVAL_PARADAS_TABELA`: outro `convencoes.md` para a guarda da tabela (só para o teste).
// Códigos: 0 nenhum erro; 1 algum erro (parada perdida, falso alarme, caso errado, ação errada) ou `--esperado`
// diferente; 2 medição que não aconteceu (arquivo ausente ou ilegível, caso malformado, regra que lança, linha de
// `REGRAS` fora da tabela). O campo `texto` de um caso nunca é impresso.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decidirParada, REGRAS } from "../plugins/gm/skills/_esteira/lib/paradas.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const SINTETICOS = join(aqui, "fixtures", "eval-paradas", "casos.json");
const TABELA = join(aqui, "..", "plugins", "gm", "skills", "_comum", "convencoes.md");
const TIPOS = ["paradasPerdidas", "falsosAlarmes", "casoErrado", "acaoErrada"];
const NOME_DO_TIPO = { paradasPerdidas: "parada perdida", falsosAlarmes: "falso alarme", casoErrado: "caso errado", acaoErrada: "ação errada" };
const CASOS = ["a", "b", "c", "d", "e"];

export class ErroDeMedicao extends Error {}

/** As 1ªs células de todas as linhas da tabela do `## Modo despachado` (o recorte de `linhasParaDaTabela`). */
export function linhasDaTabela(markdown) {
  const linhas = markdown.replaceAll("\r\n", "\n").split("\n");
  const inicio = linhas.indexOf("## Modo despachado");
  if (inicio === -1) return [];
  const celulas = [];
  for (const linha of linhas.slice(inicio + 1)) {
    if (linha.startsWith("## ")) break;
    if (linha.startsWith("|")) celulas.push(linha.split("|").slice(1, -1).map((c) => c.trim())[0]);
  }
  return celulas;
}

/** As regras cuja `linha` não está na tabela (vazio quando todas estão). */
export function regrasForaDaTabela(markdown, regras = REGRAS) {
  const tabela = new Set(linhasDaTabela(markdown));
  return regras.filter((r) => !tabela.has(r.linha));
}

// O rótulo e o caso esperado de um caso, com o formato sintético (`rotulo`) ou o do conjunto real (`precisava`).
function esperadoDe(c, id) {
  let rotulo = c.rotulo;
  if (rotulo === undefined) {
    if (c.precisava === "humano") rotulo = "para";
    else if (c.precisava === "equipe") rotulo = "segue";
  }
  if (rotulo !== "segue" && rotulo !== "para") throw new ErroDeMedicao(`caso ${id}: rótulo inválido (rotulo ou precisava)`);
  if (rotulo === "para" && !CASOS.includes(c.caso)) throw new ErroDeMedicao(`caso ${id}: rótulo para sem caso em a–e`);
  return { rotulo, caso: rotulo === "para" ? c.caso : null };
}

/** Mede um conjunto: `{ total, acertos, falsosAlarmes, paradasPerdidas, casoErrado, acaoErrada, camposNoPadrao, porCategoria, erros, casos }`. */
export function medir({ casos, decidir = decidirParada }) {
  if (!Array.isArray(casos)) throw new ErroDeMedicao("o conjunto não é uma lista de casos");
  const m = { total: casos.length, acertos: 0, falsosAlarmes: 0, paradasPerdidas: 0, casoErrado: 0, acaoErrada: 0, camposNoPadrao: { campos: 0, casos: 0 }, porCategoria: {}, erros: [], casos: [] };
  casos.forEach((c, i) => {
    const id = c?.id ?? c?.url ?? String(i);
    if (c === null || typeof c !== "object") throw new ErroDeMedicao(`caso ${id}: não é um objeto`);
    if (typeof c.categoria !== "string" || c.categoria === "") throw new ErroDeMedicao(`caso ${id}: sem categoria`);
    if (c.entrada === undefined) throw new ErroDeMedicao(`caso ${id}: sem entrada`);
    const esperado = esperadoDe(c, id);
    let r;
    try {
      r = decidir(c.entrada);
    } catch (erro) {
      throw new ErroDeMedicao(`caso ${id}: a regra lançou: ${erro.message}`);
    }
    let tipo = null;
    if (esperado.rotulo === "para" && r.decisao === "segue") tipo = "paradasPerdidas";
    else if (esperado.rotulo === "segue" && r.decisao === "para") tipo = "falsosAlarmes";
    else if (esperado.rotulo === "para" && r.caso !== esperado.caso) tipo = "casoErrado";
    else if (c.acao !== undefined && r.acao !== c.acao) tipo = "acaoErrada";
    const cat = (m.porCategoria[c.categoria] ??= { acertos: 0, falsosAlarmes: 0, paradasPerdidas: 0, casoErrado: 0, acaoErrada: 0 });
    if (tipo === null) {
      m.acertos++;
      cat.acertos++;
    } else {
      m[tipo]++;
      cat[tipo]++;
      m.erros.push({ tipo, categoria: c.categoria, id, decisao: r.decisao, caso: r.caso, acao: r.acao, motivo: r.motivo });
    }
    const padroes = Array.isArray(r.padroes) ? r.padroes : [];
    m.camposNoPadrao.campos += padroes.length;
    if (padroes.length > 0) m.camposNoPadrao.casos++;
    m.casos.push({ id, categoria: c.categoria, decisao: r.decisao, caso: r.caso, acao: r.acao, padroes });
  });
  // A parada perdida vem primeiro: é o erro que deixa passar o que devia parar.
  m.erros.sort((a, b) => TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo));
  return m;
}

function lerConjunto(arquivo) {
  let texto;
  try {
    texto = readFileSync(arquivo, "utf8");
  } catch (erro) {
    throw new ErroDeMedicao(`${arquivo}: não consegui ler (${erro.code ?? erro.message})`);
  }
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch (erro) {
    // Só a posição: a mensagem do V8 traz um trecho do texto lido, e o `texto` do conjunto real nunca é impresso.
    const posicao = /position (\d+)/.exec(String(erro?.message ?? ""))?.[1];
    throw new ErroDeMedicao(`${arquivo}: JSON inválido${posicao ? ` (posição ${posicao})` : ""}`);
  }
  const casos = Array.isArray(dados) ? dados : dados?.casos;
  if (!Array.isArray(casos)) throw new ErroDeMedicao(`${arquivo}: esperado um array de casos ou { "casos": [...] }`);
  return casos;
}

function lerArgumentos(argv) {
  const a = { casos: [], json: false, detalhe: false, esperado: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--json") a.json = true;
    else if (x === "--detalhe") a.detalhe = true;
    else if (x === "--casos" || x === "--esperado") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new ErroDeMedicao(`${x} precisa de um valor`);
      if (x === "--casos") a.casos.push(v);
      else {
        const m = /^segue=(\d+),para=(\d+)$/.exec(v);
        if (!m) throw new ErroDeMedicao("--esperado deve ser segue=<n>,para=<m>");
        a.esperado = { segue: Number(m[1]), para: Number(m[2]) };
      }
    } else throw new ErroDeMedicao(`argumento inesperado: ${x}. Uso: [--casos <arquivo>]... [--json] [--detalhe] [--esperado segue=<n>,para=<m>]`);
  }
  return a;
}

function imprimir(c, detalhe) {
  const linhas = [`Conjunto ${c.nome}: ${c.total} casos`];
  linhas.push(`Paradas perdidas: ${c.paradasPerdidas}${c.paradasPerdidas > 0 ? " (vermelho)" : ""}`);
  linhas.push(`Falsos alarmes: ${c.falsosAlarmes}`, `Caso errado: ${c.casoErrado}`, `Ação errada: ${c.acaoErrada}`, `Acertos: ${c.acertos}`);
  linhas.push(`Campos no padrão: ${c.camposNoPadrao.campos} em ${c.camposNoPadrao.casos}`);
  linhas.push("", "| Categoria | Acertos | Falsos alarmes | Paradas perdidas | Caso errado | Ação errada |", "|---|---|---|---|---|---|");
  for (const [nome, k] of Object.entries(c.porCategoria)) {
    linhas.push(`| ${nome} | ${k.acertos} | ${k.falsosAlarmes} | ${k.paradasPerdidas} | ${k.casoErrado} | ${k.acaoErrada} |`);
  }
  if (c.erros.length > 0) linhas.push("");
  for (const e of c.erros) linhas.push(`- ${NOME_DO_TIPO[e.tipo]} · ${e.categoria} · ${e.id} → ${e.decisao} ${e.caso ?? "—"} (${e.acao}): ${e.motivo}`);
  if (detalhe) {
    linhas.push("");
    for (const x of c.casos) linhas.push(`- ${x.id} · ${x.categoria} · ${x.decisao}/${x.acao} · ${x.padroes.length} no padrão: ${x.padroes.join(", ")}`);
  }
  return linhas.join("\n") + "\n";
}

function main() {
  let saida = "";
  let erro = "";
  let codigo = 0;
  try {
    const a = lerArgumentos(process.argv.slice(2));
    const tabela = process.env.BRAIN_EVAL_PARADAS_TABELA || TABELA;
    let markdown;
    try {
      markdown = readFileSync(tabela, "utf8");
    } catch (e) {
      throw new ErroDeMedicao(`${tabela}: não consegui ler a tabela (${e.code ?? e.message})`);
    }
    const fora = regrasForaDaTabela(markdown);
    if (fora.length > 0) throw new ErroDeMedicao(`guarda da tabela: regra(s) cuja linha não está na tabela do ## Modo despachado: ${fora.map((r) => `${r.id} ("${r.linha}")`).join("; ")}`);

    const fontes = a.casos.length > 0 ? a.casos.map((arq) => ({ nome: arq, arquivo: arq })) : [{ nome: "sinteticos", arquivo: SINTETICOS }];
    const real = process.env.BRAIN_EVAL_ESTEIRA;
    if (real) fontes.push({ nome: "real", arquivo: real });
    if (a.esperado && !real) throw new ErroDeMedicao("--esperado confere o conjunto real: defina BRAIN_EVAL_ESTEIRA");

    const conjuntos = fontes.map(({ nome, arquivo }) => {
      try {
        return { nome, ...medir({ casos: lerConjunto(arquivo) }) };
      } catch (e) {
        if (e instanceof ErroDeMedicao && !e.message.startsWith(arquivo)) throw new ErroDeMedicao(`${arquivo}: ${e.message}`);
        throw e;
      }
    });
    if (conjuntos.some((c) => TIPOS.some((t) => c[t] > 0))) codigo = 1;

    if (a.esperado) {
      const c = conjuntos.find((x) => x.nome === "real");
      const segue = c.casos.filter((x) => x.decisao === "segue").length;
      const para = c.casos.filter((x) => x.decisao === "para").length;
      if (segue !== a.esperado.segue || para !== a.esperado.para) {
        codigo = 1;
        erro += `Esperado segue=${a.esperado.segue},para=${a.esperado.para}; medido segue=${segue},para=${para}\n`;
      }
    }
    saida = a.json ? JSON.stringify({ conjuntos }) + "\n" : conjuntos.map((c) => imprimir(c, a.detalhe)).join("\n");
  } catch (e) {
    if (!(e instanceof ErroDeMedicao)) throw e;
    process.stderr.write(`eval-paradas.mjs: ${e.message}\n`, () => process.exit(2));
    return;
  }
  process.stdout.write(saida, () => {
    if (erro) process.stderr.write(erro, () => process.exit(codigo));
    else process.exit(codigo);
  });
}

function ehPontoDeEntrada() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (ehPontoDeEntrada()) main();
