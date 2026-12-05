// Radio 1.84.0 (layout de celular): ntUltSalva guarda a página anterior e o CSS do celular fica só em @media(max-width:600px).
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const raiz = path.resolve(__dirname, '..');

test('ntUltSalva: anterior só muda quando a página muda', () => {
  const src = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
  const m = src.match(/function ntUltSalva\(id\)\{[^\n]*\}/);
  assert.ok(m, 'função presente no app.js gerado');
  const store = {};
  const ctx = { localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) } } };
  vm.runInNewContext(m[0] + ';ctx.f=ntUltSalva', Object.assign(ctx, { ctx }));
  ctx.f('a'); assert.equal(store.bcbr_ultima_pagina, 'a'); assert.equal(store.bcbr_pagina_anterior, undefined);
  ctx.f('b'); assert.equal(store.bcbr_ultima_pagina, 'b'); assert.equal(store.bcbr_pagina_anterior, 'a');
  ctx.f('b'); assert.equal(store.bcbr_pagina_anterior, 'a');
});

test('CSS do celular: regras novas só dentro do @media(max-width:600px)', () => {
  const css = fs.readFileSync(path.join(raiz, 'build', 'extra.css'), 'utf8'), i = css.indexOf('/* 1.84.0: celular');
  assert.ok(i > 0);
  const bloco = css.slice(i), fora = bloco.slice(0, bloco.indexOf('@media(max-width:600px){'));
  assert.ok(!/header nav\{|\.qa-fab\{/.test(fora), 'nada de nav/fab fora do @media');
  assert.match(bloco, /header nav\{position:fixed/);
});
