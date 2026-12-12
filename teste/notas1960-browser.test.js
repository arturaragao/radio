// Radio 1.96.0 no Chrome (servidor --simulado, dados fictícios):
// (1) /pagina nova (com espaço) cria subpágina (oculta + origem.mae), insere paginaLink e abre com foco no título;
//     /pagina em linha vazia insere paginaLink e criar pelo seletor cria subpágina.
// (2) Toggle em fileira interna (indent: 1 sob parágrafo comum) preserva indent: 1 via "> ", botão ▸ e /toggle.
// (3) Drag-and-drop com indicador .nt-drop-lin: aninhar (deslocado à direita), toggle topo/meio/base e seleção múltipla
//     (inclusive puxando pela alça de um sub-item interno dentro de um item selecionado).
// (4) Drag-and-drop entre duas abas abertas em páginas diferentes: move o bloco para a posição escolhida na aba B e remove da aba A.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

const esperaTab = async (T, expr, ms = 10000) => {
  const f = Date.now() + ms;
  while (Date.now() < f) {
    if (await T.ev(`Boolean(${expr})`)) return;
    await espera(50);
  }
  throw new Error('timeout aba: ' + expr);
};

test('Radio 1.96.0: subpáginas, toggle interno, drag-and-drop e cross-tab', { timeout: 180000 }, async t => {
  const C = await iniciar({ porta: 8821, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, mouse, ate, reset, par, tg, digita, tecla, click } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  await t.test('1. /pagina nova cria subpágina (paginaLink + oculta + origem.mae) e /pagina cria subpágina no seletor', async () => {
    await reset(par(''));
    await ev("NT.ed.commands.focus('end')");
    await digita('/pagina nova');
    await ate("document.querySelector('.nt-slash-it b')?.textContent==='Página nova'");
    await tecla('Enter');
    await ate("NT.pagina!=='notas'&&!!NT.ed&&!NT.carregando");
    const novaId = await ev('NT.pagina');
    const meta = await ev(`(()=>{const p=pgAchar('${novaId}');return {oculta:!!p?.oculta,mae:p?.origem?.mae}})()`);
    assert.equal(meta.oculta, true, 'subpágina criada como oculta');
    assert.equal(meta.mae, 'notas', 'origem.mae aponta para a página mãe');
    // Renomeia a subpágina e volta para a página mãe para conferir o cartão .nt-plink
    await ev("(()=>{const el=document.getElementById('nt_titulo');el.value='Sub Nova 1960';ntTituloSalva()})()");
    await ev("ntPainelAbre('notas');0");
    await ate("NT.pagina==='notas'&&!!NT.ed&&!NT.carregando");
    await ate(`!!document.querySelector('.nt-pm .nt-plink[data-pagina="${novaId}"]')`);
    assert.equal(await ev(`document.querySelector('.nt-pm .nt-plink[data-pagina="${novaId}"]').textContent`), 'Sub Nova 1960');

    // Agora testa /pagina criando uma nova pelo seletor em linha vazia
    await reset(par(''));
    await ev("NT.ed.commands.focus('end')");
    await digita('/pagina');
    await ate("!!document.querySelector('.nt-slash-it')");
    await tecla('Enter');
    await ate("!!document.querySelector('.nt-qs')");
    await digita('Criada pelo seletor');
    await ate("document.querySelector('.nt-qs .nt-fr-it b')?.textContent?.includes('Criar página')");
    await tecla('Enter');
    await ate("!document.querySelector('.nt-qs')");
    const criada = await ev("(()=>{const n=NT.ed.getJSON().content[0];const p=pgAchar(n.attrs?.pagina);return {type:n.type,oculta:!!p?.oculta,mae:p?.origem?.mae,titulo:p?.titulo}})()");
    assert.equal(criada.type, 'paginaLink');
    assert.equal(criada.oculta, true);
    assert.equal(criada.mae, 'notas');
    assert.equal(criada.titulo, 'Criada pelo seletor');
  });

  await t.test('2. toggle em fileira interna (indent: 1 sem toggle/lista) preserva indent via "> ", botão e /toggle', async () => {
    // 2a. Via "> "
    await reset(par('Superior'), { type: 'paragraph', attrs: { indent: 1 }, content: [{ type: 'text', text: 'Interna A' }] });
    await ev("NT.ed.commands.setTextSelection(NT.ed.state.doc.firstChild.nodeSize + 1)");
    await digita('> ');
    await ate("NT.ed.getJSON().content[1]?.type==='details'");
    assert.equal(await ev("NT.ed.getJSON().content[1].attrs?.indent"), 1, 'indent preservado via "> "');
    assert.equal(await ev("document.querySelectorAll('.nt-pm [data-type=\"details\"].nt-rec').length"), 1, 'classe nt-rec aplicada');

    // 2b. Via botão ▸ da barra
    await reset(par('Superior'), { type: 'paragraph', attrs: { indent: 1 }, content: [{ type: 'text', text: 'Interna B' }] });
    await ev("NT.ed.commands.setTextSelection(NT.ed.state.doc.firstChild.nodeSize + 2)");
    await click('.nt-barra [data-m="toggle"]');
    await ate("NT.ed.getJSON().content[1]?.type==='details'");
    assert.equal(await ev("NT.ed.getJSON().content[1].attrs?.indent"), 1, 'indent preservado via botão toggle');

    // 2c. Via /toggle
    await reset(par('Superior'), { type: 'paragraph', attrs: { indent: 1 }, content: [{ type: 'text', text: 'Interna C' }] });
    await ev("NT.ed.commands.setTextSelection(NT.ed.state.doc.firstChild.nodeSize + 1)");
    await digita('/toggle');
    await ate("document.querySelector('.nt-slash-it b')?.textContent==='Toggle'");
    await tecla('Enter');
    await ate("NT.ed.getJSON().content[1]?.type==='details'");
    assert.equal(await ev("NT.ed.getJSON().content[1].attrs?.indent"), 1, 'indent preservado via /toggle');
  });

  await t.test('3. drag-and-drop: aninhar à direita com indicador .nt-drop-lin e seleção múltipla pela alça do sub-item', async () => {
    // 3a. Aninhar bloco comum dentro da fileira superior puxando para a direita
    await reset(par('Bloco pai'), par('Vai entrar'));
    const rOrig = await ev("(()=>{const p=document.querySelectorAll('.nt-pm > p')[1],rc=p.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', rOrig.x, rOrig.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const alvo=document.querySelectorAll('.nt-pm > p')[0],ar=alvo.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:ar.left+64,clientY:ar.top+ar.height*0.8};
      alvo.dispatchEvent(new DragEvent('dragover',opts));
      const ln=document.querySelector('.nt-drop-lin');
      if(!ln||ln.hidden)throw new Error('indicador .nt-drop-lin nao apareceu');
      alvo.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("NT.ed.getJSON().content[1]?.attrs?.indent===1");
    assert.equal(await ev("NT.ed.getJSON().content[1].content[0].text"), 'Vai entrar');

    // 3b. Toggle aberto: soltar na parte inferior do título insere no início do toggle
    await reset(tg('Toggle alvo', par('Existente')), par('Primeiro'));
    await ev("document.querySelector('.nt-pm [data-type=\"details\"] .nt-seta').click()");
    await ate("document.querySelector('.nt-pm [data-type=\"details\"]').classList.contains('is-open')");
    const rP = await ev("(()=>{const p=document.querySelectorAll('.nt-pm > p')[0],rc=p.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
    await mouse('mouseMoved', rP.x, rP.y);
    await ate("!document.querySelector('.nt-alca').hidden");
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const sum=document.querySelector('.nt-pm summary, .nt-pm [data-type="detailsSummary"]'),sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height*0.9};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("NT.ed.getJSON().content[0].content[1].content.length===2");
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.[0]?.text)"),
      ['Primeiro', 'Existente']
    );

    // 3c. Seleção múltipla em itens de lista com sub-itens: arrastar pela alça do sub-item move TODOS
    await reset(
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [par('Item 1')] },
          { type: 'listItem', content: [par('Item 2'), { type: 'bulletList', content: [{ type: 'listItem', content: [par('Sub 2')] }] }] },
          { type: 'listItem', content: [par('Item 3'), { type: 'bulletList', content: [{ type: 'listItem', content: [par('Sub 3')] }] }] },
        ],
      },
      tg('Destino lista')
    );
    // Seleciona Item 2 e Item 3 no ntBsel
    const posicoes = await ev(`(()=>{
      const out=[];
      NT.ed.state.doc.descendants((n,p)=>{
        if(n.type.name==='listItem'){
          const txt=n.firstChild?.textContent||'';
          if(txt==='Item 2'||txt==='Item 3')out.push(p);
        }
      });
      NT.ed.view.dispatch(ntBselMeta(NT.ed.state.tr,out));
      return out;
    })()`);
    assert.equal(posicoes.length, 2);
    // Põe a alça no SUB-ITEM "Sub 2" (interno ao Item 2 selecionado!)
    const subPos = await ev(`(()=>{let found=null;NT.ed.state.doc.descendants((n,p)=>{if(n.type.name==='listItem'&&n.firstChild?.textContent==='Sub 2')found=p});NT.alcaMostra(ntBlocoPos(NT.ed.state.doc,found));return found})()`);
    assert.ok(subPos > 0);
    await ev(`(()=>{
      const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
      al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
      const det=document.querySelector('.nt-pm [data-type="details"]');
      const sum=det.querySelector('summary, [data-type="detailsSummary"]'),sr=sum.getBoundingClientRect();
      const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:sr.left+30,clientY:sr.top+sr.height/2};
      sum.dispatchEvent(new DragEvent('dragover',opts));
      sum.dispatchEvent(new DragEvent('drop',opts));
      al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
    })()`);
    await ate("NT.ed.getJSON().content[0].content.length===1");
    const dentroTgl = await ev("NT.ed.getJSON().content[1].content[1].content[0].content.map(li=>li.content[0].content[0].text)");
    assert.deepEqual(dentroTgl, ['Item 2', 'Item 3'], 'ambos os itens selecionados (com sub-itens) foram movidos');
  });

  await t.test('4. drag-and-drop entre duas abas move o bloco para a posição escolhida na aba B e remove da aba A', async () => {
    const destId = await ev("(()=>{const id=ntPaginaCria({titulo:'Destino Aba B'});return id})()");
    await reset(par('Fica em A'), par('Mover para B'));
    const B = await C.novaAba();
    try {
      await B.abre(C.URL_ + '?pagina=' + destId);
      await esperaTab(B, "typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando&&NT.pagina==='" + destId + "'");
      await B.ev(`(()=>{const json={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Topo B'}]},{type:'paragraph',content:[{type:'text',text:'Fim B'}]}]};NT.ed.commands.setContent(json,{emitUpdate:false});ntSalvaDoc(NT)})()`);
      await espera(80);

      // Inicia drag na aba A e captura o payload serializado no DataTransfer
      const rA = await ev("(()=>{const p=document.querySelectorAll('.nt-pm > p')[1],rc=p.getBoundingClientRect();return {x:rc.left+20,y:rc.top+rc.height/2}})()");
      await mouse('mouseMoved', rA.x, rA.y);
      await ate("!document.querySelector('.nt-alca').hidden");
      const rawPayload = await ev(`(()=>{
        const al=document.querySelector('.nt-alca'),dt=new DataTransfer();
        al.dispatchEvent(new DragEvent('dragstart',{dataTransfer:dt,bubbles:true,cancelable:true}));
        const raw=dt.getData('${'application/x-radio-blocos'}');
        al.dispatchEvent(new DragEvent('dragend',{dataTransfer:dt,bubbles:true,cancelable:true}));
        return raw;
      })()`);
      assert.ok(rawPayload && rawPayload.includes('Mover para B'), 'payload cross-tab serializado no dragstart');

      // Solta na aba B logo antes de "Fim B" (entre "Topo B" e "Fim B")
      await B.ev(`(()=>{
        const dt=new DataTransfer();
        dt.setData('application/x-radio-blocos',${JSON.stringify(rawPayload)});
        const alvo=document.querySelectorAll('.nt-pm > p')[1],ar=alvo.getBoundingClientRect();
        const opts={dataTransfer:dt,bubbles:true,cancelable:true,clientX:ar.left+20,clientY:ar.top+2};
        alvo.dispatchEvent(new DragEvent('dragover',opts));
        alvo.dispatchEvent(new DragEvent('drop',opts));
      })()`);

      await esperaTab(B, "NT.ed.getJSON().content.length===3");
      assert.deepEqual(
        await B.ev("NT.ed.getJSON().content.map(n=>n.content?.[0]?.text)"),
        ['Topo B', 'Mover para B', 'Fim B'],
        'bloco inserido na posição exata da aba B'
      );

      // Aba A deve remover o bloco movido ao receber o ack via BroadcastChannel/storage
      await ate("NT.ed.getJSON().content.length===1");
      assert.deepEqual(
        await ev("NT.ed.getJSON().content.map(n=>n.content?.[0]?.text)"),
        ['Fica em A'],
        'bloco removido da aba A após confirmação'
      );
    } finally {
      await B.fecha();
    }
  });

  assert.deepEqual(C.erros, []);
});
