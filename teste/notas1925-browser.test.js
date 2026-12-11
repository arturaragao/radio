// Radio 1.92.5 no Chrome (servidor --simulado, dados fictícios):
// 1) Barra lateral retrátil (hover) fecha ao clicar em página
// 2) Enter no fim do título do toggle vai para 1ª linha dentro (aberto) ou fora na mesma coluna (fechado)
// 3) Colar imagem com imagem selecionada cola abaixo sem apagar a selecionada
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 1.92.5: Notas — hover fecha ao clicar, Enter em toggle e colar imagem sobre selecionada', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8815, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, call, digita, especial, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const foco = pos => ev(`NT.ed.chain().focus().setTextSelection(${pos}).run();0`);

  await t.test('1. barra lateral em hover fecha ao clicar em página; fixa permanece aberta', async () => {
    // Garante que há outra página para clicar além de notas
    await ev("if(ntPaginasMeta().filter(p=>p.id!=='notas'&&!p.oculta).length<2){ntPaginaCria('Teste Hover 1');ntPaginaCria('Teste Hover 2');ntLateralPinta()}0");
    // Coloca a barra no modo retrátil (lat-off)
    await ev("if(ntLateralAberta())ntLateralAlterna();0");
    await ate("document.querySelector('.nt-corpo')?.classList.contains('lat-off')");

    const bt = await ev("(()=>{const r=document.getElementById('nt_lat_bt').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bt.x, y: bt.y });
    await ate("document.querySelector('.nt-corpo')?.classList.contains('lat-hover')");

    const pg = await ev("(()=>{const a=document.querySelector('#nt_lat .nt-pg-it[data-pg]:not([data-esp]) .nt-pg-nome');const r=a.getBoundingClientRect();return {id:a.closest('.nt-pg-it').dataset.pg,x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pg.x, y: pg.y });
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: pg.x, y: pg.y, button: 'left', buttons: 1, clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pg.x, y: pg.y, button: 'left', buttons: 0, clickCount: 1 });
    await espera(50);

    assert.equal(await ev("document.querySelector('.nt-corpo').classList.contains('lat-hover')"), false, 'lat-hover removida ao clicar');
    assert.equal(await ev("getComputedStyle(document.getElementById('nt_lat')).display"), 'none', 'barra oculta após clique');
    await ate(`NT.pagina==='${pg.id}'&&!NT.carregando`);

    // Quando a barra está fixa, clicar em uma página mantém aberta
    await ev("if(!ntLateralAberta())ntLateralAlterna();0");
    await ate("ntLateralAberta()&&!document.querySelector('.nt-corpo').classList.contains('lat-off')");
    const outro = await ev("(()=>{const a=[...document.querySelectorAll('#nt_lat .nt-pg-it[data-pg]:not([data-esp]) .nt-pg-nome')].find(x=>x.closest('.nt-pg-it').dataset.pg!==NT.pagina);const r=a.getBoundingClientRect();return {id:a.closest('.nt-pg-it').dataset.pg,x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: outro.x, y: outro.y });
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: outro.x, y: outro.y, button: 'left', buttons: 1, clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: outro.x, y: outro.y, button: 'left', buttons: 0, clickCount: 1 });
    await ate(`NT.pagina==='${outro.id}'&&!NT.carregando`);
    assert.equal(await ev("ntLateralAberta()"), true, 'barra fixa continua aberta');

    // Volta para a página notas para os próximos testes
    await ev("ntPainelAbre('notas');0");
    await ate("NT.pagina==='notas'&&!!NT.ed&&!NT.carregando");
  });

  await t.test('2. Enter no final do título do toggle: dentro se aberto, fora na mesma coluna se fechado', async () => {
    const img = { type: 'image', attrs: { src: 'data:image/png;base64,' + PNG_B64 } };

    // 2a. Toggle aberto com texto dentro
    await reset(tg('T1', par('filho')));
    await ev("document.querySelector('[data-type=\"details\"]').classList.add('is-open');0");
    await foco(4);
    await especial('Enter');
    await espera(80);
    await digita('novo');
    await espera(80);
    assert.equal(await ev("NT.ed.getJSON().content.filter(n=>n.type==='details').length"), 1);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.map(c=>c.text||'').join('')||'')"),
      ['novo', 'filho']
    );

    // 2b. Toggle aberto com imagem dentro
    await reset(tg('T1', img));
    await ev("document.querySelector('[data-type=\"details\"]').classList.add('is-open');0");
    await foco(4);
    await especial('Enter');
    await espera(80);
    await digita('legenda');
    await espera(80);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.type+':'+(n.content?.[0]?.text||''))"),
      ['paragraph:legenda', 'image:']
    );

    // 2c. Toggle aberto vazio
    await reset(tg('T1'));
    await ev("document.querySelector('[data-type=\"details\"]').classList.add('is-open');0");
    await foco(4);
    await especial('Enter');
    await espera(80);
    await digita('dentro');
    await espera(80);
    assert.equal(await ev("NT.ed.getJSON().content.filter(n=>n.type==='details').length"), 1);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.[0]?.text||'')"),
      ['dentro']
    );

    // 2d. Toggle fechado com texto e imagem dentro -> cria linha fora abaixo, mantém fechado
    await reset(tg('T1', par('filho'), img));
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false);
    await foco(4);
    await especial('Enter');
    await espera(80);
    await digita('fora');
    await espera(80);
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content.filter(n=>n.type!=='paragraph'||n.content?.length).map(n=>n.type+':'+(n.type==='details'?n.content[0].content[0].text:n.content?.[0]?.text||''))"),
      ['details:T1', 'paragraph:fora']
    );
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.type)"),
      ['paragraph', 'image']
    );

    // 2e. Toggle fechado recuado (indent: 2) -> parágrafo criado abaixo mantém indent: 2
    await reset(
      { type: 'paragraph', content: [{ type: 'text', text: 'n0' }] },
      { type: 'paragraph', attrs: { indent: 1 }, content: [{ type: 'text', text: 'n1' }] },
      { type: 'details', attrs: { indent: 2 }, content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'T2' }] }, { type: 'detailsContent', content: [par('interno')] }] }
    );
    const posT2 = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='detailsSummary'){p=pos+1+n.content.size;return false}});return p})()");
    await foco(posT2);
    await especial('Enter');
    await espera(80);
    await digita('mesma coluna');
    await espera(80);
    const ultimo = await ev("NT.ed.getJSON().content.filter(n=>n.type!=='paragraph'||n.content?.length).at(-1)");
    assert.equal(ultimo.type, 'paragraph');
    assert.equal(ultimo.attrs?.indent, 2);
    assert.equal(ultimo.content?.[0]?.text, 'mesma coluna');
  });

  await t.test('3. imagem selecionada + colar imagem cola abaixo sem apagar a selecionada', async () => {
    const imgSrc = 'data:image/png;base64,' + PNG_B64;
    const img = { type: 'image', attrs: { src: imgSrc } };

    // 3a. Colar arquivo PNG com imagem selecionada
    await reset(par('antes'), img, par('depois'));
    await ev("(()=>{let p=-1;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(p)})()");
    await ev(`(async()=>{const r=await fetch('${imgSrc}');const b=await r.blob();const dt=new DataTransfer();dt.items.add(new File([b],'nova.png',{type:'image/png'}));NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()`);
    await ate("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n===2})()", 8000);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content.map(n=>n.type)"),
      ['paragraph', 'image', 'image', 'paragraph']
    );
    assert.equal(await ev("NT.ed.getJSON().content[1].attrs.src"), imgSrc, 'imagem original preservada');

    // 3b. Colar HTML interno das Notas (data-nt-src="./img/...") com imagem selecionada
    await reset(par('antes'), { type: 'image', attrs: { src: './img/orig.png' } }, par('depois'));
    await ev("(()=>{let p=-1;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(p)})()");
    await ev("(()=>{const dt=new DataTransfer();dt.setData('text/html','<img data-nt-src=\"./img/colada.png\" src=\"data:image/png;base64," + PNG_B64 + "\">');NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()");
    await espera(100);
    const imgsHtml = await ev("(()=>{const s=[];NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')s.push(x.attrs.src)});return s})()");
    assert.deepEqual(imgsHtml, ['./img/orig.png', './img/colada.png']);

    // 3c. Colar texto simples com imagem selecionada continua substituindo a imagem
    await reset(par('antes'), img, par('depois'));
    await ev("(()=>{let p=-1;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(p)})()");
    await ev("(()=>{const dt=new DataTransfer();dt.setData('text/plain','texto substituto');NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()");
    await espera(80);
    assert.equal(await ev("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n})()"), 0);
    assert.equal(await ev("NT.ed.getJSON().content[1].content?.[0]?.text"), 'texto substituto');
  });

  assert.deepEqual(C.erros, []);
});
