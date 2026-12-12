import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { indexar, padronizar, filtrar, origemLaudo } from "../laudos/lib/indice.js";

const R = path.resolve(import.meta.dirname, "..");

test("origemLaudo identifica Ecomax, HSI e Notion antigo preservando compatibilidade", () => {
  assert.equal(origemLaudo({ acc: "1234567" }), "Ecomax");
  assert.equal(origemLaudo({ acc: "1234567", origem: "ecomax" }), "Ecomax");
  assert.equal(origemLaudo({ acc: "hsi:987654", origem: "hsi" }), "HSI");
  assert.equal(origemLaudo({ acc: "hsi:987654" }), "HSI");
  assert.equal(origemLaudo({ acc: "111222", doNotion: true }), "Notion antigo");
});

test("filtrar contabiliza faceta origem e filtra por img e comNota", () => {
  const regs = [
    { acc: "10001", data: "2026-11-20", titulo: "TC DE TORAX", mod: "CT", medico: "Silva", nImagens: 2, nota: "caso raro", pars: [[{ t: "Conclusão: nódulo pulmonar." }]] },
    { acc: "hsi:20002", origem: "hsi", data: "2026-11-21", titulo: "RM CRANIO", mod: "MR", medico: "Souza", nImagens: 0, nota: "", pars: [[{ t: "Conclusão: exame normal." }]], normal: true },
  ];
  const ixs = padronizar(regs.map(indexar));
  const tudo = filtrar(ixs, { facetas: {} }, "");
  assert.equal(tudo.lista.length, 2);
  assert.deepEqual(tudo.contagens.origem, [["Ecomax", 1], ["HSI", 1]]);

  const soHsi = filtrar(ixs, { facetas: { origem: ["HSI"] } }, "");
  assert.equal(soHsi.lista.length, 1);
  assert.equal(soHsi.lista[0].r.acc, "hsi:20002");

  const soImg = filtrar(ixs, { img: true, facetas: {} }, "");
  assert.equal(soImg.lista.length, 1);
  assert.equal(soImg.lista[0].r.acc, "10001");

  const soNota = filtrar(ixs, { comNota: true, facetas: {} }, "");
  assert.equal(soNota.lista.length, 1);
  assert.equal(soNota.lista[0].r.acc, "10001");
});

test("build do Radio 1.68.0 inclui Banco de Laudos em Notas, CSS escopado e cache SW", () => {
  const appJs = fs.readFileSync(path.join(R, "app.js"), "utf8");
  const indexHtml = fs.readFileSync(path.join(R, "index.html"), "utf8");
  const swJs = fs.readFileSync(path.join(R, "sw.js"), "utf8");
  const versao = fs.readFileSync(path.join(R, "versao.txt"), "utf8").trim();

  assert.match(appJs, /NT_LAUDOS='banco-laudos'/);
  assert.match(appJs, /function ntLaudosAbre\(/);
  assert.match(appJs, /Banco de Laudos/);
  assert.match(appJs, /c\.buscaAbertos/);
  assert.match(indexHtml, /\.bl-root\{/);
  assert.ok(swJs.includes(`bcbr-${versao}`));
  assert.match(swJs, /laudos\/lib\/areas\.js/);
  assert.match(swJs, /\.\/laudos\/laudos-app\.js/);
});

test("busca numérica encontra também por pid e accOriginal", () => {
  const regs = [
    { acc: "hsi:9001", accOriginal: "9001", pid: "554433", origem: "hsi", data: "2026-11-26", titulo: "TC CRANIO", pars: [[{ t: "Conclusão: normal." }]] },
  ];
  const ixs = padronizar(regs.map(indexar));
  assert.equal(filtrar(ixs, { facetas: {} }, "554433").lista.length, 1);
  assert.equal(filtrar(ixs, { facetas: {} }, "9001").lista.length, 1);
});

test("áreas, região, achados da área, sexo e idade filtram", () => {
  const reg = (acc, titulo, mod, conc, extra = {}) => ({ acc, data: "2026-11-26", titulo, mod, pars: [[{ t: "Conclusão:" }], [{ t: conc }]], ...extra });
  const ixs = padronizar([
    reg("1", "TC DE CRÂNIO E SEIOS DA FACE", "CT", "Sinusopatia maxilar. Sem sinais de hidrocefalia.", { sexo: "F", idade: 30 }),
    reg("2", "RM DA COLUNA LOMBAR", "MR", "Estenose do canal vertebral.", { sexo: "M", idade: 70 }),
    reg("3", "TC DE TÓRAX", "CT", "Exame normal.", { sexo: "F" }),
  ].map(indexar));
  const accs = (f) => filtrar(ixs, f, "").lista.map((x) => x.r.acc);
  assert.deepEqual(accs({ facetas: { area: ["Neuro"] } }), ["1", "2"]);
  assert.deepEqual(accs({ facetas: { area: ["Cabeça e Pescoço"] } }), ["1"]);
  assert.deepEqual(accs({ facetas: { achado: ["sinusopatia"] } }), ["1"]);
  assert.deepEqual(accs({ facetas: { achado: ["hidrocefalia"] } }), []);
  assert.deepEqual(accs({ facetas: { achado: ["estenose de canal / forame"] } }), ["2"]);
  assert.deepEqual(accs({ sexo: "F", facetas: {} }), ["1", "3"]);
  assert.deepEqual(accs({ idadeMin: 60, idadeMax: null, facetas: {} }), ["2"]);
  assert.deepEqual(accs({ idadeMin: null, idadeMax: 40, facetas: {} }), ["1"]);      // sem idade não entra
});
