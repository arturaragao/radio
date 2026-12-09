// Radio 1.92.1: barra das Notas sem espaco extra no topo, carregamento rapido em sw.js/shim.js e sem icone quebrado em Notas/Flashcards/Questoes.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { iniciar, espera } = require('./chrome-util.js');
const raiz = path.resolve(__dirname, '..');

test('sw.js e shim.js: sem raw.githubusercontent.com com PAT e com deduplicacao', () => {
  const sw = fs.readFileSync(path.join(raiz, 'sw.js'), 'utf8');
  const shim = fs.readFileSync(path.join(raiz, 'shim.js'), 'utf8');
  assert.doesNotMatch(sw, /https:\/\/raw\.githubusercontent\.com/);
  assert.doesNotMatch(shim, /https:\/\/raw\.githubusercontent\.com/);
  assert.match(sw, /localProm/);
  assert.match(sw, /imgEmVoo/);
  assert.match(shim, /imgLocalProm/);
});

test('1.92.1: barra das Notas estavel no topo e imagens sem icone quebrado', { timeout: 90000 }, async t => {
  const C = await iniciar({ porta: 8799, largura: 1280, altura: 900 }); t.after(() => C.fim());
  const { ev, ate } = C;

  await t.test('Notas: barra no topo sem gap de 18px, identica ao rolar', async () => {
    await C.abre('notas'); await ate("!!NT.ed&&!!document.querySelector('.nt-topo')");
    const topo = await ev("(()=>{const h=document.querySelector('header').getBoundingClientRect(),b=document.querySelector('.nt-topo').getBoundingClientRect();return {h:b.height,gap:b.top-h.bottom}})()");
    assert.ok(Math.abs(topo.gap) <= 2, 'gap no topo: ' + topo.gap);
    await ev("window.scrollTo(0,300);0"); await espera(150);
    const rol = await ev("(()=>{const h=document.querySelector('header').getBoundingClientRect(),b=document.querySelector('.nt-topo').getBoundingClientRect();return {h:b.height,gap:b.top-h.bottom}})()");
    assert.ok(Math.abs(rol.h - topo.h) <= 1 && Math.abs(rol.gap - topo.gap) <= 1, JSON.stringify({ topo, rol }));
  });

  await t.test('Flashcards e Questoes: imagem em carregamento fica oculta (opacity 0) e aparece no load', async () => {
    const fc = await ev(`(() => {
      const wrap = document.createElement('div');
      wrap.innerHTML = fcImgsHtml(['./img/nao-existe-teste.png']);
      document.body.appendChild(wrap);
      const w = wrap.querySelector('.fc-img-w'), im = wrap.querySelector('.fc-img');
      const op = getComputedStyle(im).opacity, temCarg = w.classList.contains('carregando');
      im.dispatchEvent(new Event('load'));
      const depois = w.classList.contains('carregando'), opDepois = getComputedStyle(im).opacity;
      wrap.remove();
      return { temCarg, op, depois, opDepois };
    })()`);
    assert.equal(fc.temCarg, true);
    assert.equal(fc.op, '0');
    assert.equal(fc.depois, false);
    assert.equal(fc.opDepois, '1');

    const gal = await ev(`(() => {
      const wrap = document.createElement('div');
      wrap.className = 'gal';
      wrap.innerHTML = '<div class="galm"><img class="img-carregando" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onload="this.classList.remove(\\'img-carregando\\')"></div>';
      document.body.appendChild(wrap);
      const im = wrap.querySelector('img');
      const op = getComputedStyle(im).opacity, temCarg = im.classList.contains('img-carregando');
      im.dispatchEvent(new Event('load'));
      const depois = im.classList.contains('img-carregando'), opDepois = getComputedStyle(im).opacity;
      wrap.remove();
      return { temCarg, op, depois, opDepois };
    })()`);
    assert.equal(gal.temCarg, true);
    assert.equal(gal.op, '0');
    assert.equal(gal.depois, false);
    assert.equal(gal.opDepois, '1');
  });

  await t.test('qReusa: virar flashcard ou responder questao nao esconde imagem ja carregada', async () => {
    const r = await ev(`(async () => {
      const box = document.createElement('div');
      document.body.appendChild(box);
      const px = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      box.innerHTML = '<span class="fc-img-w"><img class="fc-img" data-u="u1" src="' + px + '"></span><div class="gal"><div class="galm"><img data-u="u2" src="' + px + '"></div></div>';
      await Promise.all([...box.querySelectorAll('img')].map(i => i.complete && i.naturalWidth ? Promise.resolve() : new Promise(ok => { i.onload = ok; i.onerror = ok; })));
      const v = qGuarda(box);
      box.innerHTML = '<span class="fc-img-w carregando"><img class="fc-img" data-u="u1" src="' + px + '"></span><div class="gal"><div class="galm"><img class="img-carregando" data-u="u2" src="' + px + '"></div></div>';
      qReusa(box, v);
      const fcW = box.querySelector('.fc-img-w'), fcIm = box.querySelector('.fc-img'), qIm = box.querySelector('.galm > img');
      const res = {
        fcCarg: fcW.classList.contains('carregando'),
        fcOp: getComputedStyle(fcIm).opacity,
        qCarg: qIm.classList.contains('img-carregando'),
        qOp: getComputedStyle(qIm).opacity
      };
      box.remove();
      return res;
    })()`);
    assert.equal(r.fcCarg, false);
    assert.equal(r.fcOp, '1');
    assert.equal(r.qCarg, false);
    assert.equal(r.qOp, '1');
  });
});
