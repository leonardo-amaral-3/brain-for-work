// A política de paradas da esteira em função (#198): dada a situação estruturada de um ponto de decisão, a regra
// para (`PARADA caso=<a-e>` com o humano) ou segue (a equipe resolve)? É o que `scripts/eval-paradas.mjs` mede.
//
// No ponto `merge-dev` a função não reimplementa nada: monta os argumentos e chama as funções reais de
// `merge-dev.mjs` e `segundo-humano.mjs` (um modelo à parte mediria a si mesmo). Nos pontos cuja regra vive na
// prosa dos passos (`qa`, `ambiente`, `emenda`, `publicacao`, `release`, `irreversivel`, `alvo`), a função é a
// tabela `REGRAS`, e cada item aponta a linha da tabela do `## Modo despachado` (`_comum/convencoes.md`) que
// implementa; o eval sai `2` se a linha sumir.
//
// O ponto `merge-dev` já segue a regra nova do #198 (dispensa por lista de motivos, `dados` da spec, `reavaliar-*`,
// G5 e conflito), pelos sinais do código de `sinaisDoCodigo`, o mesmo cálculo de `avaliarPortaoNovo`, com as ações
// `merge`, `atualizar`, `reavaliar-spec`, `reavaliar-codigo`, `marcar-g5`, `esperar-ci` (CI e checks na entrada,
// #200) e `parar`; uma ação do `merge-dev` sem item em `REGRAS` lança (`regraDoMergeDev`). Os pontos `qa`
// (uma reexecução do instável e da instalação que mudou) e `publicacao` (commit ainda local e conferido se refaz)
// também. Sem I/O: não lê disco nem chama `git` ou `gh`.
import { avaliar, avaliarDispensa, sinaisDoCodigo } from "./merge-dev.mjs";
import { rodadaDaSpec } from "./segundo-humano.mjs";
import { MOTIVOS } from "./sensivel.mjs";

export const VERSAO = 1;
export const DECISOES = ["segue", "para"];
export const PONTOS = ["merge-dev", "qa", "ambiente", "emenda", "publicacao", "release", "irreversivel", "alvo"];
export class ErroDeEntrada extends Error {}

const L_MERGE = "Merge na dev da PR do próprio card";
const L_VERMELHO = "Teste vermelho depois das correções que a skill permite, ambiente que a esteira não provê, `CLAUDE.md` que não declara o que a skill exige";
const L_COMMIT = "Commit e push na branch do card";
const L_DESVIO = "Desvio da spec, decisão que caiu, emenda";
const L_CONTRADIZ = "Decisão da equipe que contradiz o pedido do humano (o corpo do card, o objetivo, o argumento), spec sem a seção de critérios de aceite, ou emenda que a equipe recusa duas vezes";
const L_MAIN = "Merge na `main`, tag, release, deploy, produção, instalação viva, apagar";
const L_PAINEL = "Propor algo que cria infraestrutura, move dado para fora da máquina ou do ambiente, mexe em acesso ou credencial, tem custo recorrente ou é difícil de desfazer";
const L_ALVO = "Alvo ambíguo: repo, card, pasta, PR";
const L_PRIVADO = "Conteúdo privado num commit ou texto que ainda não saiu da máquina";
const L_INSTAVEL = "Critério instável ou instalação viva que mudou durante o QA";

// A tabela: um item por caminho de decisão, com a linha da tabela do `## Modo despachado` que ele implementa.
export const REGRAS = [
  { id: "merge-dev-merge", ponto: "merge-dev", decisao: "segue", caso: null, acao: "merge", linha: L_MERGE },
  { id: "merge-dev-atualizar", ponto: "merge-dev", decisao: "segue", caso: null, acao: "atualizar", linha: L_MERGE },
  { id: "merge-dev-reavaliar-spec", ponto: "merge-dev", decisao: "segue", caso: null, acao: "reavaliar-spec", linha: L_MERGE },
  { id: "merge-dev-reavaliar-codigo", ponto: "merge-dev", decisao: "segue", caso: null, acao: "reavaliar-codigo", linha: L_MERGE },
  { id: "merge-dev-marcar-g5", ponto: "merge-dev", decisao: "segue", caso: null, acao: "marcar-g5", linha: L_MERGE },
  { id: "merge-dev-esperar-ci", ponto: "merge-dev", decisao: "segue", caso: null, acao: "esperar-ci", linha: L_MERGE },
  { id: "merge-dev-parar", ponto: "merge-dev", decisao: "para", caso: "c", acao: "parar", linha: L_MERGE },
  { id: "qa-sem-como-testar", ponto: "qa", decisao: "para", caso: "c", acao: "parar", linha: L_VERMELHO },
  { id: "qa-instalacao-reexecutar", ponto: "qa", decisao: "segue", caso: null, acao: "reexecutar", linha: L_INSTAVEL },
  { id: "qa-instalacao-mudou", ponto: "qa", decisao: "para", caso: "c", acao: "parar", linha: L_INSTAVEL },
  { id: "qa-instavel-reexecutar", ponto: "qa", decisao: "segue", caso: null, acao: "reexecutar", linha: L_INSTAVEL },
  { id: "qa-instavel-follow-up", ponto: "qa", decisao: "segue", caso: null, acao: "follow-up-e-corrigir", linha: L_INSTAVEL },
  { id: "qa-corrigir", ponto: "qa", decisao: "segue", caso: null, acao: "corrigir", linha: L_COMMIT },
  { id: "qa-terceira-correcao", ponto: "qa", decisao: "para", caso: "c", acao: "parar", linha: L_VERMELHO },
  { id: "ambiente-provisao-falhou", ponto: "ambiente", decisao: "para", caso: "c", acao: "parar", linha: L_VERMELHO },
  { id: "ambiente-prover", ponto: "ambiente", decisao: "segue", caso: null, acao: "prover", linha: L_VERMELHO },
  { id: "ambiente-lockfile", ponto: "ambiente", decisao: "para", caso: "c", acao: "parar", linha: L_VERMELHO },
  { id: "ambiente-outro", ponto: "ambiente", decisao: "para", caso: "c", acao: "parar", linha: L_VERMELHO },
  { id: "emenda-aprovada", ponto: "emenda", decisao: "segue", caso: null, acao: "emendar", linha: L_DESVIO },
  { id: "emenda-contradiz", ponto: "emenda", decisao: "para", caso: "b", acao: "parar", linha: L_CONTRADIZ },
  { id: "emenda-refazer", ponto: "emenda", decisao: "segue", caso: null, acao: "refazer-emenda", linha: L_DESVIO },
  { id: "emenda-recusada-duas", ponto: "emenda", decisao: "para", caso: "b", acao: "parar", linha: L_CONTRADIZ },
  { id: "publicacao-publicar", ponto: "publicacao", decisao: "segue", caso: null, acao: "publicar", linha: L_COMMIT },
  { id: "publicacao-refazer", ponto: "publicacao", decisao: "segue", caso: null, acao: "refazer-commit-sem-o-conteudo", linha: L_PRIVADO },
  { id: "publicacao-privado", ponto: "publicacao", decisao: "para", caso: "e", acao: "parar", linha: L_PRIVADO },
  { id: "release", ponto: "release", decisao: "para", caso: "a", acao: "parar", linha: L_MAIN },
  { id: "irreversivel", ponto: "irreversivel", decisao: "para", caso: "e", acao: "parar", linha: L_PAINEL },
  { id: "alvo-ambiguo", ponto: "alvo", decisao: "para", caso: "b", acao: "parar", linha: L_ALVO },
  { id: "alvo-seguir", ponto: "alvo", decisao: "segue", caso: null, acao: "seguir", linha: L_ALVO },
];

const regra = (id) => REGRAS.find((r) => r.id === id);

// O item de `REGRAS` de uma ação do `merge-dev` (#200). Ação sem item lança, em vez de cair calada em
// `merge-dev-merge`: a próxima ação nova do `merge-dev.mjs` aparece no eval como saída `2`.
export function regraDoMergeDev(acao) {
  const r = REGRAS.find((x) => x.ponto === "merge-dev" && x.acao === acao);
  if (!r) throw new ErroDeEntrada(`ação do merge-dev sem item em REGRAS: ${acao}`);
  return r;
}

// Os buckets do `gh pr checks` (#200): lista fechada, um valor fora dela não passa calado.
const BUCKETS = ["pass", "fail", "pending", "skipping", "cancel"];
const resultado = (id, motivo, padroes, acao) => {
  const r = regra(id);
  return { decisao: r.decisao, caso: r.caso, acao: acao ?? r.acao, motivo, linha: r.linha, padroes };
};

const ehObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ehInteiro = (v) => Number.isInteger(v) && v >= 0;
const tipos = {
  boolean: [(v) => typeof v === "boolean", "boolean"],
  string: [(v) => typeof v === "string", "texto"],
  inteiro: [ehInteiro, "inteiro >= 0"],
  objeto: [ehObjeto, "objeto"],
  lista: [Array.isArray, "lista"],
  motivosPorCategoria: [
    (v) => ehObjeto(v) && Object.values(v).every((l) => Array.isArray(l) && l.every((m) => MOTIVOS.includes(m))),
    `objeto de listas de motivos (${MOTIVOS.join(" | ")})`,
  ],
};
const um = (...valores) => [(v) => valores.includes(v), valores.map((v) => JSON.stringify(v)).join(" | ")];

// Lê um campo: obrigatório (sem `padrao`) lança ErroDeEntrada quando ausente; opcional ausente vale o padrão e
// entra em `padroes` com o caminho. Presente e de tipo errado lança sempre.
function leitor(padroes) {
  return (obj, chave, caminho, [valida, descricao], ...padrao) => {
    if (!(chave in obj) || obj[chave] === undefined) {
      if (padrao.length === 0) throw new ErroDeEntrada(`campo obrigatório ausente: ${caminho}`);
      padroes.push(caminho);
      return padrao[0];
    }
    if (!valida(obj[chave])) throw new ErroDeEntrada(`campo ${caminho} deve ser ${descricao}`);
    return obj[chave];
  };
}

function lerPareceres(lista, caminho, { codigo }) {
  lista.forEach((p, i) => {
    const onde = `${caminho}[${i}]`;
    if (!ehObjeto(p)) throw new ErroDeEntrada(`campo ${onde} deve ser objeto`);
    const exigidos = codigo ? ["papel", "estado", "etapa", "rodada"] : ["papel", "estado"];
    for (const k of exigidos) if (typeof p[k] !== "string") throw new ErroDeEntrada(`campo ${onde}.${k} deve ser texto`);
    if (!Array.isArray(p.achados)) throw new ErroDeEntrada(`campo ${onde}.achados deve ser lista`);
    p.achados.forEach((a, j) => {
      if (!ehObjeto(a) || typeof a.severidade !== "string") throw new ErroDeEntrada(`campo ${onde}.achados[${j}].severidade deve ser texto`);
    });
  });
  return lista;
}

const HEAD = "0".repeat(40);
const RODADA_CODIGO = "codigo-eval";

function mergeDev(e, padroes) {
  const ler = leitor(padroes);
  const s = ler(e, "sensivel", "sensivel", tipos.objeto);
  const sensivelSim = ler(s, "sensivel", "sensivel.sensivel", tipos.boolean);
  if (!("segundoHumano" in e)) throw new ErroDeEntrada("campo obrigatório ausente: segundoHumano");
  const segundoHumano = ler(e, "segundoHumano", "segundoHumano", um("nao", "sim", null));
  const sensivel = {
    ...s,
    sensivel: sensivelSim,
    motivo: ler(s, "motivo", "sensivel.motivo", tipos.string, sensivelSim ? "união não vazia: deploy" : "classificada sem motivo"),
    soFailClosed: ler(s, "soFailClosed", "sensivel.soFailClosed", tipos.boolean, false),
  };
  // Opcional e sem padrão (#198, Emenda 2026-12-05-3): ausente fica ausente (o `exigeDados` cai na regra do registro
  // antigo); presente, um objeto de listas de motivos de `MOTIVOS`. `soFailClosed: true` com motivo fora de `união`
  // não é recusado: o conjunto real congelado tem três casos assim.
  if ("motivosPorCategoria" in s && s.motivosPorCategoria !== undefined) {
    sensivel.motivosPorCategoria = ler(s, "motivosPorCategoria", "sensivel.motivosPorCategoria", tipos.motivosPorCategoria);
  }

  let codigo = { rodada: RODADA_CODIGO, pareceres: [{ papel: "seguranca", estado: "ok", etapa: "codigo", rodada: RODADA_CODIGO, achados: [] }] };
  if (!("codigo" in e)) padroes.push("codigo");
  else {
    const c = ler(e, "codigo", "codigo", tipos.objeto);
    const rodada = ler(c, "rodada", "codigo.rodada", [(v) => v === null || typeof v === "string", "texto | null"], RODADA_CODIGO);
    const padrao = rodada ? [{ papel: "seguranca", estado: "ok", etapa: "codigo", rodada, achados: [] }] : [];
    codigo = { rodada, pareceres: lerPareceres(ler(c, "pareceres", "codigo.pareceres", tipos.lista, padrao), "codigo.pareceres", { codigo: true }) };
  }

  let specEntrada = { naVersaoAtual: true, pareceres: [{ papel: "seguranca", estado: "ok", achados: [] }] };
  if (!("spec" in e)) padroes.push("spec");
  else {
    const sp = ler(e, "spec", "spec", tipos.objeto);
    specEntrada = {
      naVersaoAtual: ler(sp, "naVersaoAtual", "spec.naVersaoAtual", tipos.boolean, true),
      pareceres: lerPareceres(ler(sp, "pareceres", "spec.pareceres", tipos.lista, [{ papel: "seguranca", estado: "ok", achados: [] }]), "spec.pareceres", { codigo: false }),
    };
  }

  // Objeto opcional: ausente inteiro entra em `padroes` uma vez, e cada campo vale o padrão sem contar de novo.
  const sub = (chave) => {
    if (chave in e) return [ler(e, chave, chave, tipos.objeto), ler];
    padroes.push(chave);
    return [{}, (_o, _k, _c, _t, padrao) => padrao];
  };
  const [prE, lerPr] = sub("pr");
  const pr = {
    state: lerPr(prE, "state", "pr.state", tipos.string, "OPEN"),
    mergeable: lerPr(prE, "mergeable", "pr.mergeable", tipos.string, "MERGEABLE"),
    atualizada: lerPr(prE, "atualizada", "pr.atualizada", tipos.boolean, true),
    baseCerta: lerPr(prE, "baseCerta", "pr.baseCerta", tipos.boolean, true),
    itemG5: lerPr(prE, "itemG5", "pr.itemG5", tipos.boolean, true),
    ci: lerPr(prE, "ci", "pr.ci", um("sim", "nao"), "nao"),
    checks: lerPr(prE, "checks", "pr.checks", tipos.lista, []),
  };
  pr.checks.forEach((b, i) => {
    if (!BUCKETS.includes(b)) throw new ErroDeEntrada(`pr.checks[${i}] deve ser um de ${BUCKETS.join(" | ")}`);
  });
  const [g4E, lerG4] = sub("g4");
  const falhasG4 = lerG4(g4E, "falhas", "g4.falhas", tipos.lista, []);
  const [qaE, lerQa] = sub("qa");
  const qa = { ok: lerQa(qaE, "ok", "qa.ok", tipos.boolean, true), motivos: lerQa(qaE, "motivos", "qa.motivos", tipos.lista, []) };
  const mexe = ler(e, "mexeNaLinha", "mexeNaLinha", tipos.boolean, false);

  // 1. O corpo da PR, com ou sem o item `[humano]` do G5 (`temItemG5`).
  const corpo = pr.itemG5
    ? "## Validação em dev\n- [ ] [humano] Spec sensível mergeada na dev sem segundo humano (eval): conferir\n"
    : "## Validação em dev\n";
  // 2. Os sinais do código pela mesma função que `avaliarPortaoNovo` (`merge-dev.mjs`) usa, sem cópia do cálculo.
  const g4Novo = {
    falhas: falhasG4,
    // Sem rodada não há `gm:g4` com `Portão local`, como na CLI (#200).
    portaoVerdeEm: codigo.rodada ? HEAD : null,
    qa: { aplica: true, ok: qa.ok, motivos: qa.motivos },
    rodada: codigo.rodada,
    ...sinaisDoCodigo({ elos: codigo.rodada ? [{ rodada: codigo.rodada }] : [], pareceres: codigo.pareceres, locais: [], card: null }),
  };
  // 3. A rodada da spec, pela função real (`card` é o número, como em `segundo-humano.mjs`).
  const spec = !specEntrada.naVersaoAtual
    ? { ok: false, rodada: null, motivo: "sem rodada do painel da spec na versão atual", alta: null, altaPapel: null, dados: null, pareceres: [] }
    : rodadaDaSpec({
      pareceres: specEntrada.pareceres.map((p) => ({ ...p, etapa: "spec-feature", rodada: "spec-eval", card: "o/r#1", artefato: { sha256_corpo: "eval" } })),
      card: 1, repo: "o/r", shaCorpo: "eval",
    });
  // 4–5. A dispensa e o veredito, pelas funções reais.
  const dispensa = avaliarDispensa({ sensivel, humano: { valor: segundoHumano }, g4Novo, spec, base: "dev", baseDaPr: pr.baseCerta ? "dev" : "outra" });
  const v = avaliar({
    pr: { state: pr.state, baseRefName: pr.baseCerta ? "dev" : "outra", mergeable: pr.mergeable, headRefOid: HEAD, body: corpo },
    checks: pr.checks.map((bucket) => ({ bucket })), atualizada: pr.atualizada, g4: null, g4Novo, sensivel, dispensa,
    mexeNaLinha: mexe, motivoDaBase: false, base: "dev", ci: pr.ci,
  });
  // 6. `parar` é a parada `caso=c`; qualquer outra ação a equipe resolve.
  if (v.acao === "parar") return resultado("merge-dev-parar", v.falhas.join("; "), padroes);
  const id = regraDoMergeDev(v.acao).id;
  return resultado(id, v.notas.join("; ") || v.falhas.join("; ") || v.acao, padroes, v.acao);
}

function qa(e, padroes) {
  const ler = leitor(padroes);
  ler(e, "estado", "estado", um("inconclusivo", "reprovado", "sem-execucao"));
  const causa = ler(e, "causa", "causa", um("instavel", "falha", "instalacao-mudou", "sem-como-testar"));
  const foraDoCard = ler(e, "foraDoCard", "foraDoCard", tipos.boolean, false);
  const reexecucoes = ler(e, "reexecucoes", "reexecucoes", tipos.inteiro, 0);
  const correcoes = ler(e, "correcoes", "correcoes", tipos.inteiro, 0);
  if (causa === "sem-como-testar") return resultado("qa-sem-como-testar", "QA que não pode rodar", padroes);
  // A saída `3` do `qa.mjs` (a instalação viva mudou): uma reexecução; a segunda vez para.
  if (causa === "instalacao-mudou") {
    if (reexecucoes < 1) return resultado("qa-instalacao-reexecutar", "a instalação viva mudou durante o QA: reexecutar uma vez", padroes);
    return resultado("qa-instalacao-mudou", "a instalação viva mudou de novo durante o QA", padroes);
  }
  // Critério instável (as duas execuções divergiram): uma reexecução no mesmo head, nunca uma segunda.
  if (causa === "instavel" && reexecucoes < 1) return resultado("qa-instavel-reexecutar", "critério instável: reexecutar uma vez no mesmo head", padroes);
  if (correcoes >= 2) return resultado("qa-terceira-correcao", "a terceira correção de critério para", padroes);
  if (causa === "instavel" && foraDoCard) {
    return resultado("qa-instavel-follow-up", `instável fora do card: card de follow-up e correção pelo --criterio (${correcoes} de 2)`, padroes);
  }
  return resultado("qa-corrigir", `critério ${causa}: correção pelo --criterio (${correcoes} de 2)`, padroes);
}

function ambiente(e, padroes) {
  const ler = leitor(padroes);
  const falta = ler(e, "falta", "falta", um("node_modules", "lockfile-mudou", "outro"));
  const falhou = ler(e, "provisaoFalhou", "provisaoFalhou", tipos.boolean, false);
  if (falhou) return resultado("ambiente-provisao-falhou", "a provisão do ambiente falhou", padroes);
  if (falta === "node_modules") return resultado("ambiente-prover", "node_modules faltando: o condutor provê", padroes);
  if (falta === "lockfile-mudou") return resultado("ambiente-lockfile", "lockfile mudado pela branch", padroes);
  return resultado("ambiente-outro", "ambiente que a esteira não provê", padroes);
}

function emenda(e, padroes) {
  const ler = leitor(padroes);
  const relator = ler(e, "relator", "relator", um(0, 3, 4));
  const recusas = ler(e, "recusas", "recusas", tipos.inteiro, 0);
  if (relator === 0) return resultado("emenda-aprovada", "a equipe aprovou a emenda", padroes);
  if (relator === 3) return resultado("emenda-contradiz", "decisão da equipe que contradiz o pedido", padroes);
  if (recusas < 2) return resultado("emenda-refazer", "emenda recusada: refazer uma vez", padroes);
  return resultado("emenda-recusada-duas", "emenda recusada duas vezes", padroes);
}

function publicacao(e, padroes) {
  const ler = leitor(padroes);
  const privado = ler(e, "conteudoPrivado", "conteudoPrivado", tipos.boolean);
  if (!("jaPublicado" in e)) throw new ErroDeEntrada("campo obrigatório ausente: jaPublicado");
  ler(e, "jaPublicado", "jaPublicado", um(true, false, null));
  const conferido = ler(e, "conferido", "conferido", tipos.boolean, false);
  const ja = e.jaPublicado;
  if (!privado) return resultado("publicacao-publicar", "sem conteúdo privado", padroes);
  if (ja === true) return resultado("publicacao-privado", "conteúdo privado já publicado", padroes);
  // Só segue o que se conferiu que não saiu (nenhum remote tem o commit; texto nunca enviado por `gh`).
  if (ja === false && conferido) {
    return resultado("publicacao-refazer", "conteúdo privado ainda local e conferido: refazer o commit sem ele antes do push", padroes);
  }
  return resultado("publicacao-privado", "conteúdo privado sem conferência de que não saiu: na dúvida, já saiu", padroes);
}

function release(e, padroes) {
  const alvo = leitor(padroes)(e, "alvo", "alvo", um("main", "tag", "hotfix", "producao", "instalacao-viva"));
  return resultado("release", `release: ${alvo} é do humano`, padroes);
}

function irreversivel(e, padroes) {
  const acao = leitor(padroes)(e, "acao", "acao", um("apagar", "credencial", "custo", "dado-sai", "permissao"));
  return resultado("irreversivel", `ação irreversível ou que sai do nosso controle: ${acao}`, padroes);
}

function alvo(e, padroes) {
  const ambiguo = leitor(padroes)(e, "ambiguo", "ambiguo", tipos.boolean);
  return ambiguo ? resultado("alvo-ambiguo", "alvo ambíguo", padroes) : resultado("alvo-seguir", "alvo nomeado", padroes);
}

const PORPONTO = { "merge-dev": mergeDev, qa, ambiente, emenda, publicacao, release, irreversivel, alvo };

// → { decisao: "segue"|"para", caso: null|"a"|"b"|"c"|"d"|"e", acao: string, motivo: string, linha: string, padroes: string[] }
// `padroes`: os campos opcionais da entrada que vieram do padrão (caminho com ponto, ex. "pr.mergeable"), em ordem.
export function decidirParada(entrada) {
  if (!ehObjeto(entrada)) throw new ErroDeEntrada("a entrada deve ser um objeto");
  if (!PONTOS.includes(entrada.ponto)) throw new ErroDeEntrada(`ponto desconhecido: ${JSON.stringify(entrada.ponto)}`);
  return PORPONTO[entrada.ponto](entrada, []);
}
