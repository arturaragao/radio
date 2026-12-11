// Radio 1.93.3 no Chrome (servidor --simulado, dados fictícios):
// (1) Arrastar fileira sobre fileira com toggle -> entra como última fileira dentro do toggle.
// (2) Cartões de página (link p.nt-p-link > a e bloco .nt-plink): clique rápido abre; clicar e segurar permite editar.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

test('Radio 1.93.3: Notas — arrastar para toggle e clique rápido/segurar em cartões', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8817, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, mouse, ate, reset, par, tg } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const destId = await ev("(()=>{const id=ntPaginaCria();pgMuda(l=>{const p=l.find(u=>u.id===id);if(p)p.titulo='Subpagina Teste'});ntLateralPinta();return id})()");
  await espera(100);

  await t.test('1. arrastar fileira sobre toggle fechado (com conteúdo e vazio) insere como última fileira dentro do toggle', async () => {
    await reset(
      par('linha arrastada 1'),
      tg('Toggle com item', par('filho existente')),
      par('linha arrastada 2'),
      tg('Toggle vazio')
    );

    // 1a. Arrastar linha 1 sobre toggle fechado com conteúdo
    const r1 = await ev("(()=>{const el=document.querySelector('.nt-pm p');const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', r1.x, r1.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const det=document.querySelectorAll('.nt-pm [data-type="details"]')[0];
      const sum=det.querySelector('summary, [data-type="detailsSummary"]');
      const sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height/2};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      if(!det.classList.contains('alvo-toggle'))throw new Error('sem destaque alvo-toggle');
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("NT.ed.getJSON().content[0].type==='details'");
    let doc = await ev("NT.ed.getJSON().content");
    assert.deepEqual(
      doc[0].content[1].content.map(n => n.content?.[0]?.text),
      ['filho existente', 'linha arrastada 1']
    );

    // 1b. Arrastar linha 2 sobre toggle vazio (substitui o parágrafo vazio interno)
    const r2 = await ev("(()=>{const el=[...document.querySelectorAll('.nt-pm > p')][0];const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', r2.x, r2.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const det=document.querySelectorAll('.nt-pm [data-type="details"]')[1];
      const sum=det.querySelector('summary, [data-type="detailsSummary"]');
      const sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height/2};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.type==='paragraph'&&n.content?.[0]?.text==='linha arrastada 2')");
    doc = await ev("NT.ed.getJSON().content");
    assert.deepEqual(
      doc[1].content[1].content.map(n => n.content?.[0]?.text),
      ['linha arrastada 2']
    );
  });

  await t.test('2. arrastar sobre título de toggle aberto insere no fim do toggle; soltar em si mesmo não quebra', async () => {
    await reset(
      par('vai para toggle aberto'),
      tg('Toggle aberto', par('primeiro filho'), par('segundo filho'))
    );
    await ev("document.querySelector('.nt-pm [data-type=\"details\"] .nt-seta').click()");
    await ate("document.querySelector('.nt-pm [data-type=\"details\"]').classList.contains('is-open')");

    const r = await ev("(()=>{const el=document.querySelector('.nt-pm p');const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', r.x, r.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const det=document.querySelector('.nt-pm [data-type="details"]');
      const sum=det.querySelector('summary, [data-type="detailsSummary"]');
      const sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height/2};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      if(!det.classList.contains('alvo-toggle'))throw new Error('sem destaque alvo-toggle no aberto');
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("!NT.ed.getJSON().content.some(n=>n.type==='paragraph'&&n.content?.[0]?.text==='vai para toggle aberto')");
    const filhos = await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.[0]?.text)");
    assert.deepEqual(filhos, ['primeiro filho', 'segundo filho', 'vai para toggle aberto']);

    // Soltar o próprio toggle sobre si mesmo não altera nem duplica
    const rt = await ev("(()=>{const el=document.querySelector('.nt-pm summary, .nt-pm [data-type=\"detailsSummary\"]');const rc=el.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', rt.x, rt.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const sum=document.querySelector('.nt-pm summary, .nt-pm [data-type="detailsSummary"]');
      const sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height/2};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    const filhosDepois = await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.[0]?.text)");
    assert.deepEqual(filhosDepois, ['primeiro filho', 'segundo filho', 'vai para toggle aberto']);
  });

  await t.test('3. cartões de link p.nt-p-link > a: segurar chama cursor para editar; clique rápido entra na página', async () => {
    await reset(
      { type: 'paragraph', content: [{ type: 'text', text: 'Subpagina Teste', marks: [{ type: 'link', attrs: { href: './?pagina=' + destId } }] }] }
    );
    await ate("!!document.querySelector('.nt-pm p.nt-p-link > a')");

    const coords = await ev("(()=>{const a=document.querySelector('.nt-pm p.nt-p-link > a'),r=a.getBoundingClientRect();return {x:r.left+40,y:r.top+r.height/2}})()");
    await mouse('mousePressed', coords.x, coords.y, 'left', 1);
    await espera(350);
    await mouse('mouseReleased', coords.x, coords.y, 'left', 1);
    await espera(80);
    assert.equal(await ev("NT.pagina"), 'notas', 'clicar e segurar não deve entrar na página');
    assert.equal(await ev("NT.ed.isFocused"), true, 'editor deve ficar focado com cursor para edição');

    // Clique rápido entra na página
    await mouse('mousePressed', coords.x, coords.y, 'left', 1);
    await mouse('mouseReleased', coords.x, coords.y, 'left', 1);
    await ate(`NT.pagina==='${destId}'`);
  });

  await t.test('4. cartões .nt-plink: segurar edita o título inline; clique rápido entra na página', async () => {
    await ev("ntPainelAbre('notas');0");
    await ate("NT.pagina==='notas'&&!!NT.ed&&!NT.carregando");

    await reset({ type: 'paginaLink', attrs: { pagina: destId } });
    await ate("!!document.querySelector('.nt-plink')");

    const coords = await ev("(()=>{const el=document.querySelector('.nt-plink'),r=el.getBoundingClientRect();return {x:r.left+40,y:r.top+r.height/2}})()");
    await mouse('mousePressed', coords.x, coords.y, 'left', 1);
    await espera(350);
    await mouse('mouseReleased', coords.x, coords.y, 'left', 1);
    await ate("!!document.querySelector('.nt-plink-ed')");
    assert.equal(await ev("NT.pagina"), 'notas', 'clicar e segurar em .nt-plink não deve abrir a página');

    // Altera o título e confirma com Enter
    await ev(`(()=>{
      const inp=document.querySelector('.nt-plink-ed');
      inp.value='Subpagina Renomeada';
      inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    })()`);
    await ate("!document.querySelector('.nt-plink-ed')");
    assert.equal(await ev("document.querySelector('.nt-plink').textContent"), 'Subpagina Renomeada');

    // Clique rápido agora entra na página
    const coords2 = await ev("(()=>{const el=document.querySelector('.nt-plink'),r=el.getBoundingClientRect();return {x:r.left+40,y:r.top+r.height/2}})()");
    await mouse('mousePressed', coords2.x, coords2.y, 'left', 1);
    await mouse('mouseReleased', coords2.x, coords2.y, 'left', 1);
    await ate(`NT.pagina==='${destId}'`);
  });

  assert.deepEqual(C.erros, []);
});
