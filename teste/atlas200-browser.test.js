// Radio 2.2.0 no Chrome (servidor --simulado, dados fictícios):
// (1) Pasta dedicada "Atlas Vivo" na barra lateral com "Atlas Completo" + áreas reordenáveis.
// (2) Clicar numa área abre o Atlas focado nela (h1 da área e pilares diretos).
// (3) Abrir um tópico monta o editor Tiptap automaticamente (sem Editar/Concluir, fundo transparente) com barra no #nt_barra do topo e auto-save na aula original.
// (4) Clique rápido abre/fecha o toggle; clique-e-segurar (>=350ms) habilita edição inline do título e salva na aula original.
// (5) Summary com <b> interno flui inline dentro de .atl-sum-txt sem quebrar em colunas.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 2.2.0: Atlas Vivo na lateral, reordenação, editor vivo sem botões e hold-to-edit', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8827, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const img = { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } };

  await ev(`(async () => {
    ntPastasMuda(l => {
      l.push({ id: 'p_aulas', titulo: 'Aulas', ordem: 10 });
    });
    const cria = async (id, titulo, blocos) => {
      const p = { id, titulo, pasta: 'p_aulas', oculta: true, criado: ntAgora(), atualizado: ntAgora(), doc: { v: 1, blocos: blocos.map((b, i) => ({ id: id + '_b' + i, atualizado: ntAgora(), conteudo: { ...b, attrs: { ...(b.attrs || {}), id: id + '_b' + i } } })) } };
      await SyncNotas.salvarPagina(p);
      return p;
    };
    await cria('aula_tb1', 'Tuberculose Pulmonar', [
      ${JSON.stringify(tg('Tuberculose Pulmonar (+)', tg('Cavitação apical', img)))}
    ]);
    await cria('aula_tb2', 'Sessão de Tórax SRRJ', [
      ${JSON.stringify(tg('Tuberculose cística', tg('Lesões císticas pós-TB', img)))}
    ]);
    await cria('aula_seios', 'Anatomia por Imagem dos Seios Paranasais', [
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 'Vias de ' }, { type: 'text', text: 'Drenagem', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { backgroundColor: 'var(--ntb-amarelo)' } }] }, { type: 'text', text: ' Sinonasais (+)' }] },
            { type: 'detailsContent', content: [${JSON.stringify(tg('Complexo ostiomeatal pérvio', img))}] }
          ]
        }
    ]);
    await SyncNotas.listarPaginas();
    ntLateralPinta();
  })()`);
  await espera(150);

  // 1. Verifica pasta "Atlas Vivo" na barra lateral com Atlas Completo + áreas
  const latInfo = await ev(`(() => ({
    pastaExiste: !!document.querySelector('#nt_lat [data-pasta="atlas-vivo-pasta"]'),
    itens: [...document.querySelectorAll('#nt_lat [data-pasta="atlas-vivo-pasta"] .nt-pg-nome')].map(e => e.textContent.trim())
  }))()`);
  assert.equal(latInfo.pastaExiste, true, 'pasta Atlas Vivo na barra lateral');
  assert.equal(latInfo.itens[0], 'Atlas Completo');
  assert.ok(latInfo.itens.includes('Tórax') && latInfo.itens.includes('Neuro e Cabeça & Pescoço'));

  // Abre Atlas Completo
  await ev("document.querySelector('#nt_lat [data-pg=\"atlas-vivo\"] a').click()");
  await ate("NT.atlas === true && !!document.querySelector('.atl-tgl-area')");

  // Verifica que não existem botões Editar/Concluir, nem busca/contadores, e que summary com <b> usa .atl-sum-txt e alça antes da seta
  const uiIni = await ev(`(() => {
    const sum = [...document.querySelectorAll('.atl-tgl-topico > summary')].find(s => s.textContent.includes('Vias de'));
    const sp = sum?.querySelector('.atl-sum-txt');
    const alca = sum?.querySelector('.atl-alca');
    const seta = sum?.querySelector('.atl-seta');
    const headEl = document.querySelector('.atl-head');
    const headCs = headEl ? getComputedStyle(headEl) : null;
    const sumMark = sp?.querySelector('span');
    const sumMarkBg = sumMark ? getComputedStyle(sumMark).backgroundColor : '';
    return {
      semEditar: !document.querySelector('[data-atl-editar-inline]') && !document.querySelector('[data-atl-concluir]'),
      semBuscaEContadores: !document.querySelector('#atl_busca') && !document.querySelector('.atl-meta-lin') && !document.querySelector('.atl-count'),
      alcaAntesSeta: !!(alca && seta && (alca.compareDocumentPosition(seta) & Node.DOCUMENT_POSITION_FOLLOWING)),
      sumTemSpan: !!sp && !!sp.querySelector('b'),
      sumMarkBg,
      headMarginTop: headCs?.marginTop,
      headPaddingLeft: headCs?.paddingLeft,
      h1: document.querySelector('.atl-h1')?.textContent.trim()
    };
  })()`);
  assert.equal(uiIni.semEditar, true, 'sem botões Editar/Concluir');
  assert.equal(uiIni.semBuscaEContadores, true, 'sem #atl_busca, .atl-meta-lin e .atl-count');
  assert.equal(uiIni.alcaAntesSeta, true, 'alça .atl-alca posicionada à esquerda da seta .atl-seta');
  assert.equal(uiIni.sumTemSpan, true, 'summary envolve conteúdo inline em .atl-sum-txt');
  assert.notEqual(uiIni.sumMarkBg, '', 'marca-texto no título do tópico renderiza no Atlas');
  assert.notEqual(uiIni.sumMarkBg, 'rgba(0, 0, 0, 0)', 'marca-texto no título não é transparente');
  assert.equal(uiIni.headMarginTop, '88px', 'título do Atlas alinhado verticalmente com .nt-titulo-wrap');
  assert.equal(uiIni.headPaddingLeft, '30px', 'título do Atlas alinhado à esquerda com .nt-titulo-wrap');
  assert.equal(uiIni.h1, 'Atlas');

  // Testa Ctrl+F integrado no Atlas (igual ao Notas: não filtra a árvore, destaca trecho exato no título e dentro de tópico fechado, limpa no Esc)
  await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))");
  await ate("!!document.querySelector('.nt-busca .nt-busca-in')");
  await ev("(() => { const i = document.querySelector('.nt-busca .nt-busca-in'); i.value = 'Drenagem'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await ate("document.querySelector('.nt-busca .nt-busca-n')?.textContent.trim() === '1/1'");
  const buscaTit = await ev(`(() => ({
    nAreas: document.querySelectorAll('.atl-tgl-area').length,
    hitTxt: document.querySelector('.atl-sum-txt .nt-busca-hit.atual')?.textContent
  }))()`);
  assert.equal(buscaTit.nAreas, 2, 'Ctrl+F no Atlas não esconde outras áreas');
  assert.equal(buscaTit.hitTxt, 'Drenagem', 'Ctrl+F destaca exatamente o trecho pesquisado no título');

  // Busca palavra dentro do corpo de um tópico fechado -> abre o tópico, monta o editor e destaca o trecho exato
  await ev("(() => { const i = document.querySelector('.nt-busca .nt-busca-in'); i.value = 'ostiomeatal'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await ate("document.querySelector('.nt-busca .nt-busca-n')?.textContent.trim() === '1/1' && !!document.querySelector('.atl-ed-host .ProseMirror .nt-busca-hit.atual')");
  const hitCorpo = await ev("document.querySelector('.atl-ed-host .ProseMirror .nt-busca-hit.atual')?.textContent");
  assert.equal(hitCorpo, 'ostiomeatal', 'Ctrl+F destaca exatamente o trecho dentro do corpo do tópico');

  await ev("document.querySelector('.nt-busca .nt-busca-in').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
  await ate("!document.querySelector('.nt-busca')");
  const posEsc = await ev(`(() => ({
    hits: document.querySelectorAll('.nt-busca-hit').length,
    areasAbertas: [...document.querySelectorAll('.atl-tgl-area')].filter(d => d.open).length
  }))()`);
  assert.equal(posEsc.hits, 0, 'Esc remove todos os destaques de busca');
  assert.equal(posEsc.areasAbertas, 0, 'Esc fecha os toggles abertos só pela busca');

  // 2. Reordena áreas em Organizar Aulas (desce Tórax para depois de Neuro)
  await ev("document.querySelector('#atl_org_bt').click()");
  await ate("!!document.querySelector('[data-atl-area-down=\"0\"]')");
  await ev("document.querySelector('[data-atl-area-down=\"0\"]').click()");
  await espera(100);
  const ordDepois = await ev(`({
    atlasAreas: [...document.querySelectorAll('.atl-tgl-area > summary')].map(e => e.dataset.areaChave),
    latItens: [...document.querySelectorAll('#nt_lat [data-pasta="atlas-vivo-pasta"] .nt-pg-nome')].map(e => e.textContent.trim())
  })`);
  assert.equal(ordDepois.atlasAreas[0], 'Neuro e Cabeça & Pescoço', 'Neuro passou para primeiro no Atlas');
  assert.equal(ordDepois.latItens[1], 'Neuro e Cabeça & Pescoço', 'barra lateral seguiu a nova ordem');
  await ev("document.querySelector('#atl_org_bt').click()");

  // 3. Clica numa área na barra lateral -> abre focada na área
  await ev("document.querySelector('#nt_lat [data-atlas-area=\"Neuro e Cabeça & Pescoço\"] a').click()");
  await ate("document.querySelector('.atl-h1')?.textContent.trim() === 'Neuro e Cabeça & Pescoço'");
  const focoInfo = await ev(`({
    nAreas: document.querySelectorAll('.atl-tgl-area').length,
    nPilares: document.querySelectorAll('.atl-tgl-pilar').length
  })`);
  assert.equal(focoInfo.nAreas, 0, 'modo focado não repete toggle de Área');
  assert.ok(focoInfo.nPilares >= 1, 'mostra Pilares direto na raiz');

  // Ctrl+F na página focada da área também destaca o trecho exato no corpo do tópico e fecha no Esc
  await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))");
  await ate("!!document.querySelector('.nt-busca .nt-busca-in')");
  await ev("(() => { const i = document.querySelector('.nt-busca .nt-busca-in'); i.value = 'ostiomeatal'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await ate("document.querySelector('.nt-busca .nt-busca-n')?.textContent.trim() === '1/1' && !!document.querySelector('.atl-ed-host .ProseMirror .nt-busca-hit.atual')");
  await ev("document.querySelector('.nt-busca .nt-busca-in').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
  await ate("!document.querySelector('.nt-busca')");

  // 4. Abre pilar e tópico -> monta editor Tiptap vivo, focar coloca barra em #nt_barra, digitar salva na aula original
  await ev("document.querySelector('.atl-tgl-pilar').open = true");
  await ev("(() => { const t = document.querySelector('.atl-tgl-topico'); t.open = true; t.dispatchEvent(new Event('toggle')); })()");
  await ate("NT._atlasEds && NT._atlasEds.size >= 1 && !!document.querySelector('.atl-ed-host .ProseMirror')");
  await ev("(() => { const ed = [...NT._atlasEds.values()][0].ed; ed.chain().focus().insertContent({ type: 'paragraph', content: [{ type: 'text', text: 'Auto-salvo v2.2', marks: [{ type: 'textStyle', attrs: { backgroundColor: 'var(--ntb-amarelo)' } }] }] }).run(); })()");
  await ate("!!document.querySelector('#nt_barra .nt-barra')");
  await espera(1100);

  const naAulaOrig = await ev(`(async () => {
    const pg = await SyncNotas.abrirPaginaCache('aula_seios');
    const s = JSON.stringify(pg.doc.blocos);
    return s.includes('Auto-salvo v2.2') && s.includes('--ntb-amarelo');
  })()`);
  assert.equal(naAulaOrig, true, 'edição inline com marca-texto auto-salva direto na aula original');

  // 5. Clique simples vs Clique-e-segurar (>=350ms) no título do tópico
  const topSum = ".atl-tgl-topico > summary";
  const abertoAntes = await ev(`document.querySelector('.atl-tgl-topico').open`);
  await ev(`(() => { const s = document.querySelector('${topSum}'); s.click(); })()`);
  const abertoDepoisClick = await ev(`document.querySelector('.atl-tgl-topico').open`);
  assert.equal(abertoDepoisClick, !abertoAntes, 'clique simples alterna o toggle normalmente');
  assert.equal(await ev(`document.querySelector('${topSum} .atl-sum-txt').isContentEditable`), false, 'clique simples não ativa contentEditable');

  // Hold >= 350ms no summary do tópico
  await ev(`(() => {
    const s = document.querySelector('${topSum}');
    const r = s.getBoundingClientRect();
    s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + 20, clientY: r.top + 10 }));
  })()`);
  await espera(420);
  await ev(`(() => {
    const s = document.querySelector('${topSum}');
    s.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
    s.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  })()`);

  const editTit = await ev(`document.querySelector('${topSum} .atl-sum-txt').isContentEditable`);
  assert.equal(editTit, true, 'clicar e segurar ativa edição inline do título');

  // Edita título e pressiona Enter -> salva na aula original
  await ev(`(() => {
    const sp = document.querySelector('${topSum} .atl-sum-txt');
    sp.textContent = 'Drenagem Sinonasal Atualizada';
    sp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  })()`);
  await espera(150);
  const titSalvo = await ev(`(async () => {
    const pg = await SyncNotas.abrirPaginaCache('aula_seios');
    return JSON.stringify(pg.doc.blocos[0].conteudo.content[0]).includes('Drenagem Sinonasal Atualizada');
  })()`);
  assert.equal(titSalvo, true, 'título editado por hold-to-edit foi salvo na aula original');

  // 6. Foto 2: fechar toggle interno dentro de .atl-ed-host não trava minHeight
  await ev("(() => { const t = document.querySelector('.atl-tgl-topico'); if (!t.open) { t.open = true; t.dispatchEvent(new Event('toggle')); } })()");
  await ate("!!document.querySelector('.atl-ed-host .nt-seta')");
  await ev("document.querySelector('.atl-ed-host .nt-seta').click()");
  const minH = await ev("document.querySelector('.atl-ed-host .nt-ed').style.minHeight");
  assert.equal(minH, '', 'fechar toggle no Atlas não trava minHeight (Foto 2)');

  // 7. Arrasto de área no Atlas Completo reordena áreas no DOM e na barra lateral
  await ev("document.querySelector('#nt_lat [data-pg=\"atlas-vivo\"] a').click()");
  await ate("document.querySelector('.atl-h1')?.textContent.trim() === 'Atlas'");
  const ordAntesDrag = await ev("[...document.querySelectorAll('.atl-tgl-area')].map(e => e.dataset.ordId)");
  assert.equal(ordAntesDrag.length, 2);
  await ev(`(() => {
    const areas = [...document.querySelectorAll('.atl-tgl-area')];
    const alca = areas[0].querySelector(':scope > summary .atl-alca');
    const r0 = alca.getBoundingClientRect();
    const r1 = areas[1].querySelector(':scope > summary').getBoundingClientRect();
    alca.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: r0.left + 4, clientY: r0.top + 4 }));
    alca.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: r0.left + 4, clientY: r1.bottom - 2 }));
    alca.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: r0.left + 4, clientY: r1.bottom - 2 }));
  })()`);
  await espera(100);
  const ordDepoisDrag = await ev("[...document.querySelectorAll('.atl-tgl-area')].map(e => e.dataset.ordId)");
  assert.equal(ordDepoisDrag[0], ordAntesDrag[1], 'arrastar área reordenou no Atlas');

  // 8. Ciclo bidirecional completo: Atlas -> Aula original -> editar na Aula -> voltar ao Atlas -> conferir
  await ev("ntPainelAbre('aula_seios')");
  await ate("NT.pagina === 'aula_seios' && !!NT.ed && !NT.carregando");
  const temDoAtlasNaAula = await ev("JSON.stringify(NT.ed.getJSON()).includes('Auto-salvo v2.2')");
  assert.equal(temDoAtlasNaAula, true, 'alteração feita no Atlas apareceu ao abrir a aula original');
  await ev("NT.ed.chain().focus('end').insertContent({ type: 'paragraph', content: [{ type: 'text', text: 'Vindo da aula 2.4.2', marks: [{ type: 'textStyle', attrs: { backgroundColor: 'var(--ntb-verde)' } }] }] }).run()");
  await ev("ntSalvaDoc()");
  await ev("ntAtlasAbre('Neuro e Cabeça & Pescoço')");
  await ate("NT.atlas === true && !!document.querySelector('.atl-tgl-topico')");
  await ev("ntSincroniza()");
  await ev("document.querySelector('.atl-tgl-pilar').open = true");
  await ev("(() => { const t = document.querySelector('.atl-tgl-topico'); t.open = true; t.dispatchEvent(new Event('toggle')); })()");
  await ate("NT._atlasEds && NT._atlasEds.size >= 1 && !!document.querySelector('.atl-ed-host .ProseMirror')");
  const temDaAulaNoAtlas = await ev("(() => { const s = JSON.stringify([...NT._atlasEds.values()][0].ed.getJSON()); return s.includes('Vindo da aula 2.4.2') && s.includes('--ntb-verde'); })()");
  assert.equal(temDaAulaNoAtlas, true, 'alteração com marca-texto feita na aula apareceu no Atlas (bidirecional)');
});
