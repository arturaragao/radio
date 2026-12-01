// Radio 1.73.0 no Chrome: Notas — toggle nasce fechado, Backspace/Delete remove toggle mantendo cursor na mesma linha,
// e cópia em Notas USG / Notas TC / Notas RM remove marcadores de lista sem afetar outras páginas nem o DOM.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

test('Radio 1.73.0: Notas — toggles fechados, Backspace/Delete e cópia sem marcadores', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8812, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, digita, ate, reset, par, tg, especial, click } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const resumo = () => ev("NT.ed.getJSON().content.map(n=>{const tx=x=>x.text||(x.content||[]).map(tx).join('');return n.type+':'+tx(n.type==='details'?n.content[0]:n)})");
  const foco = pos => ev(`NT.ed.chain().focus().setTextSelection(${pos}).run();0`);

  await t.test('novo toggle nasce fechado via "> ", botão da barra e Enter', async () => {
    await reset(par(''));
    await digita('> ');
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false, 'via > nasce fechado');

    await reset(par('Fígado'));
    await foco(1);
    await click('.nt-barra [data-m="toggle"]');
    await espera(80);
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false, 'via botão nasce fechado');

    await foco(2);
    await especial('Enter');
    await espera(80);
    assert.equal(await ev("document.querySelectorAll('[data-type=\"details\"]').length"), 2);
    assert.deepEqual(await ev("[...document.querySelectorAll('[data-type=\"details\"]')].map(d=>d.classList.contains('is-open'))"), [false, false], 'via Enter nasce fechado');
  });

  await t.test('Backspace no início de toggle vazio remove o toggle mantendo cursor na mesma linha', async () => {
    await reset(par('antes'), tg(''), par('depois'));
    await foco(9); // início do detailsSummary do toggle
    await especial('Backspace');
    await espera(80);
    await digita('X');
    await espera(80);
    assert.deepEqual(await resumo(), ['paragraph:antes', 'paragraph:X', 'paragraph:depois']);
  });

  await t.test('Backspace no início de toggle com texto remove o toggle preservando o texto na mesma linha', async () => {
    await reset(par('antes'), tg('Esteatose'), par('depois'));
    await foco(9); // início de "Esteatose"
    await especial('Backspace');
    await espera(80);
    await digita('X');
    await espera(80);
    assert.deepEqual(await resumo(), ['paragraph:antes', 'paragraph:XEsteatose', 'paragraph:depois']);
  });

  await t.test('Delete no início de toggle vazio remove o toggle mantendo cursor na mesma linha', async () => {
    await reset(par('antes'), tg(''), par('depois'));
    await foco(9);
    await especial('Delete');
    await espera(80);
    await digita('Y');
    await espera(80);
    assert.deepEqual(await resumo(), ['paragraph:antes', 'paragraph:Y', 'paragraph:depois']);
  });

  const copiaHtml = () => ev(`(()=>{
    const dt=new DataTransfer();
    const evC=new ClipboardEvent('copy',{clipboardData:dt,bubbles:true,cancelable:true});
    NT.ed.view.dom.dispatchEvent(evC);
    return { html: dt.getData('text/html'), plain: dt.getData('text/plain'), ulNoDom: !!NT.el.querySelector('ul') };
  })()`);

  for (const titulo of ['Notas USG', 'Notas TC', 'Notas RM']) {
    await t.test(`copiar lista com marcadores em "${titulo}" remove <ul>/<li> mantendo <ul> no editor`, async () => {
      await reset({
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [par('Fígado de dimensões normais.')] },
          { type: 'listItem', content: [par('Vesícula biliar normodistendida.')] },
        ],
      });
      await ev(`NT.paginaDados={...NT.paginaDados,titulo:${JSON.stringify(titulo)}};0`);
      await ev(`NT.ed.chain().focus().selectAll().run();0`);
      const r = await copiaHtml();
      assert.equal(r.ulNoDom, true, '<ul> continua no DOM da página');
      assert.doesNotMatch(r.html, /<ul|<li/i, 'HTML copiado não traz marcadores');
      assert.match(r.html, /Fígado de dimensões normais\./);
      assert.match(r.html, /Vesícula biliar normodistendida\./);
    });
  }

  await t.test('copiar lista com marcadores em outra página ("Notas") mantém <ul>/<li>', async () => {
    await reset({
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [par('Item um')] },
        { type: 'listItem', content: [par('Item dois')] },
      ],
    });
    await ev(`NT.paginaDados={...NT.paginaDados,titulo:'Notas'};0`);
    await ev(`NT.ed.chain().focus().selectAll().run();0`);
    const r = await copiaHtml();
    assert.match(r.html, /<ul/i);
    assert.match(r.html, /<li/i);
  });
});
