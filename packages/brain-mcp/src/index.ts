// Entrada do servidor MCP. Decide entre dois modos, e não importa nada pesado antes de decidir:
//
//   compartilhado (padrão)  esta sessão vira uma ponte leve; o modelo, os vetores e a varredura moram num
//                           processo só, que atende todas as sessões (ponte.ts, compartilhado.ts).
//   sozinho                 o servidor inteiro neste processo, por stdio.
//
// Sozinho: Windows (sem socket com permissão de arquivo), BRAIN_COMPARTILHADO=0, somente-consulta, e quem
// aponta BRAIN_DB para outro índice (testes e eval), a menos que peça BRAIN_COMPARTILHADO=1.
const { BRAIN_COMPARTILHADO: pedido, BRAIN_DB, BRAIN_SOMENTE_CONSULTA } = process.env;
const consulta = !/^(0|false|)$/i.test((BRAIN_SOMENTE_CONSULTA ?? "").trim());
const sozinho = process.platform === "win32" || consulta || pedido === "0" || (BRAIN_DB && pedido !== "1");

if (sozinho) await import("./servidor.js");
else await import("./ponte.js");

export {};
