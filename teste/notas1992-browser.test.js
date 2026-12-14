// Radio 1.99.2 no Chrome (servidor --simulado, dados fictícios):
// Toggles descritores de imagem (que contêm image e nenhum toggle filho) abrem abertos por padrão;
// toggles de conceito/seção continuam fechados por padrão; fechar um toggle de imagem persiste fechado.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 1.99.2: toggles de imagem abertos por padrão e persistência ao fechar', { timeout: 90000 }, async t => {
  const C = await iniciar({ porta: 8825, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const img = { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } };
  await reset(
    tg('Conceito Pai', tg('Descritor da imagem com achado', img)),
    tg('Seção Sem Imagem', par('Texto'))
  );
  await espera(100);

  const ini = await ev(`(() => {
    const ds = [...document.querySelectorAll('.nt-pm [data-type="details"]')];
    return ds.map(d => ({ txt: d.querySelector('summary')?.textContent, open: d.classList.contains('is-open'), imgTgl: d.dataset.imgTgl || null }));
  })()`);
  assert.equal(ini[0].open, false, 'toggle pai continua fechado');
  assert.equal(ini[1].open, true, 'toggle descritor de imagem abre aberto por padrão');
  assert.equal(ini[1].imgTgl, '1');
  assert.equal(ini[2].open, false, 'toggle sem imagem continua fechado');

  // Fecha o toggle de imagem clicando na seta e recarrega o editor
  await ev("document.querySelectorAll('.nt-pm [data-type=\"details\"]')[1].querySelector(':scope > .nt-seta').click()");
  await espera(80);
  const posId = await ev("document.querySelectorAll('.nt-pm [data-type=\"details\"]')[1].dataset.id");
  const temNeg = await ev(`ntAbertosLer().has('!${posId}')`);
  assert.equal(temNeg, true, 'fechar toggle de imagem grava estado fechado');
  assert.equal(await ev(`ntAberto('${posId}', true)`), false, 'ntAberto respeita fechamento manual');
});
