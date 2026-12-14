// Radio 1.99.1 no Chrome (servidor --simulado, dados fictícios):
// (1) Colar imagem no fim da página não cria parágrafo vazio depois, mantém NodeSelection na imagem e Enter cria linha abaixo.
// (2) Colar imagem (HTML data-nt-src) sobre imagem selecionada cola abaixo sem apagar e mantém a nova imagem selecionada.
// (3) Colar imagem com cursor no detailsSummary de toggle aberto insere dentro do toggle e mantém selecionada.
// (4) ArrowDown na última linha de célula/summary vai para a 1ª linha da célula de baixo (e na 1ª linha desce para a 2ª).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Radio 1.99.1: colar imagem sem linha extra e ArrowDown preciso', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8824, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, especial, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  await t.test('1. Colar imagem no fim da página mantém seleção na imagem sem linha vazia automática; Enter cria linha', async () => {
    const imgSrc = 'data:image/png;base64,' + PNG_B64;
    await reset(par('Texto antes'), par(''));
    await ev('NT.ed.commands.focus("end")');
    await ev(`(async()=>{const r=await fetch('${imgSrc}');const b=await r.blob();const dt=new DataTransfer();dt.items.add(new File([b],'p.png',{type:'image/png'}));NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()`);
    await ate("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n===1})()", 8000);
    await espera(100);
    const est1 = await ev("({types:NT.ed.getJSON().content.map(x=>x.type), selNode:NT.ed.state.selection.node?.type.name||null})");
    assert.deepEqual(est1.types, ['paragraph', 'image'], 'não cria parágrafo vazio após a imagem colada');
    assert.equal(est1.selNode, 'image', 'imagem colada permanece selecionada');

    await especial('Enter');
    await espera(80);
    const est2 = await ev("({types:NT.ed.getJSON().content.map(x=>x.type), selParent:NT.ed.state.selection.$from.parent.type.name})");
    assert.deepEqual(est2.types, ['paragraph', 'image', 'paragraph'], 'Enter cria nova linha após a imagem');
    assert.equal(est2.selParent, 'paragraph');
  });

  await t.test('2. Colar imagem (HTML data-nt-src) com imagem selecionada mantém a nova imagem selecionada', async () => {
    await reset(par('antes'), { type: 'image', attrs: { src: './img/orig.png' } });
    await ev("(()=>{let p=-1;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(p)})()");
    await ev("(()=>{const dt=new DataTransfer();dt.setData('text/html','<img data-nt-src=\"./img/colada.png\" src=\"data:image/png;base64," + PNG_B64 + "\">');NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()");
    await espera(100);
    const est = await ev("({types:NT.ed.getJSON().content.map(x=>x.type), selNode:NT.ed.state.selection.node?.type.name||null, selSrc:NT.ed.state.selection.node?.attrs?.src||null})");
    assert.deepEqual(est.types, ['paragraph', 'image', 'image']);
    assert.equal(est.selNode, 'image');
    assert.equal(est.selSrc, './img/colada.png');
  });

  await t.test('3. Colar imagem com cursor no título de toggle aberto cola dentro do toggle', async () => {
    const imgSrc = 'data:image/png;base64,' + PNG_B64;
    await reset(tg('Toggle Aberto', par('texto interno')));
    await ev("ntPoeAberto(document.querySelector('.nt-pm [data-type=details]'), true);0");
    await espera(50);
    await ev('NT.ed.chain().focus().setTextSelection(6).run();0');
    await ev(`(async()=>{const r=await fetch('${imgSrc}');const b=await r.blob();const dt=new DataTransfer();dt.items.add(new File([b],'t.png',{type:'image/png'}));NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()`);
    await ate("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n===1})()", 8000);
    const est = await ev("({top:NT.ed.getJSON().content.filter(x=>x.type!=='paragraph'||x.content?.length).map(x=>x.type), kids:NT.ed.getJSON().content[0].content[1].content.map(x=>x.type), selNode:NT.ed.state.selection.node?.type.name||null})");
    assert.deepEqual(est.top, ['details']);
    assert.deepEqual(est.kids, ['paragraph', 'image']);
    assert.equal(est.selNode, 'image');
  });

  await t.test('4. ArrowDown na última linha vai para a primeira fileira da célula de baixo', async () => {
    const longTxt = 'Palavra '.repeat(30).trim();

    // 4a. detailsSummary multi-linha de toggle fechado dentro de toggle aberto -> toggle irmão de baixo
    await reset(tg('Pai', tg(longTxt, par('m1')), tg('Filho 2', par('m2'))));
    await ev("ntPoeAberto(document.querySelector('.nt-pm [data-type=details]'), true);0");
    await espera(50);
    const pos4a = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='detailsSummary'&&n.textContent.length>50){p=pos+1+n.content.size-5;return false}});return p})()");
    await ev(`NT.ed.chain().focus().setTextSelection(${pos4a}).run();0`);
    await especial('ArrowDown');
    await espera(80);
    const res4a = await ev("({parent:NT.ed.state.selection.$from.parent.type.name, txt:NT.ed.state.selection.$from.parent.textContent})");
    assert.equal(res4a.parent, 'detailsSummary');
    assert.equal(res4a.txt, 'Filho 2');

    // 4b. detailsSummary multi-linha na 1ª linha -> desce para 2ª linha do mesmo summary
    const pos4b = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='detailsSummary'&&n.textContent.length>50){p=pos+10;return false}});return p})()");
    await ev(`NT.ed.chain().focus().setTextSelection(${pos4b}).run();0`);
    await especial('ArrowDown');
    await espera(80);
    const res4b = await ev("({from:NT.ed.state.selection.from, parent:NT.ed.state.selection.$from.parent.type.name, txt:NT.ed.state.selection.$from.parent.textContent.slice(0,15)})");
    assert.equal(res4b.parent, 'detailsSummary');
    assert.ok(res4b.from > pos4b, 'desceu dentro do mesmo summary');
    assert.ok(res4b.txt.startsWith('Palavra'), 'permaneceu no mesmo summary');

    // 4c. detailsContent aberto última linha -> próximo toggle
    await reset(tg('Pai Aberto', par(longTxt)), tg('Proximo Toggle', par('x')));
    await ev("ntPoeAberto(document.querySelector('.nt-pm [data-type=details]'), true);0");
    await espera(50);
    const pos4c = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='paragraph'&&n.textContent.length>50){p=pos+1+n.content.size-3;return false}});return p})()");
    await ev(`NT.ed.chain().focus().setTextSelection(${pos4c}).run();0`);
    await especial('ArrowDown');
    await espera(80);
    const res4c = await ev("({parent:NT.ed.state.selection.$from.parent.type.name, txt:NT.ed.state.selection.$from.parent.textContent})");
    assert.equal(res4c.parent, 'detailsSummary');
    assert.equal(res4c.txt, 'Proximo Toggle');
  });
});
