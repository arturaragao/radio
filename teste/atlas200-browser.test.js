// Radio 2.0.0 no Chrome (servidor --simulado, dados fictícios):
// (1) Abre o Atlas Vivo pela barra lateral (pasta Atlas -> Atlas (Aulas)).
// (2) Na aba Organizar Aulas: marcar/desmarcar checkbox inclui/remove a aula imediatamente no Explorar Atlas; mudar área reorganiza.
// (3) Duas aulas com o mesmo tópico (Tuberculose) são agregadas sob um único tópico preservando todas as imagens e toggles de imagem abertos por padrão.
// (4) Clicar em "Editar" abre o painel flutuante da aula; editar e fechar atualiza o Atlas em tempo real.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 2.0.0: Atlas Vivo com check por aula, agregação sem perdas e sync bidirecional', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8826, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const img = { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } };

  // Cria pastas Aulas e Atlas + 2 aulas fictícias falando de Tuberculose + 1 aula de Seios Paranasais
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
      ${JSON.stringify(tg('Tuberculose Pulmonar (+)', tg('Cavitação apical com disseminação broncogênica', img)))}
    ]);
    await cria('aula_tb2', 'Sessão de Tórax SRRJ', [
      ${JSON.stringify(tg('Tuberculose cística', tg('Lesões císticas pós-TB nos lobos superiores', img)))}
    ]);
    await cria('aula_seios', 'Anatomia por Imagem dos Seios Paranasais', [
      ${JSON.stringify(tg('Vias de Drenagem Sinonasais (+)', tg('Complexo ostiomeatal pérvio', img)))}
    ]);
    await SyncNotas.listarPaginas();
    ntLateralPinta();
  })()`);
  await espera(150);

  // 1. Abre Atlas (Aulas) pela barra lateral
  await ev("document.querySelector('#nt_lat [data-pg=\"atlas-vivo\"] a').click()");
  await ate("NT.atlas === true && !!document.querySelector('.atl-wrap .atl-topico')");

  const ini = await ev(`(() => ({
    sub: document.querySelector('.atl-sub')?.textContent || '',
    topicos: [...document.querySelectorAll('.atl-topico > summary .atl-sum-txt')].map(e => e.textContent.trim()),
    badges: [...document.querySelectorAll('.atl-topico > summary .atl-badge')].map(e => e.textContent.trim()),
    imgsAbertas: [...document.querySelectorAll('.atl-topico .atl-det')].every(d => d.hasAttribute('open')),
    nImgs: document.querySelectorAll('.atl-img').length
  }))()`);

  assert.equal(ini.nImgs, 3, 'todas as 3 imagens das 3 aulas estão no Atlas');
  assert.equal(ini.imgsAbertas, true, 'toggles de imagem já vêm abertos por padrão no Atlas');
  assert.deepEqual(ini.badges, ['2 aulas'], 'as duas aulas de Tuberculose foram agregadas em 1 tópico com badge "2 aulas"');
  assert.equal(ini.topicos.length, 2, 'Tuberculose (agregada) + Vias de Drenagem');

  // 2. Na aba Organizar Aulas: desmarca a aula de Seios Paranasais
  await ev("document.querySelector('[data-atl-tab=\"organizar\"]').click()");
  await ate("!!document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]')");
  await ev("(() => { const c = document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]'); c.checked = false; c.dispatchEvent(new Event('change')); })()");
  await ev("document.querySelector('[data-atl-tab=\"explorar\"]').click()");
  await ate("document.querySelectorAll('.atl-topico').length === 1");
  assert.equal(await ev("document.querySelectorAll('.atl-img').length"), 2, 'desmarcar aula remove do Atlas sem apagar a aula');

  // 3. Marca de volta e edita via painel flutuante ("Editar") -> Atlas atualiza automaticamente
  await ev("document.querySelector('[data-atl-tab=\"organizar\"]').click()");
  await ev("(() => { const c = document.querySelector('.atl-chk-aula[data-id=\"aula_seios\"]'); c.checked = true; c.dispatchEvent(new Event('change')); })()");
  await ev("document.querySelector('[data-atl-tab=\"explorar\"]').click()");
  await ate("document.querySelectorAll('.atl-topico').length === 2");

  // Clica em "Editar" no tópico de Seios Paranasais
  await ev("document.querySelector('[data-atl-editar=\"aula_seios\"]').click()");
  await ate("!!NP && !!NP.ed && !NP.carregando");
  await ev("(() => { const d = NP.ed.state.doc.firstChild; const pos = 1 + d.firstChild.nodeSize + 1; NP.ed.chain().focus().insertContentAt(pos, { type: 'paragraph', content: [{ type: 'text', text: 'Nota editada ao vivo 2.0' }] }).run(); })()");
  await espera(50);
  await ev("ntPeekFecha()");
  await ate("!NP");
  await espera(150);
  assert.ok((await ev("document.querySelector('.atl-wrap').textContent")).includes('Nota editada ao vivo 2.0'), 'edição na aula aparece imediatamente no Atlas');
});
