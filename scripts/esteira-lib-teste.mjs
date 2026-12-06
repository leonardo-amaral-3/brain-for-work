#!/usr/bin/env node
// Testa, nos dois layouts (instalado `<casa>/skills` + `<casa>/hooks`, e o do plugin `gm`), que o `sensivel.mjs`
// de `_esteira/lib/` acha o `config-efetiva.cjs`. Os shims de `merge-dev.mjs`, `sensivel.mjs` e `ondas.mjs` saíram (F4b e F4c do #113).
// Sem rede, sem cota e sem framework. Uso: node scripts/esteira-lib-teste.mjs
// Sai 0 se todos os cenários passam, 1 se algum falha.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { montarCasa } from "./instalacao-falsa.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..");
const novo = (nome, base = raiz) => join(base, "skills", "_esteira", "lib", nome);
const doPlugin = (nome) => join(raiz, "plugins", "gm", "skills", "_esteira", "lib", nome);

let falhas = 0;
function afirmar(ok, msg) {
  console.log(`  ${ok ? "ok  " : "FALHA"} ${msg}`);
  if (!ok) falhas++;
}

const rodar = (script, argumentos, env = process.env) =>
  spawnSync(process.execPath, [script, ...argumentos], { cwd: raiz, env, encoding: "utf8", timeout: 60000 });

console.log("layout instalado: <casa>/skills/_esteira/lib → <casa>/hooks/config-efetiva.cjs");
const tmp = mkdtempSync(join(tmpdir(), "esteira-lib-"));
try {
  const casa = join(tmp, "casa");
  montarCasa(raiz, casa);
  const ws = join(tmp, "fora");
  mkdirSync(ws, { recursive: true });
  const spec = join(ws, "spec.md");
  writeFileSync(spec, "# Spec de exemplo\n\nAjusta o texto de uma mensagem de ajuda.\n");
  const workspaces = join(tmp, "brain-workspaces.json");
  writeFileSync(workspaces, JSON.stringify({ workspaces: [] }));
  const env = { PATH: process.env.PATH, HOME: casa, CLAUDE_CONFIG_DIR: casa, BRAIN_WORKSPACES: workspaces };
  const n = rodar(novo("sensivel.mjs", casa), ["--categorias", "--spec", spec], env);
  let saida = null;
  try { saida = JSON.parse(n.stdout); } catch {}
  afirmar(n.status === 0 && Array.isArray(saida?.categorias) && saida.categorias.length > 0, `caminho novo instalado: --categorias código 0 com categorias (${n.stderr.trim() || "sem stderr"})`);
  // Sem o resolvedor na instalação, para com código 2: prova que é o de `<casa>/hooks` que ele carrega.
  rmSync(join(casa, "hooks", "config-efetiva.cjs"));
  const n2 = rodar(novo("sensivel.mjs", casa), ["--categorias", "--spec", spec], env);
  afirmar(n2.status === 2 && n2.stderr.includes("não consegui carregar o resolvedor"), "sem <casa>/hooks/config-efetiva.cjs: sai com código 2");
  // Layout do plugin: <plugin>/skills/_esteira/lib → <plugin>/lib/config-efetiva.cjs (sem `hooks/` ao lado).
  console.log("layout do plugin: plugins/gm/skills/_esteira/lib → plugins/gm/lib/config-efetiva.cjs");
  const p = rodar(doPlugin("sensivel.mjs"), ["--categorias", "--spec", spec], env);
  let saidaP = null;
  try { saidaP = JSON.parse(p.stdout); } catch {}
  afirmar(p.status === 0 && Array.isArray(saidaP?.categorias) && saidaP.categorias.length > 0, `layout do plugin: --categorias código 0 (${p.stderr.trim() || "sem stderr"})`);
  // Plugin copiado para fora do repo, sem `hooks/` em lugar nenhum: o resolvedor é o de `<plugin>/lib`.
  const copia = join(tmp, "plugin-gm");
  cpSync(join(raiz, "plugins", "gm"), copia, { recursive: true });
  const p2 = rodar(join(copia, "skills", "_esteira", "lib", "sensivel.mjs"), ["--categorias", "--spec", spec], env);
  afirmar(p2.status === 0, `plugin copiado (só plugin/lib): código 0 (${p2.stderr.trim() || "sem stderr"})`);
  rmSync(join(copia, "lib", "config-efetiva.cjs"));
  const p3 = rodar(join(copia, "skills", "_esteira", "lib", "sensivel.mjs"), ["--categorias", "--spec", spec], env);
  afirmar(p3.status === 2 && p3.stderr.includes("não consegui carregar o resolvedor"), "plugin sem lib/config-efetiva.cjs: sai com código 2");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// #177, critério 1: os pedaços puros da dispensa (a fonte do `Segundo humano`, o diff que mexe nela e o corpo da spec).
console.log("segundo-humano.mjs: a linha vem só do CLAUDE.md do repo em origin/<base>");
{
  const { mexeNaLinha, rodadaDaSpec, segundoHumano, semPareceres, sha256Corpo } = await import(pathToFileURL(doPlugin("segundo-humano.mjs")).href);
  const dir = mkdtempSync(join(tmpdir(), "segundo-humano-"));
  try {
    const amb = { PATH: process.env.PATH, HOME: dir, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const origem = join(dir, "origem.git");
    const repo = join(dir, "repo");
    const g = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8", env: amb });
    const git = (args) => g(repo, ...args);
    const commitar = (texto) => {
      writeFileSync(join(repo, "CLAUDE.md"), texto);
      g(repo, "add", "-A");
      g(repo, "commit", "-q", "-m", "c");
      return g(repo, "rev-parse", "HEAD").stdout.trim();
    };
    const md = (linha) => `# r\n\n## Convenções da esteira\n\n${linha}\n- **Ambiente**: nada.\n`;
    g(dir, "init", "-q", "--bare", "-b", "dev", origem);
    g(dir, "clone", "-q", origem, repo);
    g(repo, "checkout", "-q", "-b", "dev");
    commitar(md("- **Segundo humano**: não (ver `## Revisão`)."));
    g(repo, "push", "-q", "origin", "dev");
    for (const [linha, esperado] of [["- **Segundo humano**: Não.", "nao"], ["- **Segundo humano**: nao", "nao"], ["- **Segundo humano**: sim", "sim"], ["- **Segundo humano**: talvez", "sim"]]) {
      g(repo, "checkout", "-q", "-B", "b", "dev");
      commitar(md(linha));
      g(repo, "push", "-q", "-f", "origin", "b");
      afirmar(segundoHumano({ base: "b", git }).valor === esperado, `"${linha}" → ${esperado}`);
    }
    g(repo, "checkout", "-q", "-B", "b", "dev");
    commitar("# r\n\nsem a linha\n");
    g(repo, "push", "-q", "-f", "origin", "b");
    const sem = segundoHumano({ base: "b", git });
    afirmar(sem.valor === "sim" && sem.fonte === null, "CLAUDE.md sem a linha → sim, sem fonte");
    afirmar(segundoHumano({ base: "nao-existe", git }).valor === "sim", "base que não existe → sim (fail-closed)");
    afirmar(segundoHumano({ base: "dev", git: () => { throw new Error("x"); } }).valor === "sim", "git que lança → sim");
    // A árvore da PR (o checkout, com a linha mudada e nem commitada) não conta: só origin/<base>.
    g(repo, "checkout", "-q", "-B", "feat/1-x", "dev");
    writeFileSync(join(repo, "CLAUDE.md"), md("- **Segundo humano**: sim"));
    const doRepo = segundoHumano({ base: "dev", git });
    afirmar(doRepo.valor === "nao" && doRepo.fonte === "repo", "a árvore de trabalho é ignorada: vale origin/dev");
    g(repo, "checkout", "-q", "--", "CLAUDE.md");

    // mexeNaLinha: o diff origin/<base>...<head> em qualquer CLAUDE.md.
    writeFileSync(join(repo, "outro.txt"), "x\n");
    g(repo, "add", "-A");
    g(repo, "commit", "-q", "-m", "outro");
    let head = g(repo, "rev-parse", "HEAD").stdout.trim();
    afirmar(mexeNaLinha({ base: "dev", head, git }) === false, "PR que não toca a linha → false");
    head = commitar(md("- **Segundo humano**: não (ver `## Revisão`).").replace("nada.", "outra coisa."));
    afirmar(mexeNaLinha({ base: "dev", head, git }) === false, "PR que muda outra linha do CLAUDE.md → false");
    head = commitar(md("- **Segundo humano**: sim"));
    afirmar(mexeNaLinha({ base: "dev", head, git }) === true, "PR que muda a linha do CLAUDE.md da raiz → true");
    g(repo, "checkout", "-q", "-B", "feat/2-y", "dev");
    mkdirSync(join(repo, "sub"), { recursive: true });
    writeFileSync(join(repo, "sub", "CLAUDE.md"), "- **Segundo humano**: não\n");
    g(repo, "add", "-A");
    g(repo, "commit", "-q", "-m", "sub");
    head = g(repo, "rev-parse", "HEAD").stdout.trim();
    afirmar(mexeNaLinha({ base: "dev", head, git }) === true, "PR que acrescenta a linha num CLAUDE.md de subpasta → true");
    afirmar(mexeNaLinha({ base: "dev", head: "0".repeat(40), git }) === true, "head que não existe → true (fail-closed)");
    // `.gitattributes` com `CLAUDE.md -diff` (ou `binary`) não esconde a linha: o diff sai com `--text`.
    g(repo, "checkout", "-q", "-B", "feat/3-z", "dev");
    writeFileSync(join(repo, ".gitattributes"), "CLAUDE.md -diff\n*.md binary\n");
    g(repo, "add", "-A");
    g(repo, "commit", "-q", "-m", "attr");
    head = commitar(md("- **Segundo humano**: sim"));
    afirmar(mexeNaLinha({ base: "dev", head, git }) === true, "PR que marca CLAUDE.md como -diff/binary e muda a linha → true");
    // A linha quebrada em duas (`-\n**Segundo humano**: não`, ou o valor na linha de baixo) nunca é lida como a
    // linha, e o diff que a acrescenta conta como mexer nela.
    for (const quebrada of ["-\n**Segundo humano**: não", "- **Segundo humano**:\nnão"]) {
      g(repo, "checkout", "-q", "-B", "q", "dev");
      commitar(md(`${quebrada}\n- **Segundo humano**: sim`));
      g(repo, "push", "-q", "-f", "origin", "q");
      afirmar(segundoHumano({ base: "q", git }).valor === "sim", `${JSON.stringify(quebrada)} antes da linha \`sim\` → sim`);
      g(repo, "checkout", "-q", "-B", "feat/4-q", "dev");
      head = commitar(md(`${quebrada}\n- **Segundo humano**: não (ver \`## Revisão\`).`));
      afirmar(mexeNaLinha({ base: "dev", head, git }) === true, `PR que acrescenta ${JSON.stringify(quebrada)} → true`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  console.log("segundo-humano.mjs: sha256Corpo e rodadaDaSpec");
  const sha = (t) => createHash("sha256").update(t).digest("hex");
  afirmar(sha256Corpo("# a\n") === sha("# a\n") && sha256Corpo(Buffer.from("# a\n")) === sha("# a\n"), "sem a seção, sha256Corpo é o sha256 (texto ou Buffer)");
  afirmar(semPareceres("# a\n\n## Pareceres do painel\nx\n## B\ny\n") === "# a\n\n## B\ny\n" && semPareceres("# a\n## Pareceres do painel\nx\n") === "# a\n", "a seção sai do heading até o próximo `## ` ou o fim");
  afirmar(semPareceres("# a\n### Pareceres do painel\nx\n") === "# a\n### Pareceres do painel\nx\n", "só o heading de nível 2 conta");
  const pa = (rodada, papel, extra = {}) => ({ rodada, papel, etapa: "spec-feature", card: "o/r#5", estado: "ok", achados: [], artefato: { sha256_corpo: "c" }, ...extra });
  const R1 = "spec-feature-x-20261204T100000";
  const R2 = "spec-correcao-x-20261204T110000";
  let r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca"), pa(R2, "seguranca", { etapa: "spec-correcao" })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.ok && r.rodada === R2, "duas rodadas da versão: a mais recente pelo instante, spec-correcao inclusive");
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca", { card: "r#5" })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.ok, "card sem dono casa pelo repo e número");
  for (const [rotulo, p, card] of [["outro card", pa(R1, "seguranca"), 6], ["outro dono", pa(R1, "seguranca", { card: "x/r#5" }), 5], ["outra versão", pa(R1, "seguranca", { artefato: { sha256_corpo: "d" } }), 5], ["etapa de código", pa(R1, "seguranca", { etapa: "codigo" }), 5], ["card da PR desconhecido", pa(R1, "seguranca"), null]]) {
    afirmar(rodadaDaSpec({ pareceres: [p], card, repo: "o/r", shaCorpo: "c" }).ok === false, `${rotulo} → sem rodada`);
  }
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca", { achados: [{ id: `${R1}/seguranca-1`, severidade: "alta" }] })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(!r.ok && r.motivo === `alta do seguranca na spec (${R1}/seguranca-1)`, "alta do seguranca → recusa, com o id");
  r = rodadaDaSpec({ pareceres: [pa(R1, "produto")], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(!r.ok, "rodada sem o seguranca → recusa");
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca"), pa(R1, "arquiteto", { achados: [{ id: "p", severidade: "alta" }] })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.ok && r.altaPapel === null && r.dados === null, "alta de outro papel (arquiteto) não decide a dispensa (o tratamento da spec é do passo especificar)");
  // #198: o `alta` do `dados` na rodada da spec também nega, e o retorno diz o estado do `dados`.
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca"), pa(R1, "dados", { achados: [{ id: `${R1}/dados-1`, severidade: "alta" }] })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(!r.ok && r.alta === `${R1}/dados-1` && r.altaPapel === "dados" && r.motivo === `alta do dados na spec (${R1}/dados-1)`, "alta do dados na spec → recusa, com o papel e o id");
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca", { achados: [{ id: `${R1}/seguranca-1`, severidade: "alta" }] }), pa(R1, "dados", { achados: [{ id: `${R1}/dados-1`, severidade: "alta" }] })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.altaPapel === "seguranca" && r.alta === `${R1}/seguranca-1`, "alta dos dois papéis → o seguranca primeiro");
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca"), pa(R1, "dados")], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.ok && r.dados === "ok", "dados ok na rodada → dados: ok");
  r = rodadaDaSpec({ pareceres: [pa(R1, "seguranca"), pa(R1, "dados", { estado: "falhou" })], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(r.ok && r.dados === "falhou", "dados sem ok na rodada → dados: falhou (o seguranca ok continua valendo)");
  r = rodadaDaSpec({ pareceres: [], card: 5, repo: "o/r", shaCorpo: "c" });
  afirmar(!r.ok && r.altaPapel === null && r.dados === null, "sem rodada → altaPapel e dados nulos");
}

console.log("merge-dev.mjs: motivoDispensavel, exigeDados, temItemG5 e sinaisDoCodigo (#198)");
{
  const { altaDeSegurancaDoCard, exigeDados, motivoDispensavel, sinaisDoCodigo, temItemG5 } = await import(pathToFileURL(doPlugin("merge-dev.mjs")).href);
  for (const [s, esperado, rotulo] of [
    [{ soFailClosed: true, motivo: "união não vazia: dado" }, true, "fail-closed"],
    [{ soFailClosed: false, motivo: "união não vazia: deploy" }, true, "termo (união não vazia)"],
    [{ soFailClosed: false, motivo: "spec mudou depois da classificação" }, false, "spec mudou"],
    [{ soFailClosed: false, motivo: "sem registro" }, false, "sem registro"],
    [{ soFailClosed: false, motivo: "registro ilegível" }, false, "registro ilegível"],
    [{ motivo: "outra coisa" }, false, "qualquer outro texto"],
    // Emenda 2026-12-05-3: `soFailClosed: true` sozinho não dispensa; o motivo tem de ser `união não vazia`.
    [{ soFailClosed: true, motivo: "spec mudou depois da classificação" }, false, "soFailClosed com spec mudou"],
  ]) afirmar(motivoDispensavel(s) === esperado, `motivoDispensavel: ${rotulo} → ${esperado}`);

  const specSem = { pareceres: [{ papel: "seguranca" }] };
  const specCom = { pareceres: [{ papel: "seguranca" }, { papel: "dados", estado: "falhou" }] };
  for (const [s, spec, esperado, rotulo] of [
    [{ soFailClosed: true, motivo: "união não vazia: dado, deploy, migration" }, specSem, false, "fail-closed puro com dado → não exige"],
    [{ soFailClosed: true, motivo: "união não vazia: deploy" }, specCom, true, "o painel pôs o dados na rodada (qualquer estado) → exige"],
    [{ soFailClosed: false, motivo: "união não vazia: dado" }, specSem, true, "termo dado → exige"],
    [{ soFailClosed: false, motivo: "união não vazia: deploy, migration" }, specSem, true, "termo migration → exige"],
    [{ soFailClosed: false, motivo: "união não vazia: deploy, precificacao" }, specSem, false, "termo sem dado/migration → não exige"],
    [{ soFailClosed: false, motivo: "spec mudou depois da classificação" }, null, false, "sem rodada e motivo fora da união → não exige"],
    // Por categoria (#198, revisor-1 da rodada delta): `dado` só com jev-indisponivel não exige, mesmo com termo em deploy.
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy, migration",
      motivosPorCategoria: { dado: ["jev-indisponivel"], deploy: ["autor", "jev-indisponivel"], migration: ["jev-indisponivel"] } },
      specSem, false, "dado/migration só com jev-indisponivel e termo em deploy → não exige"],
    // Emenda 2026-12-05-3: o critério é o do painel (`MOTIVOS_QUE_LIGAM`): `confianca-baixa` liga a área.
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy",
      motivosPorCategoria: { dado: ["confianca-baixa", "jev-indisponivel"], deploy: ["autor"] } },
      specSem, true, "dado com confianca-baixa (e termo em deploy) → exige"],
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy",
      motivosPorCategoria: { dado: ["confianca-baixa"], deploy: ["autor"] } },
      specSem, true, "dado só com confianca-baixa → exige"],
    [{ soFailClosed: true, motivo: "união não vazia: dado",
      motivosPorCategoria: { dado: ["confianca-baixa"] } },
      specSem, true, "dado só com confianca-baixa e soFailClosed → exige (sem atalho com o objeto)"],
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy",
      motivosPorCategoria: { dado: ["jev-indisponivel"], deploy: ["autor"] } },
      specSem, false, "dado só com jev-indisponivel e autor em deploy → não exige"],
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy",
      motivosPorCategoria: { deploy: ["autor"] } },
      specSem, true, "motivo cita dado e o objeto não tem a chave → exige (fail-closed)"],
    [{ soFailClosed: false, motivo: "união não vazia: dado",
      motivosPorCategoria: { dado: "autor" } },
      specSem, true, "categoria citada fora de lista → exige (fail-closed)"],
    // seguranca-1 da rodada delta 235219: o objeto liga `dado` e o motivo não o cita → a união das fontes exige.
    [{ soFailClosed: false, motivo: "união não vazia: deploy",
      motivosPorCategoria: { dado: ["autor"], deploy: ["autor"] } },
      specSem, true, "objeto liga dado que o motivo não cita → exige (união das fontes)"],
    [{ soFailClosed: false, motivo: "união não vazia: deploy",
      motivosPorCategoria: { dado: ["jev-indisponivel"], deploy: ["autor"] } },
      specSem, false, "objeto traz dado só com jev-indisponivel, fora do motivo → não exige"],
    [{ soFailClosed: true, motivo: "união não vazia: dado, migration" }, specSem, false, "sem o objeto: soFailClosed → não exige (registro antigo)"],
    [{ soFailClosed: false, motivo: "união não vazia: migration" }, specSem, true, "sem o objeto: lista cita migration → exige (registro antigo)"],
    [{ soFailClosed: false, motivo: "união não vazia: dado, deploy",
      motivosPorCategoria: { dado: ["autor", "jev-indisponivel"], deploy: ["jev-indisponivel"] } },
      specSem, true, "autor em dado → exige"],
    [{ soFailClosed: false, motivo: "união não vazia: deploy, migration",
      motivosPorCategoria: { deploy: ["jev-indisponivel"], migration: ["jev-sim"] } },
      specSem, true, "jev-sim em migration → exige"],
  ]) afirmar(exigeDados({ sensivel: s, spec }) === esperado, `exigeDados: ${rotulo}`);

  const item = "- [ ] [humano] Spec sensível mergeada na dev sem segundo humano (só por fail-closed): conferir";
  afirmar(temItemG5(`x\n## Validação em dev\n- [ ] outro\n${item}\n## Contexto para revisão\n`), "temItemG5: item na seção → true");
  afirmar(temItemG5(`## Validação em dev\r\n- [x] [humano] Spec sensível mergeada na dev sem segundo humano (deploy): ok\r\n`), "temItemG5: marcado e com CRLF → true");
  afirmar(!temItemG5(`## Validação em dev\n- [ ] outro\n## Contexto para revisão\n${item}\n`), "temItemG5: item fora da seção → false");
  afirmar(!temItemG5(`## Validação em dev\n- [ ] [humano] Spec sensível mergeada na dev sem segundo humanoX\n`), "temItemG5: texto que só começa igual → false");
  afirmar(!temItemG5(undefined) && !temItemG5(""), "temItemG5: sem corpo → false");

  // `sinaisDoCodigo` é o cálculo que estava em `avaliarPortaoNovo`, movido sem mudança: mesmo resultado.
  const antes = ({ elos, pareceres, locais, card }) => ({
    altaDeSegurancaNoCodigo: altaDeSegurancaDoCard({ elos, pareceres, card, locais }),
    eloSemSeguranca: elos.map((e) => e.rodada).find((r) => !pareceres.some((p) => p.rodada === r && p.papel === "seguranca" && p.estado === "ok")) ?? null,
  });
  const pc = (rodada, papel, estado = "ok", achados = []) => ({ rodada, papel, estado, etapa: "codigo", achados });
  const alta = { id: "c1/seguranca-1", severidade: "alta" };
  for (const [rotulo, args] of [
    ["sem elos", { elos: [], pareceres: [], locais: [], card: null }],
    ["elo limpo", { elos: [{ rodada: "c1" }], pareceres: [pc("c1", "seguranca")], locais: [], card: null }],
    ["elo sem seguranca ok", { elos: [{ rodada: "c1" }, { rodada: "c2" }], pareceres: [pc("c1", "seguranca"), pc("c2", "seguranca", "falhou")], locais: [], card: null }],
    ["alta publicado", { elos: [{ rodada: "c1" }], pareceres: [pc("c1", "seguranca", "ok", [alta])], locais: [], card: null }],
    ["alta local do card", { elos: [{ rodada: "c1" }], pareceres: [pc("c1", "seguranca")], locais: [{ ...pc("c0", "seguranca", "ok", [alta]), card: "o/r#5" }], card: { numero: 5, repo: "o/r" } }],
  ]) afirmar(JSON.stringify(sinaisDoCodigo(args)) === JSON.stringify(antes(args)), `sinaisDoCodigo = o cálculo de antes: ${rotulo}`);
}

// #177, critérios 3, 4 e 7: herança de head, cadeia de rodadas delta e o formato de `rodadas/`.
const { MOTIVOS_DE_RODADA, ehMotivoDeRodada, escolherRodada, gitPadrao, herdaRevisao } = await import(pathToFileURL(doPlugin("pareceres.mjs")).href);
const { avaliarQa } = await import(pathToFileURL(doPlugin("qa-evidencia.mjs")).href);
const { caminhoDaRodada, lerRodadaArquivada, pastaDeRodadas, rodadaDoArquivo } = await import(pathToFileURL(doPlugin("tratamento.mjs")).href);

console.log("pareceres.mjs: herdaRevisao (repo git temporário)");
{
  const dir = mkdtempSync(join(tmpdir(), "herda-"));
  try {
    const amb = { PATH: process.env.PATH, HOME: dir, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const origem = join(dir, "origem.git");
    const repo = join(dir, "repo");
    const g = (...args) => {
      const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: amb });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    const escrever = (nome, texto) => writeFileSync(join(repo, nome), texto);
    const commitar = (msg) => (g("add", "-A"), g("commit", "-q", "-m", msg), g("rev-parse", "HEAD"));
    spawnSync("git", ["init", "-q", "--bare", "-b", "dev", origem], { env: amb });
    spawnSync("git", ["clone", "-q", origem, repo], { env: amb });
    g("checkout", "-q", "-b", "dev");
    escrever("a.txt", "a\n");
    escrever("b.txt", "b\n");
    commitar("base");
    g("push", "-q", "origin", "dev");
    g("checkout", "-q", "-b", "feat/1-x");
    escrever("c.txt", "card\n");
    const R = commitar("card");
    g("checkout", "-q", "dev");
    escrever("b.txt", "b da dev\n");
    commitar("dev anda");
    g("push", "-q", "origin", "dev");
    g("fetch", "-q", "origin");
    const git = gitPadrao(repo);
    const base = "origin/dev";
    // (1) merge limpo da dev: herda.
    g("checkout", "-q", "-B", "h1", R);
    g("merge", "-q", "--no-ff", "-m", "merge dev", base);
    const H1 = g("rev-parse", "HEAD");
    const h1 = herdaRevisao({ revisado: R, head: H1, base, git });
    afirmar(h1.herda === true, `merge limpo da dev herda (${h1.motivo})`);
    // (2) merge que muda arquivo do card (o conflito resolvido nele): não herda.
    g("checkout", "-q", "-B", "h2", R);
    g("merge", "-q", "--no-ff", "--no-commit", base);
    escrever("c.txt", "card resolvido\n");
    const H2 = commitar("merge com conflito resolvido");
    const h2 = herdaRevisao({ revisado: R, head: H2, base, git });
    afirmar(h2.herda === false && /muda arquivo do card: c\.txt/.test(h2.motivo), `merge que muda arquivo do card não herda (${h2.motivo})`);
    // (3) merge "mau": fora do card, conteúdo diferente da dev.
    g("checkout", "-q", "-B", "h3", R);
    g("merge", "-q", "--no-ff", "--no-commit", base);
    escrever("a.txt", "a mexido no merge\n");
    const H3 = commitar("merge mau");
    const h3 = herdaRevisao({ revisado: R, head: H3, base, git });
    afirmar(h3.herda === false && /fora do card.*a\.txt/.test(h3.motivo), `merge mau (fora do card ≠ dev) não herda (${h3.motivo})`);
    // (4) commit comum depois da revisão.
    g("checkout", "-q", "-B", "h4", H1);
    escrever("c.txt", "card mudado\n");
    const H4 = commitar("commit comum");
    const h4 = herdaRevisao({ revisado: R, head: H4, base, git });
    afirmar(h4.herda === false && /não é merge/.test(h4.motivo), `commit comum não herda (${h4.motivo})`);
    afirmar(herdaRevisao({ revisado: R, head: R, base, git }).herda === false, "R..H vazio não herda (o mesmo head vale por igualdade, não por herança)");
    afirmar(herdaRevisao({ revisado: H1, head: R, base, git }).herda === false, "revisado que não é ancestral do head não herda");
    afirmar(herdaRevisao({ revisado: R, head: H1, base, git: { ...git, nomesNoDiff: () => { throw new Error("x"); } } }).herda === false, "git que lança → não herda");
    afirmar(herdaRevisao({ revisado: R, head: H1, base, git: { ...git, mergeBase: () => null } }).herda === false, "git com erro (null) → não herda");
    afirmar(git.pais("--all") === null && git.nomesNoDiff("-x", R) === null && git.primeirosPais(R, "--x") === null, "gitPadrao não passa ao git argumento que começa com `-`");
    afirmar(git.pais(H1).length === 2 && git.primeirosPais(R, H1).join() === H1 && git.mergeBase(R, base) !== null && git.nomesNoDiff(R, H1).join() === "b.txt", "gitPadrao: pais, primeirosPais, mergeBase e nomesNoDiff");

    // A rodada do painel herda pelo escolherRodada, com base e git; sem base, não.
    const parecerDe = (rodada, papel, head) => ({ rodada, id_parecer: `${rodada}/${papel}`, papel, etapa: "codigo", head_revisado: head, estado: "ok", achados: [], divergencias: [] });
    const RI = "codigo-aaaaaaaaaaaa-20261204T100000";
    const ps = [parecerDe(RI, "revisor", R), parecerDe(RI, "arquiteto", R)];
    const papeis = ["revisor", "arquiteto"];
    afirmar(escolherRodada({ pareceres: ps, papeis, head: H1, ehAncestral: git.ehAncestral, diffVazio: git.diffVazio, base, git }).ok, "escolherRodada: rodada de R vale para H1 (merge limpo), com base e git");
    afirmar(!escolherRodada({ pareceres: ps, papeis, head: H1, ehAncestral: git.ehAncestral, diffVazio: git.diffVazio }).ok, "escolherRodada sem base: como antes, a rodada de R não vale para H1");
    afirmar(!escolherRodada({ pareceres: ps, papeis, head: H2, ehAncestral: git.ehAncestral, diffVazio: git.diffVazio, base, git }).ok, "escolherRodada: rodada de R não vale para H2 (merge mexe no card)");

    // O registro do QA de R vale para H1 (com git e refBase); o de H3 não herda.
    g("checkout", "-q", "h1");
    const ev = join(dir, "ev.txt");
    writeFileSync(ev, "saida\n");
    const criterio = { k: 1, estado: "verificado", evidencia: { head: R, arquivos: [ev], sha256: [createHash("sha256").update("saida\n").digest("hex")] } };
    const qa = (head, extra) => avaliarQa({ criterios: [criterio], head, qa: null, falas: new Map(), exigir: true, ...extra });
    afirmar(qa(H1, { git, refBase: base }).ok, "QA: evidência de R vale para H1 com git e refBase");
    afirmar(!qa(H1, {}).ok && /evidência velha/.test(qa(H1, {}).motivos[0]), "QA sem git/refBase: como antes, evidência velha");
    const q3 = qa(H3, { git, refBase: base });
    afirmar(!q3.ok && /não herda/.test(q3.motivos[0]), `QA: H3 (merge mau) não herda (${q3.motivos[0]})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log("pareceres.mjs: escolherRodada com cadeia de rodadas delta");
{
  const [X, Y, HEAD] = ["1111111aaaaaaa", "2222222bbbbbbb", "3333333ccccccc"];
  const papeis = ["revisor", "arquiteto"];
  const p = (rodada, papel, head, extra = {}) => {
    const delta = rodada.startsWith("codigo-delta");
    return {
      rodada, id_parecer: `${rodada}/${papel}`, papel, etapa: delta ? "codigo-delta" : "codigo", head_revisado: head, estado: "ok",
      achados: [{ id: `${rodada}/${papel}-1`, severidade: "media", titulo: "t" }], divergencias: [], ...extra,
    };
  };
  const rodadaDe = (rodada, head, base_sha) => papeis.map((papel) => p(rodada, papel, head, base_sha ? { range: { base: "x", head: "HEAD", base_sha } } : {}));
  const INT = "codigo-aaaaaaaaaaaa-20261204T100000";
  const D1 = "codigo-delta-bbbbbbbbbbbb-20261204T110000";
  const D2 = "codigo-delta-cccccccccccc-20261204T120000";
  // Só o head da PR vale direto; ancestral com diff vazio, nunca (cada rodada revisou mudança).
  const escolher = (pareceres, extra = {}) => escolherRodada({ pareceres, papeis, head: HEAD, ehAncestral: () => true, diffVazio: () => false, base: "origin/dev", ...extra });

  let r = escolher([...rodadaDe(INT, X), ...rodadaDe(D1, HEAD, X)]);
  afirmar(r.ok && r.rodada === D1 && r.cadeia.map((e) => e.rodada).join() === [D1, INT].join(), "delta com a inteira antes: vale, cadeia da delta até a inteira");
  afirmar(r.achados.length === 2 && r.achados.every((a) => a.id.startsWith(D1)), "achados só da escolhida (os da cadeia são do chamador)");
  afirmar(r.cadeia[0].etapa === "codigo-delta" && r.cadeia[1].etapa === "codigo" && r.cadeia[1].achados.length === 2 && r.cadeia[1].achados.every((a) => a.id.startsWith(INT) && a.papel), "cada elo traz a etapa e os achados dele, com o papel, para o chamador validar o tratamento");
  r = escolher(rodadaDe(D1, HEAD, X));
  afirmar(!r.ok && r.motivos.includes(`rodada delta ${D1} sem cadeia até uma rodada inteira`), "delta sem predecessor: recusa, com o motivo");
  r = escolher([...rodadaDe(INT, Y), ...rodadaDe(D1, HEAD, X)]);
  afirmar(!r.ok, "predecessor com head diferente do base_sha não fecha a cadeia");
  r = escolher([p(INT, "revisor", X), ...rodadaDe(D1, HEAD, X)]);
  afirmar(!r.ok && /sem cadeia/.test(r.motivos.join()), "predecessor sem todos os papéis não é elo");
  r = escolher([p(INT, "revisor", X), p(INT, "arquiteto", X, { estado: "falhou", achados: [] }), ...rodadaDe(D1, HEAD, X)]);
  afirmar(!r.ok, "predecessor com papel que falhou não é elo");
  r = escolher([...rodadaDe(INT, X), ...rodadaDe(D1, Y, X), ...rodadaDe(D2, HEAD, Y)]);
  afirmar(r.ok && r.cadeia.map((e) => e.rodada).join() === [D2, D1, INT].join(), "duas deltas: a cadeia passa pelas duas até a inteira");
  r = escolher([...rodadaDe(D1, Y, Y), ...rodadaDe(D2, HEAD, Y)]);
  afirmar(!r.ok, "delta que aponta para si (laço) não fecha a cadeia");
  r = escolher([...rodadaDe(INT, X), ...rodadaDe(D1, HEAD, X)], { base: null });
  afirmar(!r.ok && /sem a base/.test(r.motivos.join()), "rodada delta sem base: recusa");
  r = escolher([...rodadaDe(INT, X), p(D1, "revisor", HEAD, { range: { base_sha: X } }), p(D1, "arquiteto", HEAD, { range: { base_sha: Y } })]);
  afirmar(!r.ok, "delta com base_sha divergente entre os papéis não fecha a cadeia");
  const longa = [...rodadaDe(INT, "0000000000a000")];
  for (let i = 0; i < 10; i++) {
    const de = `0000000000a${String(i).padStart(3, "0")}`;
    const ate = i === 9 ? HEAD : `0000000000a${String(i + 1).padStart(3, "0")}`;
    longa.push(...rodadaDe(`codigo-delta-${String(i).padStart(12, "0")}-20261204T13${String(i).padStart(2, "0")}00`, ate, de));
  }
  r = escolher(longa);
  afirmar(!r.ok && /mais de 10 elos/.test(r.motivos.join()), "cadeia com mais de 10 elos: recusa");
  r = escolher(rodadaDe(INT, HEAD), { base: null });
  afirmar(r.ok && r.cadeia.map((e) => e.rodada).join() === INT, "rodada inteira, sem base: como hoje, cadeia só com ela");
}

console.log("pareceres.mjs: ehMotivoDeRodada, a lista fechada dos motivos de falta de rodada (#200)");
{
  const [X, HEAD] = ["1111111aaaaaaa", "3333333ccccccc"];
  const papeis = ["revisor", "arquiteto"];
  const p = (rodada, papel, head, extra = {}) => ({
    rodada, id_parecer: `${rodada}/${papel}`, papel, etapa: rodada.startsWith("codigo-delta") ? "codigo-delta" : "codigo",
    head_revisado: head, estado: "ok", achados: [], divergencias: [], ...extra,
  });
  const rodadaDe = (rodada, head, base_sha) => papeis.map((papel) => p(rodada, papel, head, base_sha ? { range: { base: "x", head: "HEAD", base_sha } } : {}));
  const INT = "codigo-aaaaaaaaaaaa-20261205T100000";
  const D1 = "codigo-delta-bbbbbbbbbbbb-20261205T110000";
  const escolher = (pareceres, extra = {}) => escolherRodada({ pareceres, papeis, head: HEAD, ehAncestral: () => true, diffVazio: () => false, base: "origin/dev", ...extra });
  const longa = [...rodadaDe(INT, "0000000000a000")];
  for (let i = 0; i < 10; i++) {
    const de = `0000000000a${String(i).padStart(3, "0")}`;
    const ate = i === 9 ? HEAD : `0000000000a${String(i + 1).padStart(3, "0")}`;
    longa.push(...rodadaDe(`codigo-delta-${String(i).padStart(12, "0")}-20261205T13${String(i).padStart(2, "0")}00`, ate, de));
  }
  // Um cenário por motivo, na ordem de MOTIVOS_DE_RODADA: o motivo vem de escolherRodada, nunca escrito à mão.
  const cenarios = [
    ["nenhum parecer", escolher([])],
    ["parecer só de outro head, não ancestral nem de diff vazio", escolher(rodadaDe(INT, X), { ehAncestral: () => false })],
    ["papel faltando", escolher([p(INT, "revisor", HEAD)])],
    ["papel falhou", escolher([p(INT, "revisor", HEAD), p(INT, "arquiteto", HEAD, { estado: "falhou" })])],
    ["delta sem base", escolher([...rodadaDe(INT, X), ...rodadaDe(D1, HEAD, X)], { base: null })],
    ["delta sem cadeia", escolher(rodadaDe(D1, HEAD, X))],
    ["cadeia de delta com mais de 10 elos", escolher(longa)],
  ];
  afirmar(MOTIVOS_DE_RODADA.length === 7 && cenarios.length === 7, "sete motivos na lista, sete cenários");
  cenarios.forEach(([nome, r], i) => {
    afirmar(!r.ok && r.motivos.length === 1 && ehMotivoDeRodada(r.motivos[0]) && MOTIVOS_DE_RODADA[i].test(r.motivos[0]), `${nome}: "${r.motivos[0]}" está na lista (motivo ${i + 1})`);
  });
  for (const m of ["motivo inventado", "achado sem tratamento válido: x", "nenhum parecer da etapa spec-feature", "pareceres: nenhum parecer da etapa codigo", null, undefined, 7]) {
    afirmar(ehMotivoDeRodada(m) === false, `fora da lista: ${JSON.stringify(m) ?? String(m)}`);
  }
}

console.log("merge-dev.mjs: faltaRodadaDeCodigo e avaliar com a falha do g4 só de rodada (#200)");
{
  const { FALHA_DE_RODADA, avaliar, faltaRodadaDeCodigo } = await import(pathToFileURL(doPlugin("merge-dev.mjs")).href);
  const RODADA = `${FALHA_DE_RODADA}nenhum parecer da etapa codigo`;
  const FALHOU = `${FALHA_DE_RODADA}parecer falhou (não vale como sem achados): seguranca`;
  const ACHADO = "achado sem tratamento válido: codigo-aaaaaaaaaaaa-20261205T100000/revisor-1";
  const SEM_G4 = "não há gm:g4 rodada=codigo-aaaaaaaaaaaa-20261205T100000 de autor permitido";
  afirmar(FALHA_DE_RODADA === "pareceres: ", "FALHA_DE_RODADA é o prefixo de sempre");
  for (const [g, esperado, rotulo] of [
    [null, false, "null"],
    [{ falhas: [] }, false, "falhas: []"],
    [{ falhas: "x" }, false, "falhas que não é lista"],
    [{ falhas: [RODADA] }, true, "só pareceres: <motivo da lista>"],
    [{ falhas: [RODADA, FALHOU] }, true, "dois motivos da lista"],
    [{ falhas: [`${FALHA_DE_RODADA}motivo inventado`] }, false, "pareceres: motivo inventado"],
    [{ falhas: [`${FALHA_DE_RODADA}nenhum parecer da etapa spec-feature`] }, false, "pareceres: motivo de outra etapa"],
    [{ falhas: ["nenhum parecer da etapa codigo"] }, false, "motivo da lista sem o prefixo"],
    [{ falhas: [RODADA, ACHADO] }, false, "misto: rodada e achado sem tratamento"],
  ]) afirmar(faltaRodadaDeCodigo(g) === esperado, `faltaRodadaDeCodigo: ${rotulo} → ${esperado}`);

  const HEAD = "3333333ccccccccccccccccccccccccccccccccc";
  const naoSensivel = { sensivel: false, motivo: "união vazia" };
  const sensivel = { sensivel: true, motivo: "união não vazia: dado", soFailClosed: true };
  const pedeRodada = { ok: false, nota: null, motivo: "sem rodada do painel de código no head", reavaliar: "codigo" };
  const negada = { ok: false, nota: null, motivo: "PR fora da base (a spec traz Motivo da base)", reavaliar: null };
  const caso = ({ falhas = [RODADA], pr = {}, atualizada = true, sens = naoSensivel, dispensa = null, mexeNaLinha = false, g4Novo, g4 = null } = {}) => avaliar({
    pr: { state: "OPEN", baseRefName: "dev", mergeable: "MERGEABLE", headRefOid: HEAD, body: "", ...pr },
    checks: [], atualizada, g4, g4Novo: g4Novo === undefined ? { falhas, portaoVerdeEm: null } : g4Novo,
    sensivel: sens, dispensa, mexeNaLinha, motivoDaBase: false, base: "dev", ci: "nao",
  });
  // Em todo caso com a falta de rodada, o merge continua fechado: só a ação muda (critério 1b).
  const fechado = (s) => s.pode === false && s.condicoes.g4 === false && s.condicoes.ci === false
    && s.falhas.some((f) => f.startsWith("g4: ")) && s.falhas.some((f) => f.startsWith("ci: "));
  for (const [rotulo, s, acao] of [
    ["spec não sensível sem rodada", caso(), "reavaliar-codigo"],
    ["spec não sensível, papel falhou", caso({ falhas: [FALHOU] }), "reavaliar-codigo"],
    ["spec sensível com a dispensa pedindo a rodada", caso({ sens: sensivel, dispensa: pedeRodada }), "reavaliar-codigo"],
    ["sem rodada e PR atrás da base", caso({ atualizada: false }), "atualizar"],
    ["sem rodada e PR em conflito", caso({ pr: { mergeable: "CONFLICTING" } }), "atualizar"],
    ["dispensa pedindo a rodada e PR atrás da base", caso({ sens: sensivel, dispensa: pedeRodada, atualizada: false }), "atualizar"],
    ["sem rodada e achado sem tratamento", caso({ falhas: [RODADA, ACHADO] }), "parar"],
    ["sem rodada e mexeNaLinha", caso({ mexeNaLinha: true }), "parar"],
    ["spec sensível sem rodada e dispensa negada por outro motivo", caso({ sens: sensivel, dispensa: negada }), "parar"],
    ["rodada parcial: papel falhou e sem gm:g4 da rodada", caso({ falhas: [FALHOU, SEM_G4] }), "parar"],
    ["rodada parcial: papel falhou e achado sem tratamento", caso({ falhas: [FALHOU, ACHADO] }), "parar"],
    ["motivo de rodada desconhecido", caso({ falhas: [`${FALHA_DE_RODADA}motivo inventado`] }), "parar"],
  ]) afirmar(s.acao === acao && fechado(s), `avaliar: ${rotulo} → ${acao}, com pode, g4 e ci false`);

  // Regra antiga (sem gm:parecer): o Head final velho não é falta de rodada.
  const antiga = caso({ g4Novo: null, g4: { headFinal: "1111111aaaa", portaoVerdeEm: null, semTratamento: [] } });
  afirmar(antiga.acao === "parar" && antiga.condicoes.g4 === false && antiga.falhas.some((f) => f.includes("Head final")) && faltaRodadaDeCodigo(null) === false, "avaliar: regra antiga com Head final velho → parar (faltaRodadaDeCodigo false)");
  // Sem falta de rodada, o `ci` sem Portão local continua duro.
  const semPortao = caso({ falhas: [] });
  afirmar(semPortao.acao === "parar" && semPortao.condicoes.g4 === true && semPortao.condicoes.ci === false, "avaliar: g4 verde e Portão local ausente → parar, como antes");
}

console.log("tratamento.mjs: o formato de rodadas/ (ida e volta)");
{
  const dir = mkdtempSync(join(tmpdir(), "rodadas-"));
  try {
    const RODADA = "codigo-delta-aaaaaaaaaaaa-20261204T100000";
    const caminho = caminhoDaRodada({ dirComum: dir, card: 7, rodada: RODADA });
    afirmar(caminho === join(dir, "esteira", "card", "7", "rodadas", `${RODADA}.md`) && pastaDeRodadas({ dirComum: dir, card: "7" }) === dirname(caminho), "caminho <git-common-dir>/esteira/card/<n>/rodadas/<rodada>.md");
    const texto = `<!-- gm:g4 rodada=${RODADA} -->\nPortão local: verde em abc1234\n- ${RODADA}/revisor-1: refutado: veja a/b.mjs:3\n\`${RODADA}/revisor-2\`, ${RODADA}/arquiteto-1: aceito: estilo\n`;
    mkdirSync(dirname(caminho), { recursive: true });
    writeFileSync(caminho, texto);
    const { readFileSync, readdirSync } = await import("node:fs");
    const lido = lerRodadaArquivada(readFileSync(caminho, "utf8"));
    afirmar(lido.rodada === RODADA && rodadaDoArquivo(readdirSync(dirname(caminho))[0]) === RODADA, "ida e volta: a rodada do marcador e a do nome do arquivo");
    afirmar(lido.linhas.get(`${RODADA}/revisor-1`) === "refutado: veja a/b.mjs:3" && lido.linhas.get(`${RODADA}/arquiteto-1`) === "aceito: estilo" && lido.linhas.size === 3, "ida e volta: as linhas <id>: <tratamento>, lote incluído, sem a linha do Portão local");
    let lancou = 0;
    for (const f of [() => caminhoDaRodada({ dirComum: dir, card: 7, rodada: "../x" }), () => caminhoDaRodada({ dirComum: dir, card: "../7", rodada: RODADA }), () => pastaDeRodadas({ dirComum: dir, card: 0 })]) {
      try { f(); } catch { lancou++; }
    }
    afirmar(lancou === 3, "rodada ou card fora do formato não vira caminho");
    afirmar(rodadaDoArquivo("x.txt") === null && rodadaDoArquivo("../a.md") === null && lerRodadaArquivada("sem marcador").rodada === null, "nome que não é <rodada>.md e texto sem marcador → null");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log("sem-caminho.mjs: caminho de máquina fora do que vai para o GitHub (#193)");
{
  const { ROTULO_CAMINHO, PADROES_CAMINHO, caminhosDeMaquina, semCaminhos, caminhoPublicavel, parecerPublicavel } = await import(pathToFileURL(doPlugin("sem-caminho.mjs")).href);
  afirmar(PADROES_CAMINHO.map(([n]) => n).join(" ") === "/home/ /Users/ C:/Users/ ~/ /tmp/claude- /root/" && PADROES_CAMINHO.every(([, re]) => re.flags.includes("g")), "seis padrões, nesta ordem, todos /g");
  const casam = [
    ["/home/x", "/home/"], ["/var/home/x", "/home/"], ["file:///home/x", "/home/"], ["cwd:/home/x", "/home/"],
    ["/Users/x", "/Users/"], ["/users/x", "/Users/"], ["/mnt/c/Users/x", "/Users/"],
    ["C:\\Users\\x", "C:/Users/"], ["c:\\users\\x", "C:/Users/"], ["C:\\\\Users\\\\x", "C:/Users/"], ["C:/Users/x", "C:/Users/"],
    ["~/x", "~/"], ["/tmp/claude-1000/x", "/tmp/claude-"], ["/private/tmp/claude-501/x", "/tmp/claude-"], ["/root/x", "/root/"],
    ["http://localhost:8080/?f=/home/fulano/x", "/home/"], ["https://github.com/o/r?f=/home/fulano/x", "/home/"],
    // Caminho colado na URL, sem espaço (achado revisor-1 / seguranca-1 da rodada código do #193).
    ["https://exemplo.com,/home/fulano/x", "/home/"], ["|https://github.com/o/r/pull/1|/home/fulano/x|", "/home/"],
    ["https://github.com/o/r;/home/fulano/x", "/home/"], ["https://github.com/o/r:/home/fulano/x", "/home/"],
    ["https:///home/fulano/x", "/home/"],
  ];
  for (const [texto, nome] of casam) {
    // Duas vezes: a RegExp /g não pode guardar estado entre chamadas.
    const a = caminhosDeMaquina(`ver ${texto} aqui`);
    const b = caminhosDeMaquina(`ver ${texto} aqui`);
    // `C:/Users/x` casa também `/Users/` (o `:` não barra o lookbehind): basta o padrão esperado estar entre os nomes.
    afirmar(a.includes(nome) && a.join() === b.join(), `casa ${texto} → [${a.join()}]`);
    const limpo = semCaminhos(`ver ${texto} aqui`);
    afirmar(limpo.includes(ROTULO_CAMINHO) && caminhosDeMaquina(limpo).length === 0 && !/fulano|Users|users|home|claude-|root/.test(limpo), `semCaminhos troca ${texto} → ${limpo}`);
  }
  const naoCasam = ["https://github.com/home/x", "https://github.com:443/home/x", "https://exemplo.com/a,b/home/x", "github.com/home/x", "planning/193-x/spec.md", "plugins/gm/x.mjs", "src/root/x", "a~/b", "o padrão `/home/` citado"];
  for (const texto of naoCasam) {
    afirmar(caminhosDeMaquina(texto).length === 0 && semCaminhos(texto) === texto, `não casa nem troca: ${texto}`);
  }
  afirmar(caminhosDeMaquina("").length === 0 && caminhosDeMaquina("/home/x e ~/y e /home/z").join() === "/home/,~/", "vazio → []; nomes sem repetição, na ordem dos padrões");
  const misto = "ver https://github.com/home/x e /home/fulano/x.md";
  afirmar(semCaminhos(misto) === `ver https://github.com/home/x e ${ROTULO_CAMINHO}`, "semCaminhos mantém a URL pública e troca o resto");
  afirmar(semCaminhos("a /home/x b", "$&-[X]") === "a $&-[X] b", "rótulo é literal (sem $& do replace)");
  afirmar(!caminhosDeMaquina("C:\\Users\\fulano\\x").some((n) => n.includes("fulano")), "devolve o nome do padrão, nunca o trecho casado");

  // caminhoPublicavel: os quatro ramos.
  afirmar(caminhoPublicavel("/home/fulano/ws/planning/193-x/spec.md") === "planning/193-x/spec.md" && caminhoPublicavel("planning/193-x/spec.md") === "planning/193-x/spec.md", "planning/: o que vem depois do planning/");
  afirmar(caminhoPublicavel("/home/fulano/planning/a/planning/193-x/spec.md") === "planning/193-x/spec.md", "dois planning/ no caminho: fica o último");
  afirmar(caminhoPublicavel("C:\\Users\\fulano\\ws\\planning\\193-x\\spec.md") === "planning/193-x/spec.md", "barra invertida normalizada antes do planning/");
  afirmar(caminhoPublicavel("/tmp/x/spec.md") === "spec.md" && caminhoPublicavel("~/x/spec.md") === "spec.md" && caminhoPublicavel("C:/x/spec.md") === "spec.md" && caminhoPublicavel("../x/spec.md") === "spec.md", "absoluto (/, ~, X:/) ou ../ sem planning/: só o nome");
  afirmar(caminhoPublicavel("docs/x.md") === "docs/x.md", "relativo comum: como veio");

  // parecerPublicavel: (a)–(d), sem mutar a entrada.
  const art = "/home/fulano/ws/planning/193-x/spec.md";
  const raizWt = "/srv/obra/ws-193";
  const p = {
    id_parecer: "r-1/seguranca",
    artefato: { caminho: art, sha256: "a".repeat(64), sha256_corpo: "b".repeat(64) },
    achados: [
      { titulo: `abre ${art}`, onde: "/home/fulano/ws/planning/193-x/tasks/1.md:3", evidencia: [`${raizWt}/plugins/gm/x.mjs:9`, "cita /home/outra/coisa"] },
    ],
    resumo: "ok",
  };
  const antes = JSON.stringify(p);
  const q = parecerPublicavel(p, { raizes: ["/srv/obra", raizWt, ""] });
  afirmar(JSON.stringify(p) === antes, "parecerPublicavel não muta a entrada");
  afirmar(q.artefato.caminho === "planning/193-x/spec.md" && q.artefato.sha256 === p.artefato.sha256 && q.artefato.sha256_corpo === p.artefato.sha256_corpo, "artefato.caminho publicável; sha256 e sha256_corpo iguais");
  afirmar(q.achados[0].titulo === "abre planning/193-x/spec.md", "(a) o caminho do artefato vira o publicável");
  afirmar(q.achados[0].onde === "planning/193-x/tasks/1.md:3", "(b) a pasta do artefato vira a pasta do publicável");
  afirmar(q.achados[0].evidencia[0] === "plugins/gm/x.mjs:9", "(c) a raiz da worktree sai (a mais longa primeiro)");
  afirmar(q.achados[0].evidencia[1] === `cita ${ROTULO_CAMINHO}`, "(d) o que sobra vira rótulo");
  afirmar(caminhosDeMaquina(JSON.stringify(q)).length === 0 && Object.keys(q).join() === Object.keys(p).join(), "nenhum caminho sobra no JSON; chaves intocadas");
  const soNome = parecerPublicavel({ artefato: { caminho: "/tmp/x/spec.md", sha256: "c" }, achados: [{ t: "ver /tmp/x/notas.md" }] });
  afirmar(soNome.artefato.caminho === "spec.md" && soNome.achados[0].t === "ver notas.md", "(b) publicável só com o nome: a pasta sai inteira");
  const rel = parecerPublicavel({ artefato: { caminho: "planning/1-x/spec.md" }, achados: ["ok"] });
  afirmar(rel.artefato.caminho === "planning/1-x/spec.md" && rel.achados[0] === "ok", "artefato já relativo: nada muda");
}

console.log(falhas === 0 ? "\ntudo certo" : `\n${falhas} falha(s)`);
process.exit(falhas === 0 ? 0 : 1);
