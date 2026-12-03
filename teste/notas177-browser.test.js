// Radio 1.77.0 no Chrome: link de página abre painel flutuante (peek) sem mexer na página de baixo; páginas ocultas na lateral.
// Só servidor local com dados fictícios (--simulado).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar } = require('./chrome-util.js');

test('Radio 1.77.0: painel flutuante de página e páginas ocultas', { timeout: 180000 }, async t => {
  const C = await iniciar({ porta: 8817, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, click, espera, especial, confirmado } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");
  const bl = (id, c) => ({ id, atualizado: '2026-12-01T00:00:00.000Z', conteudo: { ...c, attrs: { ...(c.attrs || {}), id } } });
  const txt = s => ({ type: 'text', text: s });
  const par = (id, s) => bl(id, { type: 'paragraph', content: s ? [txt(s)] : undefined });
  const mk = async (id, titulo, blocos, extra = {}) => ev(`(()=>{pgMuda(l=>l.push(${JSON.stringify({ id, titulo, fixada: false, pasta: '', ordem: 900, criado: '2026-12-01T00:00:00.000Z', atualizado: '2026-12-01T00:00:00.000Z', doc: { v: 1, blocos }, ...extra })}));return 1})()`);
  const longa = Array.from({ length: 60 }, (_, i) => par('pa' + i, 'linha ' + i));
  await mk('pgb177', 'Pagina B fict', [par('pb1', 'texto de B')]);
  await mk('pgo177', 'Atlas oculto fict', [par('po1', 'texto oculto')], { oculta: true });
  await mk('pga177', 'Pagina A fict', [
    bl('tg1', { type: 'details', content: [{ type: 'detailsSummary', content: [txt('toggle A')] }, { type: 'detailsContent', content: [{ type: 'paragraph', content: [txt('dentro')] }] }] }),
    bl('lk1', { type: 'paginaLink', attrs: { pagina: 'pgb177' } }),
    bl('lk2', { type: 'paginaLink', attrs: { pagina: 'pgo177' } }),
    ...longa]);
  await ev("ntPainelAbre('pga177')");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando&&document.querySelectorAll('.nt-plink').length>=2");
  const abreA = async () => {
    await ev("(()=>{const d=document.querySelector('.nt-pm [data-type=details]');ntPoeAberto(d,true);window.scrollTo(0,300);return 1})()");
    await espera(200);
    return ev("scrollY");
  };
  const y0 = await abreA();
  assert.ok(y0 > 0, 'a página rolou');

  // (a) clique no link: painel com B; clique fora fecha; A intacta
  await ev("document.querySelector('.nt-plink[data-pagina=pgb177]').click()");
  await ate("NP?.pagina==='pgb177'&&!!NP.ed&&!!document.getElementById('nt_pan')");
  assert.equal(await ev("NT.pagina"), 'pga177', 'a página de baixo não mudou');
  assert.match(await ev("document.querySelector('#nt_pan .nt-pm').textContent"), /texto de B/);
  assert.equal(await ev("document.querySelector('#nt_pan .nt-pan-titulo').value"), 'Pagina B fict');
  const ed0 = await ev("(window.__ed=NT.ed,1)");
  await ev("(()=>{const p=document.getElementById('nt_pan'),r=p.getBoundingClientRect();p.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));p.click();return 1})()");
  await ate("!document.getElementById('nt_pan')&&NP===null");
  assert.equal(await ev("window.__ed===NT.ed"), true, 'o editor de A não foi recriado');
  assert.ok(Math.abs((await ev("scrollY")) - y0) <= 1, 'mesma rolagem');
  assert.equal(await ev("document.querySelector('.nt-pm [data-type=details]').classList.contains('is-open')"), true, 'toggle continua aberto');

  // (b) Esc fecha
  await ev("document.querySelector('.nt-plink[data-pagina=pgb177]').click()");
  await ate("NP?.pagina==='pgb177'&&!!NP.ed");
  await ev("NP.ed.commands.focus('end')");
  await especial('Escape');
  await ate("!document.getElementById('nt_pan')");
  assert.ok(Math.abs((await ev("scrollY")) - y0) <= 1);

  // (c) editar B no painel salva
  await ev("document.querySelector('.nt-plink[data-pagina=pgb177]').click()");
  await ate("NP?.pagina==='pgb177'&&!!NP.ed");
  await ev("NP.ed.chain().focus('end').insertContent('EDITADO NO PAINEL').run()");
  await click('#nt_pan [data-a="x"]');
  await ate("!document.getElementById('nt_pan')");
  assert.ok(await confirmado(), 'salvou');
  const pb = await ev("SyncNotas.abrirPagina('pgb177')");
  assert.match(JSON.stringify(pb.doc.blocos), /EDITADO NO PAINEL/);
  assert.equal(await ev("NT.pagina"), 'pga177');

  // (d) página oculta: fora da lateral, abre pelo link, aparece na busca (Atlas)
  const lat = await ev("document.getElementById('nt_lat').textContent");
  assert.ok(lat.includes('Pagina B fict') && !lat.includes('Atlas oculto fict'), 'oculta não aparece na lateral');
  await ev("document.querySelector('.nt-plink[data-pagina=pgo177]').click()");
  await ate("NP?.pagina==='pgo177'&&!!NP.ed");
  assert.match(await ev("document.querySelector('#nt_pan .nt-pm').textContent"), /texto oculto/);
  await click('#nt_pan [data-a="x"]');
  await ate("!document.getElementById('nt_pan')");
  assert.equal(await ev("ntPaginasMeta().find(p=>p.id==='pgo177')?.oculta"), true, 'índice guarda oculta');
  await ev("ntPainelAbre('pgo177')");
  await ate("NT.pagina==='pgo177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('#nt_pan')"), null);
  assert.equal(await ev("(location.search.match(/pagina=([^&]+)/)||[])[1]"), 'pgo177');

  // (e) 1.77.2: Largura completa por página no menu ⋯
  await ev("ntPainelAbre('pga177')");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('.nt').classList.contains('larga')"), false);
  await ev("document.querySelector('.nt-pg-opcoes').click()");
  await ate("!!document.querySelector('#nt_pg_menu [data-larga]')");
  await ev("document.querySelector('#nt_pg_menu [data-larga]').click()");
  assert.equal(await ev("document.querySelector('.nt').classList.contains('larga')"), true);
  assert.equal(await ev("getComputedStyle(document.getElementById('nt_raiz')).maxWidth"), 'none');
  assert.equal(await ev("ntPaginasMeta().find(p=>p.id==='pga177')?.larga"), true);
  // Troca para página B: não deve herdar largura completa
  await ev("ntPainelAbre('pgb177')");
  await ate("NT.pagina==='pgb177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('.nt').classList.contains('larga')"), false);
  // Volta para página A: mantém largura completa e desliga pelo menu
  await ev("ntPainelAbre('pga177')");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('.nt').classList.contains('larga')"), true);
  await ev("document.querySelector('.nt-pg-opcoes').click()");
  await ate("!!document.querySelector('#nt_pg_menu [data-larga]')");
  await ev("document.querySelector('#nt_pg_menu [data-larga]').click()");
  assert.equal(await ev("document.querySelector('.nt').classList.contains('larga')"), false);
  assert.equal(await ev("getComputedStyle(document.getElementById('nt_raiz')).maxWidth"), '708px');
  assert.deepEqual(C.erros.filter(e => !/Failed to load resource|ERR_/.test(String(e))), []);
});
