// Radio 1.99.0 no Chrome (servidor --simulado, dados fictícios):
// (1) Celular (390x844): tocar na seta .nt-seta ou na área livre do summary abre/fecha o toggle sem focar o editor (.ProseMirror).
// (2) Drag-and-drop: arrastar toggle ou parágrafo para DENTRO de um listItem, para ANTES/DEPOIS de um listItem,
//     sobre bloco filho de listItem e com recuo para dentro de linha normal (indent).
// (3) Seleção por retângulo (marquee): em listItem > details(is-open) > [details filho 1, details filho 2],
//     arrastar sobre details filho 2 seleciona SOMENTE details filho 2 (não o toggle pai nem o listItem).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

test('Radio 1.99.0: toggle mobile sem teclado, drop livre em qualquer linha e marquee preciso', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8822, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, arrasta, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  await t.test('1. Mobile (390x844): toque na seta e na área livre do toggle abre/fecha sem focar .ProseMirror', async () => {
    await C.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await reset(tg('Toggle Mobile', par('Conteúdo interno')));
    await ev('document.activeElement?.blur?.()');
    await espera(50);

    // 1a. Toque na seta .nt-seta abre o toggle sem focar .ProseMirror
    await ev(`(() => {
      const seta = document.querySelector('.nt-pm .nt-seta');
      const r = seta.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const t = new Touch({ identifier: 1, target: seta, clientX: x, clientY: y, pageX: x, pageY: y });
      seta.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
      seta.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t] }));
    })()`);
    await espera(80);
    const abriu1 = await ev(`({
      open: document.querySelector('.nt-pm [data-type="details"]').classList.contains('is-open'),
      focoEditor: !!document.activeElement?.closest?.('.ProseMirror')
    })`);
    assert.equal(abriu1.open, true, 'toque na seta abriu o toggle');
    assert.equal(abriu1.focoEditor, false, 'toque na seta não focou o editor');

    // 1b. Toque na área livre à direita do texto do summary fecha o toggle sem focar .ProseMirror
    await ev(`(() => {
      const sm = document.querySelector('.nt-pm summary');
      const r = sm.getBoundingClientRect();
      const x = r.right - 8, y = r.top + r.height / 2;
      const t = new Touch({ identifier: 2, target: sm, clientX: x, clientY: y, pageX: x, pageY: y });
      sm.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
      sm.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t] }));
    })()`);
    await espera(80);
    const fechou2 = await ev(`({
      open: document.querySelector('.nt-pm [data-type="details"]').classList.contains('is-open'),
      focoEditor: !!document.activeElement?.closest?.('.ProseMirror')
    })`);
    assert.equal(fechou2.open, false, 'toque na área livre fechou o toggle');
    assert.equal(fechou2.focoEditor, false, 'toque na área livre não focou o editor');

    await C.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  });

  await t.test('2. Drag-and-drop: soltar toggle/parágrafo dentro de listItem, antes/depois de listItem, e recuado sob linha normal', async () => {
    const bullet = (txt) => ({ type: 'bulletList', content: [{ type: 'listItem', content: [par(txt)] }] });
    // 2a. Parágrafo comum arrastado para DENTRO de um listItem
    await reset(par('Bloco Solto'), bullet('Item Alvo'));
    const ok2a = await ev(`(() => {
      const doc = NT.ed.state.doc;
      const p0 = 0;
      const itemPos = doc.firstChild.nodeSize + 1; // listItem dentro do bulletList
      const alvo = { tipo: 'item', modo: 'dentro', pos: itemPos };
      const b = ntBlocoPos(doc, p0);
      return ntAplicarDrop(NT, [b.node], false, alvo, [p0]);
    })()`);
    assert.equal(ok2a, true);
    const res2a = await ev(`(() => {
      const c = NT.ed.getJSON().content.filter(x => x.type !== 'paragraph' || (x.content && x.content.length));
      return { len: c.length, tipo0: c[0].type, itemKids: c[0].content?.[0]?.content?.map(x => x.type + ':' + (x.content?.[0]?.text || '')) };
    })()`);
    assert.equal(res2a.len, 1, 'parágrafo removido do topo e movido para lista');
    assert.equal(res2a.tipo0, 'bulletList');
    assert.deepEqual(res2a.itemKids, ['paragraph:Item Alvo', 'paragraph:Bloco Solto']);

    // 2b. Toggle arrastado para DENTRO de um listItem
    await reset(tg('Toggle Solto', par('Miolo')), bullet('Item Alvo 2'));
    await ev(`(() => {
      const doc = NT.ed.state.doc;
      const p0 = 0;
      const itemPos = doc.firstChild.nodeSize + 1;
      const b = ntBlocoPos(doc, p0);
      ntAplicarDrop(NT, [b.node], false, { tipo: 'item', modo: 'dentro', pos: itemPos }, [p0]);
    })()`);
    const res2b = await ev(`(() => {
      const c = NT.ed.getJSON().content;
      return c[0].content[0].content.map(x => x.type);
    })()`);
    assert.deepEqual(res2b, ['paragraph', 'details'], 'toggle inserido dentro do listItem');

    // 2c. Parágrafo arrastado para ANTES de um listItem vira novo listItem na mesma lista
    await reset(par('Antes Item'), bullet('Item Base'));
    await ev(`(() => {
      const doc = NT.ed.state.doc;
      const p0 = 0;
      const itemPos = doc.firstChild.nodeSize + 1;
      const b = ntBlocoPos(doc, p0);
      ntAplicarDrop(NT, [b.node], false, { tipo: 'item', modo: 'antes', pos: itemPos }, [p0]);
    })()`);
    const res2c = await ev(`(() => {
      const c = NT.ed.getJSON().content.filter(x => x.type !== 'paragraph' || (x.content && x.content.length));
      return { len: c.length, items: c[0].content.map(it => it.content[0].content[0].text) };
    })()`);
    assert.equal(res2c.len, 1);
    assert.deepEqual(res2c.items, ['Antes Item', 'Item Base']);

    // 2d. ntCalculaAlvoDrop sobre bloco filho dentro de listItem retorna alvo válido (antes/depois dentro do listItem)
    await reset({ type: 'bulletList', content: [{ type: 'listItem', content: [par('Pai Item'), tg('Filho Toggle', par('X'))] }] }, par('Externo'));
    const res2d = await ev(`(() => {
      const doc = NT.ed.state.doc;
      const extPos = doc.firstChild.nodeSize;
      const extDom = NT.ed.view.nodeDOM(extPos);
      const tglDom = document.querySelector('.nt-pm [data-type="details"]');
      const r = tglDom.getBoundingClientRect();
      const fakeEv = { target: tglDom, clientX: r.left + 10, clientY: r.top + 2 };
      const alvo = ntCalculaAlvoDrop(NT.ed.view, fakeEv, [extPos], false);
      return alvo ? { tipo: alvo.tipo, modo: alvo.modo } : null;
    })()`);
    assert.ok(res2d && (res2d.tipo === 'bloco' || res2d.tipo === 'toggle' || res2d.tipo === 'item'), 'alvo válido dentro de listItem');

    // 2e. Parágrafo arrastado com recuo para dentro de linha normal (indent: 1)
    await reset(par('Linha Normal'), par('Para Recuar'));
    await ev(`(() => {
      const doc = NT.ed.state.doc;
      const p0 = 0, p1 = doc.firstChild.nodeSize;
      const dom0 = NT.ed.view.nodeDOM(p0);
      const r = dom0.getBoundingClientRect();
      const fakeEv = { target: dom0, clientX: r.left + 40, clientY: r.bottom - 2 };
      const alvo = ntCalculaAlvoDrop(NT.ed.view, fakeEv, [p1], false);
      const b = ntBlocoPos(doc, p1);
      ntAplicarDrop(NT, [b.node], false, alvo, [p1]);
    })()`);
    assert.equal(await ev("NT.ed.getJSON().content[1].attrs?.indent"), 1, 'bloco recuado sob linha normal');
  });

  await t.test('3. Marquee (retângulo) em listItem > details aberto > filho 2 seleciona SOMENTE filho 2', async () => {
    const detPai = {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [{ type: 'text', text: 'Toggle Pai (Função e histologia)' }] },
        { type: 'detailsContent', content: [tg('Filho 1', par('A')), tg('Filho 2', par('B'))] }
      ]
    };
    await reset({ type: 'bulletList', content: [{ type: 'listItem', content: [par(''), detPai] }] });
    // Abre o toggle pai no DOM
    await ev(`(() => {
      const domPai = document.querySelector('.nt-pm li > [data-type="details"]');
      ntPoeAberto(domPai, true);
    })()`);
    await espera(50);

    // Arrasta retângulo da margem direita sobre a linha de Filho 2
    const coords = await ev(`(() => {
      const all = [...document.querySelectorAll('.nt-pm [data-type="details"]')];
      const f2 = all[2];
      const r = f2.querySelector('summary').getBoundingClientRect();
      const pm = document.querySelector('.nt-pm').getBoundingClientRect();
      return { x0: pm.right + 20, y0: r.top + r.height / 2, x1: r.left + 40, y1: r.top + r.height / 2 + 4 };
    })()`);

    await arrasta([coords.x0, coords.y0], [coords.x1, coords.y1], 6);

    const sel = await ev(`(() => {
      const pos = ntBselPos(NT.ed.state);
      return pos.map(p => {
        const n = NT.ed.state.doc.nodeAt(p);
        return { p, type: n?.type.name, text: n?.textContent };
      });
    })()`);
    assert.equal(sel.length, 1, 'selecionou exatamente 1 bloco');
    assert.equal(sel[0].type, 'details', 'selecionou o details filho');
    assert.ok(sel[0].text.startsWith('Filho 2'), 'selecionou SOMENTE Filho 2 e não o toggle pai nem o listItem');
  });
});
