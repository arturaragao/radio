const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..');
const appJs = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const notasJs = fs.readFileSync(path.join(raiz, 'build', 'notas.js'), 'utf8');

test('index.html e app.js têm legenda (#zcap) e setas laterais (.znav) no #zoom', () => {
  assert.match(indexHtml, /id="zcap"/);
  assert.match(indexHtml, /class="znav zprev"/);
  assert.match(indexHtml, /class="znav znext"/);
  assert.match(notasJs, /function ntImgsPagina/);
  assert.match(notasJs, /largura:larg\}/);   // 2.9.0: imagem colada entra com até 48% (antes 100% em toggle)
});

test('zoom(u, lista, idx) atualiza #zcap e navega com zStep', () => {
  const els = new Map();
  const makeEl = (id) => ({
    id,
    hidden: true,
    src: '',
    textContent: '',
    style: {},
    addEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    setPointerCapture() {},
    closest: () => null,
  });
  for (const id of ['#zoom', '#zimg', '#zinfo', '#zcap', '#zst']) els.set(id, makeEl(id));
  const navBtns = [{ hidden: true }, { hidden: true }];

  const doc = {
    querySelector: (s) => els.get(s) || null,
    querySelectorAll: (s) => (s === '#zoom .znav' ? navBtns : []),
    addEventListener() {},
  };
  const fnMatch = appJs.match(/let zl=\[\],zc=\[\][\s\S]*?function zScale[^\n]*\r?\n/);
  assert.ok(fnMatch, 'bloco de funções zoom não encontrado em app.js');

  const ctx = {
    $: (s) => doc.querySelector(s),
    document: doc,
    sess: null,
    tela: 'notas',
    fq: null,
    imgSrc: (x) => x,
  };
  const runner = new Function('ctx', `with (ctx) { ${fnMatch[0]} return { zoom, zStep, zClose, zCapPos }; }`);
  const api = runner(ctx);

  // Simula imagem centralizada em #zst (height 600, img bottom=400)
  els.get('#zst').getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, bottom: 600 });
  els.get('#zimg').getBoundingClientRect = () => ({ left: 100, top: 100, width: 600, height: 300, bottom: 400 });
  els.get('#zcap').offsetHeight = 40;

  api.zoom('./img/a.jpg', [
    { src: './img/a.jpg', desc: 'Descrição A' },
    { src: './img/b.jpg', desc: 'Descrição B' },
  ], 0);

  assert.equal(els.get('#zoom').hidden, false);
  assert.equal(els.get('#zimg').src, './img/a.jpg');
  assert.equal(els.get('#zcap').textContent, 'Descrição A');
  assert.equal(els.get('#zcap').hidden, false);
  assert.equal(els.get('#zcap').style.top, '410px');
  assert.equal(navBtns[0].hidden, false);

  // Simula zoom maior que o stage (img bottom=750 -> limita a sr.height - capH - 8 = 552)
  els.get('#zimg').getBoundingClientRect = () => ({ left: 0, top: -50, width: 800, height: 800, bottom: 750 });
  api.zCapPos();
  assert.equal(els.get('#zcap').style.top, '552px');

  api.zStep(1);
  assert.equal(els.get('#zimg').src, './img/b.jpg');
  assert.equal(els.get('#zcap').textContent, 'Descrição B');
  assert.equal(els.get('#zinfo').textContent, '2/2');

  api.zStep(-1);
  assert.equal(els.get('#zoom').hidden, false);
  assert.equal(els.get('#zimg').src, './img/a.jpg');
  assert.equal(els.get('#zcap').textContent, 'Descrição A');
});

test('ntImgsPagina percorre doc {type:"doc", content:[...]} sem erro e extrai descrição do toggle pai', () => {
  const m = notasJs.match(/function ntImgsPagina\(c\)\{[\s\S]*?\r?\n\}\r?\n/);
  assert.ok(m, 'ntImgsPagina não encontrada em build/notas.js');
  const ctx = {
    window: { BCBR: { imgPronta: () => '' } },
    ntNomeImg: (s) => (s || '').split('/').pop(),
    ntLazyJson: () => ({
      type: 'doc',
      content: [
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 'Tuberculose' }] },
            {
              type: 'detailsContent',
              content: [
                {
                  type: 'details',
                  content: [
                    { type: 'detailsSummary', content: [{ type: 'text', text: 'Caso 1 (5:44)' }] },
                    { type: 'detailsContent', content: [{ type: 'image', attrs: { src: './img/nota-1.jpg' } }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),
  };
  const fn = new Function('ctx', `with (ctx) { ${m[0]} return ntImgsPagina; }`)(ctx);
  const res = fn({});
  assert.deepEqual(res, [{ src: './img/nota-1.jpg', nome: 'nota-1.jpg', desc: 'Caso 1 (5:44)' }]);
});
