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
    await ev("(()=>{document.querySelector('.nt-pm [data-type=details] > button').click();window.scrollTo(0,300);return 1})()");
    await espera(200);
    return ev("scrollY");
  };
  const y0 = await abreA();
  assert.ok(y0 > 0, 'a página rolou');

  // (a) clique no link: abre B como página normal (sem painel flutuante); Voltar restaura A com rolagem e toggle
  await ev("document.querySelector('.nt-plink[data-pagina=pgb177]').click()");
  await ate("NT.pagina==='pgb177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.getElementById('nt_pan')"), null, 'sem painel flutuante');
  assert.match(await ev("document.querySelector('#nt_raiz .nt-pm').textContent"), /texto de B/);
  assert.equal(await ev("document.getElementById('nt_titulo').value"), 'Pagina B fict');
  assert.equal(await ev("!!document.getElementById('nt_volta')"), true, 'botão Voltar visível');
  assert.equal(await ev("document.getElementById('nt_volta').closest('.nt-titulo-wrap .nt-nav-lat')!==null && document.getElementById('nt_volta').textContent==='←'"), true, 'seta ← sutil na lateral esquerda do título');
  assert.ok(await ev("document.getElementById('nt_volta').getBoundingClientRect().right <= document.getElementById('nt_titulo').getBoundingClientRect().left + 2"), 'seta à esquerda do título');
  assert.ok(await ev("Math.abs(document.querySelector('.nt-titulo-wrap').getBoundingClientRect().left - document.getElementById('nt_raiz').getBoundingClientRect().left) <= 1 && Math.abs(document.getElementById('nt_titulo').getBoundingClientRect().left - document.querySelector('#nt_raiz .nt-pm > *').getBoundingClientRect().left) <= 1"), 'título alinhado com o conteúdo');
  await ev("document.getElementById('nt_volta').click()");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");
  await ate("document.querySelector('.nt-pm [data-type=details]')?.classList.contains('is-open')");
  assert.ok(Math.abs((await ev("scrollY")) - y0) <= 1, 'mesma rolagem');

  // (b) editar B após abrir pelo link salva e Voltar retorna para A
  await ev("document.querySelector('.nt-plink[data-pagina=pgb177]').click()");
  await ate("NT.pagina==='pgb177'&&!!NT.ed&&!NT.carregando");
  await ev("NT.ed.chain().focus('end').insertContent('EDITADO NA PAGINA').run()");
  await ev("ntSalvaDoc()");
  assert.ok(await confirmado(), 'salvou');
  const pb = await ev("SyncNotas.abrirPagina('pgb177')");
  assert.match(JSON.stringify(pb.doc.blocos), /EDITADO NA PAGINA/);
  await ev("document.getElementById('nt_volta').click()");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");

  // (d) página oculta: fora da lateral, abre pelo link como página normal, aparece na busca (Atlas)
  const lat = await ev("document.getElementById('nt_lat').textContent");
  assert.ok(lat.includes('Pagina B fict') && !lat.includes('Atlas oculto fict'), 'oculta não aparece na lateral');
  await ev("document.querySelector('.nt-plink[data-pagina=pgo177]').click()");
  await ate("NT.pagina==='pgo177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.getElementById('nt_pan')"), null);
  assert.match(await ev("document.querySelector('#nt_raiz .nt-pm').textContent"), /texto oculto/);
  assert.equal(await ev("ntPaginasMeta().find(p=>p.id==='pgo177')?.oculta"), true, 'índice guarda oculta');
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
  assert.ok(await ev("parseFloat(getComputedStyle(document.querySelector('.nt-conteudo')).paddingLeft) >= 24"), 'margem esquerda estilo Notion na largura completa');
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

  // (f) 1.93.2: link de página isolado na linha em estilo cartão leve (sem sublinhado); negrito só na pasta Atlas
  await mk('pg_lnk', 'Link estilo', [bl('plk', { type: 'paragraph', content: [{ type: 'text', text: 'Ir para B', marks: [{ type: 'link', attrs: { href: './?pagina=pgb177' } }] }] })]);
  await ev("ntPainelAbre('pg_lnk')");
  await ate("NT.pagina==='pg_lnk'&&!!NT.ed&&!NT.carregando");
  const stFora = await ev("(()=>{const a=document.querySelector('.nt-pm a[href*=\"?pagina=\"]'),pm=document.querySelector('.nt-pm');const sa=getComputedStyle(a),sp=getComputedStyle(pm);return {w:sa.fontWeight,u:sa.textDecorationLine,b:sa.borderTopWidth,r:sa.borderRadius,eq:sa.color===sp.color,atlas:document.querySelector('.nt').classList.contains('atlas')}})()");
  assert.equal(stFora.w, '500');
  assert.equal(stFora.u, 'none');
  assert.equal(stFora.b, '1px');
  assert.equal(stFora.r, '8px');
  assert.equal(stFora.eq, true);
  assert.equal(stFora.atlas, false);
  await ev("(()=>{ntPastasMuda(l=>l.push({id:'fatlas179',titulo:'Atlas',ordem:90}));pgMuda(l=>{const p=l.find(x=>x.id==='pg_lnk');if(p)p.pasta='fatlas179'});return 1})()");
  await ate("document.querySelector('.nt').classList.contains('atlas')");
  assert.equal(await ev("getComputedStyle(document.querySelector('.nt-pm a[href*=\"?pagina=\"]')).fontWeight"), '700');
  // (g) 1.79.4: escadinha restrita à hierarquia real da página/pasta (página raiz nunca mostra trilha; oculta não herda página de outra pasta)
  await ev("NTN.pilha.length=0;NTN.fut.length=0;ntPainelAbre('pgb177',{semPilha:true})");
  await ate("NT.pagina==='pgb177'&&!!NT.ed&&!NT.carregando");
  await ev("ntPainelAbre('pga177')");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('.nt-trilha')"), null, 'página raiz não mostra trilha acima do título');
  assert.equal(await ev("!!document.getElementById('nt_volta')"), true, 'mas mantém seta ← para voltar');
  // Cria subpágina com origem.mae em 2 níveis (R3 -> Sub1 -> Sub2), vindo antes de outra página/pasta ('pg_lnk' em Atlas)
  await mk('pg_r3', 'R3 fict', [par('r3p', 'raiz')], { pasta: 'f_laudos' });
  await mk('pg_sub1', 'Tomografia fict', [par('s1p', 'tc')], { pasta: 'f_laudos', oculta: true, origem: { tipo: 'divisao', mae: 'pg_r3' } });
  await mk('pg_sub2', 'Abdome fict', [par('s2p', 'abd')], { pasta: 'f_laudos', oculta: true, origem: { tipo: 'divisao', mae: 'pg_sub1' } });
  await ev("NTN.pilha.length=0;NTN.fut.length=0;ntPainelAbre('pg_lnk',{semPilha:true})");
  await ate("NT.pagina==='pg_lnk'&&!!NT.ed&&!NT.carregando");
  await ev("ntPainelAbre('pg_r3')");
  await ate("NT.pagina==='pg_r3'&&!!NT.ed&&!NT.carregando");
  await ev("ntPainelAbre('pg_sub1')");
  await ate("NT.pagina==='pg_sub1'&&!!NT.ed&&!NT.carregando");
  await ev("ntPainelAbre('pg_sub2')");
  await ate("NT.pagina==='pg_sub2'&&!!NT.ed&&!NT.carregando");
  assert.deepEqual(await ev("[...document.querySelectorAll('.nt-trilha-bt')].map(b=>b.dataset.pg)"), ['pg_r3', 'pg_sub1'], 'trilha mostra só R3 -> Tomografia, sem vazar pg_lnk de outra pasta');
  assert.ok(await ev("document.querySelector('.nt-trilha').getBoundingClientRect().right <= document.getElementById('nt_titulo').getBoundingClientRect().left + 2"), 'trilha na lateral esquerda do título');
  assert.ok(await ev("document.querySelector('.nt-trilha-bt[data-pg=\"pg_r3\"]').getBoundingClientRect().left < document.querySelector('.nt-trilha-bt[data-pg=\"pg_sub1\"]').getBoundingClientRect().left"), 'escadinha diagonal alinhada pela esquerda');
  assert.ok(await ev("Math.abs(document.querySelector('.nt-titulo-wrap').getBoundingClientRect().left - document.getElementById('nt_raiz').getBoundingClientRect().left) <= 1 && Math.abs(document.getElementById('nt_titulo').getBoundingClientRect().left - document.querySelector('#nt_raiz .nt-pm > *').getBoundingClientRect().left) <= 1"), 'título alinhado mesmo com escadinha');
  await ev("window.__lat0 = document.getElementById('nt_lat'); window.__voltaX0 = document.getElementById('nt_volta').getBoundingClientRect().left; document.querySelector('.nt-trilha-bt[data-pg=\"pg_r3\"]').click()");
  await ate("NT.pagina==='pg_r3'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("window.__lat0 === document.getElementById('nt_lat')"), true, 'troca de página in-place sem recriar barra lateral (sem piscar)');
  assert.equal(await ev("document.querySelectorAll('#nt_barra .nt-barra').length"), 1, 'barra de formatação não duplica ao trocar de página');
  assert.ok(await ev("Math.abs(document.getElementById('nt_volta').getBoundingClientRect().left - window.__voltaX0) <= 1"), 'seta ← mantém posição fixa com ou sem seta →');

  // (h) 1.79.8: Banco de Laudos define --nt-top e "Aparece em" vira botão discreto à direita do título
  await ev("ntLaudosAbre()");
  await ate("!!document.querySelector('.nt.laudos')");
  assert.ok(await ev("parseFloat(getComputedStyle(document.querySelector('.nt')).getPropertyValue('--nt-top')) > 0"), 'Banco de Laudos define --nt-top para não sobrepor o cabeçalho');
  const apLink = { type: 'paragraph', content: [{ type: 'text', text: 'Grupo X', marks: [{ type: 'link', attrs: { href: './?pagina=pga177&bloco=tg1' } }] }] };
  await mk('pg_doenca', 'Doenca fict', [
    bl('ap1', { type: 'details', content: [{ type: 'detailsSummary', content: [txt('Aparece em')] }, { type: 'detailsContent', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [apLink] }] }] }] }),
    par('dp1', 'texto da doenca')
  ]);
  await ev("ntPainelAbre('pg_doenca')");
  await ate("NT.pagina==='pg_doenca'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("getComputedStyle(document.querySelector('.nt-pm .nt-aparece-oculto')).display"), 'none', 'bloco Aparece em oculto no texto');
  assert.ok(await ev("document.getElementById('nt_aparece_bt').getBoundingClientRect().left > document.getElementById('nt_titulo').getBoundingClientRect().left"), 'botão Aparece em à direita do título');
  await ev("document.getElementById('nt_aparece_bt').click()");
  await ate("!!document.querySelector('.nt-aparece-pop a')");
  await ev("document.querySelector('.nt-aparece-pop a').click()");
  await ate("NT.pagina==='pga177'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("document.querySelector('.nt-aparece-pop')"), null);

  assert.deepEqual(C.erros.filter(e => !/Failed to load resource|ERR_/.test(String(e))), []);
});
