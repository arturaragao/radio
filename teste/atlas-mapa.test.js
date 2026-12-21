// Frente 9 do Plano IA R4: todo nó do mapa Notas Laudos → Atlas existe no glossário e gera link válido.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ATLAS, linkAtlas } from "../laudos/lib/atlas-mapa.js";
import { MAPA } from "../laudos/lib/glossario-mapa.js";
const ids = new Set(MAPA.split("\n").map((l) => l.trim().split("|")[0]?.trim()).filter(Boolean));
test("ids do mapa existem no glossário", () => {
  for (const id of Object.keys(ATLAS)) assert.ok(ids.has(id), "id inexistente: " + id);
});
test("link do Atlas", () => {
  const u = new URL(linkAtlas("colesteatoma"));
  assert.equal(u.searchParams.get("modulo"), "tc-temporal");
  assert.equal(u.searchParams.get("estrutura"), "Espaço de Prussak");
  assert.equal(linkAtlas("nao-existe"), "");
  for (const id of Object.keys(ATLAS)) assert.match(linkAtlas(id), /^https:\/\/atlas-neuro\.pages\.dev\/\?modulo=[\w-]+/);
});
