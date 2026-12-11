// Radio 1.78.0 no Chrome: link de página sem caixa/ícone, painel que monta do cache sem esperar a rede, link para bloco (?pagina=…&bloco=…).
// Só servidor local com dados fictícios (--simulado).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar } = require('./chrome-util.js');

test('Radio 1.78.0: link de página discreto, painel instantâneo, link para bloco', { timeout: 180000 }, async t => {
  const C = await iniciar({ porta: 8818, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, espera } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");
  const bl = (id, c) => ({ id, atualizado: '2026-12-01T00:00:00.000Z', conteudo: { ...c, attrs: { ...(c.attrs || {}), id } } });
  const txt = s => ({ type: 'text', text: s });
  const par = (id, s) => bl(id, { type: 'paragraph', content: s ? [txt(s)] : undefined });
  const mk = async (id, titulo, blocos) => ev(`(()=>{pgMuda(l=>l.push(${JSON.stringify({ id, titulo, fixada: false, pasta: '', ordem: 900, criado: '2026-12-01T00:00:00.000Z', atualizado: '2026-12-01T00:00:00.000Z', doc: { v: 1, blocos } })}));return 1})()`);
  const detN = (id, titulo, filhos) => ({ type: 'details', attrs: { id }, content: [{ type: 'detailsSummary', content: [txt(titulo)] }, { type: 'detailsContent', content: filhos }] });
  const det = (id, titulo, filhos) => bl(id, detN(id, titulo, filhos));
  const imgs = Array.from({ length: 30 }, (_, i) => bl('im' + i, { type: 'image', attrs: { src: './img/fict' + i + '.png' } }));
  const lk = href => ({ type: 'text', text: 'ir ao bloco', marks: [{ type: 'link', attrs: { href } }] });
  // A: toggles aninhados com o alvo X dentro; muita página para rolar
  await mk('pga178', 'Pagina A fict', [
    ...Array.from({ length: 40 }, (_, i) => par('pa' + i, 'linha ' + i)),
    det('t_ext', 'externo', [detN('t_int', 'interno', [{ type: 'paragraph', attrs: { id: 'alvoX' }, content: [txt('ALVO X')] }])]),
    ...Array.from({ length: 40 }, (_, i) => par('pz' + i, 'fim ' + i))]);
  await mk('pgb178', 'Pagina B fict', [
    bl('lkb', { type: 'paginaLink', attrs: { pagina: 'pga178' } }),
    bl('pl', { type: 'paragraph', content: [lk('./?pagina=pga178&bloco=alvoX')] }),
    ...imgs, par('pb1', 'texto de B')]);
  await mk('pgc178', 'Pagina C fict', [par('pc1', 'texto de C'), bl('lkc', { type: 'paginaLink', attrs: { pagina: 'pgb178' } })]);
  await ev("ntPainelAbre('pgc178')");
  await ate("NT.pagina==='pgc178'&&!!NT.ed&&!NT.carregando");

  // (a) visual: sem ícone, cartão leve com borda 1px e peso 500
  await ate("!!document.querySelector('.nt-plink')");
  const est = await ev("(()=>{const e=document.querySelector('.nt-plink'),s=getComputedStyle(e);return {t:e.textContent,b:s.borderTopWidth,bg:s.backgroundColor,w:s.fontWeight,r:s.borderRadius}})()");
  assert.ok(!est.t.includes('📄'), 'sem ícone');
  assert.equal(est.b, '1px');
  assert.equal(est.r, '8px');
  assert.doesNotMatch(est.bg, /rgba\(0, 0, 0, 0\)|transparent/);
  assert.equal(est.w, '500');

  // (b) painel de página em cache monta sem esperar a rede lenta
  await ev("(()=>{const o=SyncNotas.abrirPagina,l=SyncNotas.listarPaginas;window.__lento=ms=>new Promise(r=>setTimeout(r,ms));SyncNotas.abrirPagina=async(...a)=>{await __lento(3000);return o(...a)};SyncNotas.listarPaginas=async(...a)=>{await __lento(3000);return l(...a)};return 1})()");
  const t0 = Date.now();
  await ev("ntPeekAbre('pgb178')");
  await ate("NP?.pagina==='pgb178'&&!!NP.ed&&document.querySelector('#nt_pan .nt-pm')?.textContent.includes('texto de B')");
  const ms = Date.now() - t0;
  const med = await ev("(()=>{const t=performance.now();return ntPeekAbre('pgb178').then(()=>NP?.ed?performance.now()-t:-1)})()");
  console.log('peek 30 imagens: ms (ate/CDP)=', ms, ' ntPeekAbre ate montar (ms)=', med);
  assert.ok(ms < 2500, 'conteúdo antes da resposta da rede (3 s): ' + ms);
  assert.equal(await ev("document.querySelectorAll('#nt_pan img.nt-img').length"), 30);
  assert.equal(await ev("[...document.querySelectorAll('#nt_pan img.nt-img')].every(i=>i.loading==='lazy'&&i.decoding==='async')"), true);

  await ev("(()=>{window.__lento=()=>Promise.resolve();return 1})()");
  // (c) link ?pagina=A&bloco=X no peek de B: fecha o peek, abre A, toggles abertos, X visível
  await ev("document.querySelector('#nt_pan a[href*=bloco]').click()");
  await ate("!document.getElementById('nt_pan')&&NT.pagina==='pga178'&&!!NT.ed&&!NT.carregando");
  await ate("document.querySelector('.nt-pm [data-id=t_int]')?.classList.contains('is-open')");
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=t_ext]').classList.contains('is-open')"), true);
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=alvoX]').classList.contains('nt-alvo')"), true, 'destacado');
  await espera(300);
  assert.equal(await ev("(()=>{const r=document.querySelector('.nt-pm [data-id=alvoX]').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"), true, 'alvo visível');
  assert.ok(await ev("ntBlocoHref('?pagina=a&bloco=b')?.b==='b'&&ntBlocoHref('./?pagina=a').b===''"));

  // (d) link de texto ?pagina=B sem bloco: abre como página normal e empilha Voltar (D -> B -> C -> Voltar -> B -> Voltar -> D)
  await mk('pgd178', 'Pagina D fict', [bl('pd', { type: 'paragraph', content: [{ type: 'text', text: 'abre B', marks: [{ type: 'link', attrs: { href: './?pagina=pgb178' } }] }] })]);
  await mk('pge178', 'Pagina E fict', [bl('pe', { type: 'paragraph', content: [{ type: 'text', text: 'abre C', marks: [{ type: 'link', attrs: { href: './?pagina=pgc178' } }] }] })]);
  await ev("ntPainelAbre('pgd178')");
  await ate("NT.pagina==='pgd178'&&!!NT.ed&&!NT.carregando");
  await ev("document.querySelector('.nt-pm a[href*=pagina]').click()");
  await ate("NT.pagina==='pgb178'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.getElementById('nt_pan')"), null);
  assert.equal(await ev("!!document.getElementById('nt_volta')"), true);
  await ev("NT.ed.commands.setContent('<p><a href=\"./?pagina=pgc178\">abre C</a></p>')");
  await ev("document.querySelector('.nt-pm a[href*=pagina]').click()");
  await ate("NT.pagina==='pgc178'&&!!NT.ed&&!NT.carregando");
  await ev("document.getElementById('nt_volta').click()");
  await ate("NT.pagina==='pgb178'&&!!NT.ed&&!NT.carregando");
  await ev("document.getElementById('nt_volta').click()");
  await ate("NT.pagina==='pgd178'&&!!NT.ed&&!NT.carregando");
});
