// 2.14.0: extrato "Chegadas e erros" e conferência extensão x Banco (funções puras)
const test = require("node:test");
const assert = require("node:assert");

test("faltandoNoApp aponta o que a extensão tem e o Banco não (ou tem mais velho); apagado aqui não conta", async () => {
  const { faltandoNoApp, planejar } = await import("../laudos/lib/ponte.js");
  const ext = [{ acc: "a", em: 10 }, { acc: "b", em: 20 }, { acc: "c", em: 30 }, { acc: "d", em: 5 }];
  const locais = new Map([
    ["b", { acc: "b", conteudoMudadoEm: 15 }],   // mais velho aqui: falta
    ["c", { acc: "c", conteudoMudadoEm: 30 }],   // igual: ok
    ["d", { acc: "d", apagado: true, mudadoEm: 9 }], // apagado aqui: não falta
  ]);
  assert.deepStrictEqual(faltandoNoApp(ext, locais), ["a", "b"]);
  const p = planejar(ext, locais);
  assert.deepStrictEqual(p.trazer, ["a", "b"]);
  assert.deepStrictEqual(p.apagarLa, { d: 9 });
});

test("eventoDe registra só o que mudou; eventoErro guarda a mensagem", async () => {
  global.localStorage = { getItem: () => null, setItem() {} };
  const { eventoDe, eventoErro } = await import("../laudos/lib/chegadas.js");
  assert.strictEqual(eventoDe({ ext: { trazidos: 0, levados: 0 }, nuvem: { recebidos: 0, enviados: 0 } }), null);
  const ev = eventoDe({ ext: { trazidos: 2, chegaram: [{ acc: "a", titulo: "TC crânio", data: "2026-12-16" }] }, nuvem: { enviados: 2 }, onde: "Banco" });
  assert.strictEqual(ev.tipo, "chegada");
  assert.strictEqual(ev.daExtensao, 2);
  assert.strictEqual(ev.paraDrive, 2);
  assert.strictEqual(ev.laudos[0].titulo, "TC crânio");
  const er = eventoErro(new Error("a extensão não respondeu"), "extensão");
  assert.deepStrictEqual([er.tipo, er.onde, er.msg], ["erro", "extensão", "a extensão não respondeu"]);
});
