// Radio 1.85.0 (celular + Flashcards por tema): dados 100% ficticios.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const raiz = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(raiz, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(raiz, 'build', 'extra.css'), 'utf8');

// extrai "function nome(...){...}" do app.js gerado, casando as chaves
function fn(nome) {
  const i = app.indexOf('function ' + nome + '(');
  assert.ok(i >= 0, 'funcao ausente: ' + nome);
  let d = 0, j = app.indexOf('{', i);
  for (let k = j; k < app.length; k++) { const c = app[k]; if (c === '{') d++; else if (c === '}' && --d === 0) return app.slice(i, k + 1); }
  throw new Error('chaves nao fecham: ' + nome);
}
const linha = re => { const m = app.match(re); assert.ok(m, 'linha ausente: ' + re); return m[0]; };

test('painel de paginas: abrir uma pagina no celular fecha o painel', () => {
  const chamadas = [];
  const el = { classList: { remove() {}, add() { chamadas.push('fecha') } }, setAttribute() {} };
  const ctx = { NT: { latMov: true, latHist: true }, document: { querySelector: () => el, getElementById: () => el }, ntMovel: () => ctx.movel, movel: true, ntLateralAlterna: () => { chamadas.push('alterna') }, ntLateralFechaHover: () => {}, ntPainelAbre: id => chamadas.push('abre:' + id), ntAntes: () => chamadas.push('antes') };
  vm.runInNewContext(fn('ntLateralFechaMovel') + fn('ntPgClique') + ';ctx.f=ntPgClique', Object.assign(ctx, { ctx }));
  assert.equal(ctx.f({}, 'r3'), false);
  assert.deepEqual(chamadas, ['fecha', 'abre:r3'], '1.88.0: fecha sem passar por ntLateralAlterna (que fazia history.back)');
  assert.equal(ctx.NT.latMov, false); assert.equal(ctx.NT.latHist, false);
  // painel ja fechado: nao fecha de novo
  chamadas.length = 0; ctx.f({}, 'r3');
  assert.deepEqual(chamadas, ['abre:r3']);
  // no computador o painel fixo nao fecha
  chamadas.length = 0; ctx.movel = false; ctx.NT.latMov = true; ctx.f({}, 'r3');
  assert.deepEqual(chamadas, ['abre:r3']);
});

function ctxFlash(cards, fcs = {}) {
  const ctx = { fcs, fcTema: '', fcTemas: new Set(), fcArvAb: new Set(), fcArvQ: '', stp() {}, ek: s => JSON.stringify(s), render() {}, AREA_BY: {}, esc: s => String(s ?? '').replaceAll('"', '&quot;').replaceAll("'", '&#39;'), norm: s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() };
  ctx.fcMeta = c => ({ chave: c.chave, comImagem: false });
  ctx.fcTemImagem = () => false;
  const src = ['fcChaveParts', 'fcChaveLabel', 'fcAgrupaTemas', 'fcTemaOk1', 'fcTemaOk', 'fcTemaMarca', 'fcArvTgl', 'fcArvoreHtml', 'fcArvLabel', 'selEstado', 'selToggle', 'arvNos'].map(fn).join('\n')
    + ';ctx.api={fcAgrupaTemas,fcTemaOk,fcTemaMarca,fcArvTgl,fcArvoreHtml}';
  vm.runInNewContext(src, Object.assign(ctx, { ctx }));
  return ctx;
}
const CARDS = [
  { id: 'a', chave: 'tor|Infeccoes|Pneumonia' }, { id: 'b', chave: 'tor|Infeccoes|Tuberculose' },
  { id: 'c', chave: 'tor|Nodulo|' }, { id: 'd', chave: 'dig|Figado|Esteatose' }, { id: 'e', chave: '' }
];

test('arvore de temas dos flashcards: agrupa area/tema/subtema, conta cards e vencidos/novos, "Sem tema" nao some', () => {
  const agora = Date.now();
  const x = ctxFlash(CARDS, { b: [2.5, 3, 2, agora - 1000, 0, 0, 0], c: [2.5, 3, 2, agora + 9e6, 0, 0, 0] });
  const { areas, sem } = x.api.fcAgrupaTemas(CARDS);
  assert.equal(sem.n, 1);
  const tor = areas.find(a => a.a === 'tor'), dig = areas.find(a => a.a === 'dig');
  assert.equal(tor.n, 3); assert.equal(dig.n, 1);
  const inf = tor.temas.find(t => t.nm === 'Infeccoes');
  assert.equal(inf.n, 2); assert.deepEqual(Array.from(inf.subs, s => s.nm).sort(), ['Pneumonia', 'Tuberculose']);
  assert.equal(inf.ven, 1, 'Tuberculose vencida'); assert.equal(inf.nov, 1, 'Pneumonia nova');
  assert.equal(tor.temas.find(t => t.nm === 'Nodulo').ven, 0);
  const html = x.api.fcArvoreHtml(areas, sem);
  assert.match(html, /data-k="tor\|"/); assert.match(html, /Sem tema/); assert.match(html, /<span class="ct">3<\/span>/);
  assert.doesNotMatch(html, /data-k="tor\|Infeccoes\|Pneumonia"/, 'subtema so aparece com o tema aberto');
  x.fcArvAb.add('tor|'); x.fcArvAb.add('tor|Infeccoes|');
  assert.match(x.api.fcArvoreHtml(areas, sem), /data-k="tor\|Infeccoes\|Pneumonia"/);
});

test('arvore: marcar um no marca os filhos e o filtro vale como OU', () => {
  const x = ctxFlash(CARDS);
  x.api.fcTemaMarca('tor|Infeccoes|Pneumonia');
  x.api.fcTemaMarca('tor|');   // pai absorve o filho ja marcado
  assert.deepEqual([...x.fcTemas], ['tor|']);
  assert.deepEqual(CARDS.filter(c => x.api.fcTemaOk(c)).map(c => c.id), ['a', 'b', 'c']);
  x.api.fcTemaMarca('tor|Infeccoes|Pneumonia');   // coberto pelo pai: ignora
  assert.deepEqual([...x.fcTemas], ['tor|']);
  x.api.fcTemaMarca('__sem__');
  assert.deepEqual(CARDS.filter(c => x.api.fcTemaOk(c)).map(c => c.id), ['a', 'b', 'c', 'e']);
  x.api.fcTemaMarca('tor|'); x.api.fcTemaMarca('__sem__');
  assert.equal(CARDS.filter(c => x.api.fcTemaOk(c)).length, CARDS.length, 'sem selecao = todos');
});

test('flashcard em revisao: "Frente" vem depois dos 4 botoes e o bloco de notas fica sticky acima da barra', () => {
  const i = app.indexOf('function vFcStudy('), v = app.slice(i, app.indexOf('function cardHoje(', i));
  const g4 = v.indexOf('class="g4'), fr = v.indexOf('fc-frente');
  assert.ok(g4 > 0 && fr > g4, 'botao Frente depois do Facil no HTML');
  assert.match(v, /<div class="fc-acao\$\{fq\.shown\?' fc-grade':''\}">/);
  assert.match(css, /\.fc-acao\.fc-grade\{position:static/, '1.90.0: notas rolam com a pagina no celular');
  assert.doesNotMatch(css, /\.fc-acao\.fc-grade\{position:sticky/);
  assert.ok(v.indexOf('class="fc-acao') < v.indexOf('class="fcnavbar"'), '1.90.0: Mostrar resposta em cima, fileira N de M embaixo');
  assert.doesNotMatch(css, /\.fc-acao\{position:sticky/, '1.88.0: Mostrar resposta nao fica sticky');
});

test('barra de abas inferior: nunca escondida e conteudo com folga embaixo', () => {
  assert.doesNotMatch(css, /body\.ed-foco header nav\{display:none\}/);
  assert.match(css, /header nav\{display:flex!important;transform:none!important/);
  assert.match(css, /body main,body\.emquiz:is\([^)]*\) main\{padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom,0px\) \+ 32px\)\}/);
  assert.doesNotMatch(app, /nt-continua/, 'Continuar estudando removido');
});
