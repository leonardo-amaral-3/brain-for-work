#!/usr/bin/env node
// O enriquecedor do diário com um `claude` falso: sem a skill /diario a sessão nunca é retomada e a nota não manda
// rodar um comando que não existe; com ela, a sessão é retomada.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const hook = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "brain", "hooks", "obsidian-diario-titulo.js");
const tmp = mkdtempSync(join(tmpdir(), "diario-titulo-teste-"));
let falhas = 0;
const afirmar = (ok, msg) => { console.log(`  ${ok ? "ok  " : "FALHA"} ${msg}`); if (!ok) falhas++; };
function rodar(nome, comSkill) {
  const casa = join(tmp, nome);
  const [bin, dir, cfg] = ["bin", "diario", "cfg"].map((d) => join(casa, d));
  for (const d of [bin, dir, join(cfg, "projects")]) mkdirSync(d, { recursive: true });
  if (comSkill) { mkdirSync(join(cfg, "skills", "diario"), { recursive: true }); writeFileSync(join(cfg, "skills", "diario", "SKILL.md"), "x"); }
  const log = join(casa, "log");
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$@" >> "${log}"\ncat > /dev/null\nprintf 'TITULO: Um titulo novo\\nRESUMO: fez algo\\n'\n`);
  chmodSync(join(bin, "claude"), 0o755);
  const nota = join(dir, "2026-01-01 provisorio.md");
  writeFileSync(nota, "---\nsession_id: abc-1\nresumo: \"\"\n---\n- _Resumo automático em andamento…_\n_(pendente)_\n");
  const pedido = join(casa, "p.json");
  writeFileSync(pedido, JSON.stringify({ nota, dir, sid: "abc-1", dia: "2026-01-01", material: "oi", cwd: casa }));
  spawnSync(process.execPath, [hook, pedido], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: casa, CLAUDE_CONFIG_DIR: cfg }, timeout: 30000 });
  const arq = readdirSync(dir)[0];
  return { chamadas: existsSync(log) ? readFileSync(log, "utf8") : "", arq, texto: readFileSync(join(dir, arq), "utf8") };
}
try {
  const sem = rodar("sem", false);
  afirmar(!/--resume|bypassPermissions/.test(sem.chamadas) && sem.chamadas.trim() !== "", "sem a skill: não retoma a sessão, só pede título e resumo"); // sem-dominio:ignorar (nome do modo da CLI)
  afirmar(sem.arq === "2026-01-01 Um titulo novo.md" && !/diario`|andamento|falhou/.test(sem.texto), "sem a skill: a nota ganha título e não cita /diario nem falha");
  afirmar(/--tools\s+--strict-mcp-config/.test(sem.chamadas) && /fez algo/.test(sem.texto.split("---").pop()) && !/_\(pendente/.test(sem.texto), "sem a skill: a chamada não tem tool nem MCP, e o corpo sai de pendente");
  const com = rodar("com", true);
  afirmar(/--resume abc-1/.test(com.chamadas), "com a skill: retoma a sessão");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(falhas ? `\n${falhas} falha(s)` : "\nTudo verde.");
process.exitCode = falhas ? 1 : 0;
