// Radio 1.93.0 no Chrome (servidor --simulado, dados fictícios):
// Mover linha, item de lista ou toggle de uma página para outra (menu "Mover para página…" e arrasto pela alça ⋮⋮).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 1.93.0: Notas — mover e arrastar blocos entre páginas', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8816, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, mouse, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  // Cria uma página de destino limpa com título definido
  const destId = await ev("(()=>{const id=ntPaginaCria();pgMuda(l=>{const p=l.find(u=>u.id===id);if(p)p.titulo='Destino 1930'});ntLateralPinta();return id})()");
  await espera(100);

  const abreMenuBloco = async selCss => {
    const r = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(selCss)});const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()`);
    await mouse('mouseMoved', r.x, r.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev("document.querySelector('.nt-alca').click()");
    await ate("!document.querySelector('.nt-menu-bloco').hidden");
  };

  await t.test('1. menu da alça "Mover para página…" move parágrafo, item de lista e toggle com conteúdo', async () => {
    await reset(
      par('linha que vai'),
      par('linha que fica'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [par('item movido')] }, { type: 'listItem', content: [par('item fica')] }] },
      tg('Toggle movido', par('texto interno'), { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } })
    );

    // 1a. Mover parágrafo
    await abreMenuBloco('.nt-pm p');
    await ev("document.querySelector('.nt-menu-bloco [data-a=\"mover\"]').click()");
    await ate("!!document.querySelector('.nt-qs')");
    await ev(`(()=>{const b=[...document.querySelectorAll('.nt-qs .nt-fr-it')].find(x=>x.textContent.includes('Destino 1930'));b.click()})()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.content?.[0]?.text==='linha que vai')");
    assert.equal(await ev("NT.ed.getJSON().content.some(n=>n.content?.[0]?.text==='linha que fica')"), true);

    // 1b. Mover 1º item da lista (2º item permanece na origem)
    await abreMenuBloco('.nt-pm ul li:first-child');
    await ev("document.querySelector('.nt-menu-bloco [data-a=\"mover\"]').click()");
    await ate("!!document.querySelector('.nt-qs')");
    await ev(`(()=>{const b=[...document.querySelectorAll('.nt-qs .nt-fr-it')].find(x=>x.textContent.includes('Destino 1930'));b.click()})()`);
    await ate("NT.ed.getJSON().content.find(n=>n.type==='bulletList')?.content?.length===1");
    assert.equal(await ev("NT.ed.getJSON().content.find(n=>n.type==='bulletList').content[0].content[0].content[0].text"), 'item fica');

    // 1c. Mover toggle com texto + imagem
    await abreMenuBloco('.nt-pm [data-type=\"details\"]');
    await ev("document.querySelector('.nt-menu-bloco [data-a=\"mover\"]').click()");
    await ate("!!document.querySelector('.nt-qs')");
    await ev(`(()=>{const b=[...document.querySelectorAll('.nt-qs .nt-fr-it')].find(x=>x.textContent.includes('Destino 1930'));b.click()})()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.type==='details')");

    // Confere na página de destino que os 3 blocos chegaram íntegros
    await ev(`ntPainelAbre('${destId}');0`);
    await ate(`NT.pagina==='${destId}'&&!!NT.ed&&!NT.carregando`);
    const destJson = await ev("NT.ed.getJSON().content");
    assert.equal(destJson.some(n => n.type === 'paragraph' && n.content?.[0]?.text === 'linha que vai'), true);
    assert.equal(destJson.some(n => n.type === 'bulletList' && n.content?.[0]?.content?.[0]?.content?.[0]?.text === 'item movido'), true);
    const tgDest = destJson.find(n => n.type === 'details');
    assert.ok(tgDest, 'toggle movido chegou ao destino');
    assert.equal(tgDest.content[0].content[0].text, 'Toggle movido');
    assert.equal(tgDest.content[1].content[0].content[0].text, 'texto interno');
    assert.equal(tgDest.content[1].content[1].type, 'image');
  });

  await t.test('2. arrastar pela alça ⋮⋮ e soltar em página na barra lateral ou em link move o bloco', async () => {
    await ev("ntPainelAbre('notas');0");
    await ate("NT.pagina==='notas'&&!!NT.ed&&!NT.carregando");

    await reset(
      par('arrastado para lateral'),
      par('arrastado para link'),
      { type: 'paragraph', content: [{ type: 'text', text: 'Ir para destino', marks: [{ type: 'link', attrs: { href: './?pagina=' + destId } }] }] }
    );

    // 2a. Drag & drop na barra lateral esquerda
    const r1 = await ev("(()=>{const el=document.querySelector('.nt-pm p');const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', r1.x, r1.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const alvo=document.querySelector('#nt_lat .nt-pg-it[data-pg="${destId}"]');
      alvo.dispatchEvent(new DragEvent('dragover',{dataTransfer:dt,bubbles:true,cancelable:true}));
      if(!alvo.classList.contains('alvo-bloco'))throw new Error('sem destaque alvo-bloco');
      alvo.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.content?.[0]?.text==='arrastado para lateral')");

    // 2b. Drag & drop sobre link de página no editor
    const r2 = await ev("(()=>{const el=document.querySelector('.nt-pm p');const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', r2.x, r2.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const link=document.querySelector('.nt-pm a[href*="pagina=${destId}"]');
      const lr=link.getBoundingClientRect();
      const evOpts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:lr.left+lr.width/2,clientY:lr.top+lr.height/2};
      link.dispatchEvent(new DragEvent('dragover',evOpts));
      link.dispatchEvent(new DragEvent('drop',evOpts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.content?.[0]?.text==='arrastado para link')");

    await ev(`ntPainelAbre('${destId}');0`);
    await ate(`NT.pagina==='${destId}'&&!!NT.ed&&!NT.carregando`);
    const textos = await ev("NT.ed.getJSON().content.filter(n=>n.type==='paragraph').map(n=>n.content?.[0]?.text||'')");
    assert.equal(textos.includes('arrastado para lateral'), true);
    assert.equal(textos.includes('arrastado para link'), true);
  });

  assert.deepEqual(C.erros, []);
});
