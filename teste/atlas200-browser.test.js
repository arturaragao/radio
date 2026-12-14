// Radio 2.1.0 no Chrome (servidor --simulado, dados fictícios):
// (1) Atlas Vivo com visual limpo hierárquico (Área > Pilar > Tópico) em toggles sem caixas.
// (2) Botão "Organizar Aulas" abre painel com checkbox No Atlas e seletor de Área, atualizando o Atlas na hora.
// (3) Duas aulas falando de Tuberculose são agrupadas no mesmo tópico sob Tórax > Doenças com toggles de imagem abertos.
// (4) Clicar em "✎ Editar" ativa editor Tiptap INLINE dentro do Atlas; editar e clicar em "✓ Concluir" atualiza o Atlas E a aula original!
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 2.1.0: Atlas Vivo hierárquico limpo + edição direta inline sincronizada', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8827, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const img = { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } };

  await ev(`(async () => {
    ntPastasMuda(l => {
      l.push({ id: 'p_aulas', titulo: 'Aulas', ordem: 10 }, { id: 'p_atlas', titulo: 'Atlas', ordem: 20 });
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
      ${JSON.stringify(tg('Vias de Drenagem Sinonasais (+)', tg('Complexo ostiomeatal pérvio', img)))}
    ]);
    await SyncNotas.listarPaginas();
    ntLateralPinta();
  })()`);
  await espera(150);

  // 1. Abre Atlas (Aulas) e verifica hierarquia Área > Pilar > Tópico + toggles de imagem abertos
  await ev("document.querySelector('#nt_lat [data-pg=\"atlas-vivo\"] a').click()");
  await ate("NT.atlas === true && !!document.querySelector('.atl-tgl-area')");

  const est = await ev(`(() => ({
    areas: [...document.querySelectorAll('.atl-tgl-area > summary')].map(e => e.textContent.trim()),
    pilares: [...document.querySelectorAll('.atl-tgl-pilar > summary')].map(e => e.textContent.trim()),
    badges: [...document.querySelectorAll('.atl-tgl-topico > summary .atl-count')].map(e => e.textContent.trim()),
    imgsAbertas: [...document.querySelectorAll('.atl-tgl-in')].every(d => d.hasAttribute('open')),
    nImgs: document.querySelectorAll('.atl-img').length
  }))()`);

  assert.equal(est.nImgs, 3, 'todas as 3 imagens preservadas');
  assert.equal(est.imgsAbertas, true, 'toggles de imagem já abertos por padrão');
  assert.deepEqual(est.badges, ['2 aulas'], 'aulas de Tuberculose integradas no mesmo tópico');
  assert.ok(est.areas.some(a => a.startsWith('Tórax')) && est.areas.some(a => a.startsWith('Neuro')), 'Áreas corretas');
  assert.ok(est.pilares.some(p => p.startsWith('Doenças')) && est.pilares.some(p => p.startsWith('Anatomia')), 'Pilares corretos');

  // 2. Organizar Aulas: desmarca aula_seios
  await ev("document.querySelector('#atl_org_bt').click()");
  await ate("!!document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]')");
  await ev("(() => { const c = document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]'); c.checked = false; c.dispatchEvent(new Event('change')); })()");
  await ate("document.querySelectorAll('.atl-tgl-area').length === 1");
  await ev("(() => { const c = document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]'); c.checked = true; c.dispatchEvent(new Event('change')); })()");
  await ate("document.querySelectorAll('.atl-tgl-area').length === 2");
  await ev("document.querySelector('#atl_org_bt').click()");

  // 3. Edição direta INLINE dentro do Atlas -> atualiza Atlas E a página original aula_seios!
  await ev("document.querySelectorAll('.atl-tgl-area, .atl-tgl-pilar, .atl-tgl-topico').forEach(d => d.open = true)");
  await espera(50);
  await ev("document.querySelector('[data-atl-editar-inline=\"aula_seios\"]').click()");
  await ate("!!NT._atlasEd && !!NT._atlasEd.ed && !!document.querySelector('#atl_ed_host .ProseMirror')");
  await ev("NT._atlasEd.ed.chain().focus().insertContent({ type: 'paragraph', content: [{ type: 'text', text: 'Editado direto no Atlas 2.1' }] }).run()");
  await espera(50);
  await ev("document.querySelector('[data-atl-concluir=\"1\"]').click()");
  await ate("!NT._atlasEd");
  await espera(150);

  assert.ok((await ev("document.querySelector('.atl-pag').textContent")).includes('Editado direto no Atlas 2.1'), 'edição aparece no Atlas');
  const naAulaOrig = await ev(`(async () => {
    const pg = await SyncNotas.abrirPaginaCache('aula_seios');
    return JSON.stringify(pg.doc.blocos).includes('Editado direto no Atlas 2.1');
  })()`);
  assert.equal(naAulaOrig, true, 'edição no Atlas foi salva diretamente na aula original!');
});
