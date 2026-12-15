// Radio 1.74.0 no Chrome: Notas — redimensionar imagens arrastando os cantos,
// Enter em toggle (aberto/fechado) e lista de marcadores, e Tab em linha abaixo de toggle (aberto/fechado).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

test('Radio 1.74.0: Notas — resize de imagem, Enter em toggle/lista e Tab para dentro do toggle', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8813, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, call, digita, ate, reset, par, tg, especial, click } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const resumo = () => ev("NT.ed.getJSON().content.map(n=>{const tx=x=>x.text||(x.content||[]).map(tx).join('');return n.type+':'+tx(n.type==='details'?n.content[0]:n)})");
  const foco = pos => ev(`NT.ed.chain().focus().setTextSelection(${pos}).run();0`);

  await ev(`(()=>{const c=document.createElement('canvas');c.width=400;c.height=200;c.getContext('2d').fillRect(0,0,400,200);window.__png=c.toDataURL();BCBR.imgPronta=()=>window.__png})()`);
  const img = { type: 'image', attrs: { src: './img/ficticia.png' } };

  const arrastaPonteiro = async (p0, p1) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x, y: p0.y });
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: p0.x, y: p0.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p0.x + (p1.x - p0.x) * i / 6,
        y: p0.y + (p1.y - p0.y) * i / 6,
        button: 'left',
        buttons: 1,
      });
    }
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p1.x, y: p1.y, button: 'left', buttons: 0, clickCount: 1 });
    await espera(100);
  };

  await t.test('arrastar cantos da imagem amplia e reduz a largura sem criar barra', async () => {
    await reset(par('antes'), img, par('depois'));
    await ate("document.querySelector('img.nt-img')?.naturalWidth>0");
    await click('img.nt-img');
    assert.equal(await ev("document.querySelectorAll('.nt-bolha,.nt-bolha-img').length"), 0);

    const wInicial = await ev("document.querySelector('img.nt-img').getBoundingClientRect().width");
    const se = await ev("(()=>{const r=document.querySelector('.nt-img-h[data-c=\"se\"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await arrastaPonteiro(se, { x: se.x - 140, y: se.y - 40 });
    const wReduzida = await ev("document.querySelector('img.nt-img').getBoundingClientRect().width");
    const attrReduzida = await ev("NT.ed.getJSON().content.find(n=>n.type==='image').attrs.largura");
    assert.ok(wReduzida < wInicial - 30, `esperava reduzir (${wReduzida} < ${wInicial})`);
    assert.ok(attrReduzida >= 10 && attrReduzida < 100, `largura salva: ${attrReduzida}`);
    assert.equal(await ev("document.querySelector('.nt-img-wrap').style.width"), attrReduzida <= 50 ? `calc(${attrReduzida}% - 6px)` : attrReduzida + '%');

    // Ampliar arrastando o canto superior esquerdo (nw) para a esquerda
    const nw = await ev("(()=>{const r=document.querySelector('.nt-img-h[data-c=\"nw\"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await arrastaPonteiro(nw, { x: nw.x - 120, y: nw.y - 20 });
    const wAmpliada = await ev("document.querySelector('img.nt-img').getBoundingClientRect().width");
    const attrAmpliada = await ev("NT.ed.getJSON().content.find(n=>n.type==='image').attrs.largura");
    assert.ok(wAmpliada > wReduzida + 30, `esperava ampliar (${wAmpliada} > ${wReduzida})`);
    assert.ok(attrAmpliada > attrReduzida, `largura aumentou (${attrAmpliada} > ${attrReduzida})`);

    // Duplo clique continua abrindo o zoom
    const centro = await ev("(()=>{const r=document.querySelector('img.nt-img').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...centro });
    for (const k of [1, 2]) {
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...centro, button: 'left', buttons: 1, clickCount: k });
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...centro, button: 'left', buttons: 0, clickCount: k });
    }
    await espera(150);
    assert.equal(await ev("document.getElementById('zoom')?.hidden"), false);
    await especial('Escape');
    await espera(80);
  });

  await t.test('Enter em linha com toggle aberto cria 1a linha dentro; lista continua', async () => {
    // Toggle aberto com conteúdo -> Enter no fim do título cria 1ª linha dentro do toggle, acima do filho
    await reset(tg('T1', par('filho')), par('fim'));
    await ev(`(()=>{const d=document.querySelector('[data-type="details"]');d.classList.add('is-open')})()`);
    await foco(4); // fim de "T1"
    await especial('Enter');
    await espera(80);
    await digita('novo');
    await espera(80);
    assert.deepEqual(await resumo(), ['details:T1', 'paragraph:fim']);
    assert.deepEqual(
      await ev("NT.ed.getJSON().content[0].content[1].content.map(n=>n.content?.map(c=>c.text||'').join('')||'')"),
      ['novo', 'filho']
    );

    // Lista de marcadores -> Enter cria outro marcador; Enter no vazio sai
    await reset({ type: 'bulletList', content: [{ type: 'listItem', content: [par('item 1')] }] }, par('fim'));
    await foco(9);
    await especial('Enter');
    await espera(80);
    await digita('item 2');
    await espera(80);
    assert.equal(await ev("NT.ed.getJSON().content[0].content.length"), 2);
    await especial('Enter');
    await espera(80);
    await especial('Enter');
    await espera(80);
    assert.deepEqual(await ev("NT.ed.getJSON().content.map(n=>n.type)"), ['bulletList', 'paragraph', 'paragraph']);
  });

  await t.test('Tab em linha abaixo de toggle FECHADO entra no toggle e o abre', async () => {
    await reset(tg('Pai', par('existente')), par('linha que entra'));
    // Garante toggle fechado
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false);
    const posLinha = await ev("(()=>{let p=0;NT.ed.state.doc.forEach((n,off)=>{if(n.type.name==='paragraph')p=off+1});return p})()");
    await foco(posLinha + 5);
    await especial('Tab');
    await espera(100);
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), true, 'toggle deve abrir');
    await digita('!');
    await espera(80);
    const doc = await ev("NT.ed.getJSON()");
    assert.equal(doc.content[0].type, 'details');
    assert.ok(doc.content.length === 1 || (doc.content.length === 2 && !doc.content[1].content));
    const filhos = doc.content[0].content[1].content.map(n => n.content.map(c => c.text).join(''));
    assert.deepEqual(filhos, ['existente', 'linha! que entra']);
  });

  await t.test('Tab em linha abaixo de toggle ABERTO entra no toggle mantendo aberto e cursor dentro', async () => {
    await reset(tg('Pai'), par('entra em vazio'));
    await ev(`(()=>{const d=document.querySelector('[data-type="details"]');d.classList.add('is-open')})()`);
    const posLinha = await ev("(()=>{let p=0;NT.ed.state.doc.forEach((n,off)=>{if(n.type.name==='paragraph')p=off+1});return p})()");
    await foco(posLinha);
    await especial('Tab');
    await espera(100);
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), true);
    await digita('X');
    await espera(80);
    const doc = await ev("NT.ed.getJSON()");
    assert.equal(doc.content[0].type, 'details');
    assert.ok(doc.content.length === 1 || (doc.content.length === 2 && !doc.content[1].content));
    assert.equal(doc.content[0].content[1].content[0].content[0].text, 'Xentra em vazio');
  });

  await t.test('Tab em 1o item de lista abaixo de toggle FECHADO entra no toggle e o abre', async () => {
    await reset(tg('Pai', par('texto')), { type: 'bulletList', content: [{ type: 'listItem', content: [par('marcador')] }] });
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), false);
    const posItem = await ev("(()=>{let p=0;NT.ed.state.doc.forEach((n,off)=>{if(n.type.name==='bulletList')p=off+3});return p})()");
    await foco(posItem + 2);
    await especial('Tab');
    await espera(100);
    assert.equal(await ev("document.querySelector('[data-type=\"details\"]').classList.contains('is-open')"), true, 'toggle deve abrir para item de lista');
    const doc = await ev("NT.ed.getJSON()");
    assert.equal(doc.content[0].type, 'details');
    assert.ok(doc.content.length === 1 || (doc.content.length === 2 && !doc.content[1].content));
    assert.equal(doc.content[0].content[1].content[1].type, 'bulletList');
  });

  await t.test('Backspace na 1a linha dentro do toggle volta ao fim do título do toggle', async () => {
    // 1) Toggle aberto com parágrafo vazio dentro -> Backspace volta cursor ao fim do título
    await reset(tg('Radio', par('')), par('fim'));
    await ev(`(()=>{const d=document.querySelector('[data-type="details"]');d.classList.add('is-open')})()`);
    const posDentro = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='detailsContent'){p=pos+2;return false}});return p})()");
    await foco(posDentro);
    await especial('Backspace');
    await espera(80);
    await digita('!');
    await espera(80);
    assert.deepEqual(await resumo(), ['details:Radio!', 'paragraph:fim']);

    // 2) Toggle aberto com texto na 1a linha -> Backspace junta o texto no fim do título e mantém o cursor no ponto de junção
    await reset(tg('Radio', par('linha')), par('fim'));
    await ev(`(()=>{const d=document.querySelector('[data-type="details"]');d.classList.add('is-open')})()`);
    const posTexto = await ev("(()=>{let p=0;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='detailsContent'){p=pos+2;return false}});return p})()");
    await foco(posTexto);
    await especial('Backspace');
    await espera(80);
    await digita('-');
    await espera(80);
    assert.deepEqual(await resumo(), ['details:Radio-linha', 'paragraph:fim']);
  });

  await t.test('Preliminares e Banco de Laudos ficam alinhados com as notas na pasta Laudos', async () => {
    const pos = await ev(`(()=>{
      const lat=document.getElementById('nt_lat');
      if(lat){
        const pt=[...lat.querySelectorAll('.nt-pt')].find(el=>/Laudos/i.test(el.querySelector('.nt-pt-nome')?.textContent||''));
        if(pt&&!pt.classList.contains('aberta'))pt.querySelector('.nt-pt-seta')?.click();
      }
      const itens=[...document.querySelectorAll('#nt_lat .nt-pg-it')];
      const pega=nome=>{
        const it=itens.find(el=>(el.querySelector('.nt-pg-nome')?.textContent||'').trim()===nome);
        if(!it)return null;
        return {
          itLeft:it.getBoundingClientRect().left,
          alcaLeft:it.querySelector('.nt-pg-alca')?.getBoundingClientRect().left??null,
          nomeLeft:it.querySelector('.nt-pg-nome')?.getBoundingClientRect().left??null
        };
      };
      return {
        prel:pega('Preliminares'),
        laudos:pega('Banco de Laudos'),
        usg:pega('Notas USG'),
        tc:pega('Notas TC')
      };
    })()`);
    assert.ok(pos.prel && pos.laudos, 'Preliminares e Banco de Laudos presentes na lateral');
    const ref = pos.usg || pos.tc;
    if (ref) {
      assert.ok(Math.abs(pos.prel.nomeLeft - ref.nomeLeft) <= 1, `Preliminares (${pos.prel.nomeLeft}) alinhado com nota (${ref.nomeLeft})`);
      assert.ok(Math.abs(pos.laudos.nomeLeft - ref.nomeLeft) <= 1, `Banco de Laudos (${pos.laudos.nomeLeft}) alinhado com nota (${ref.nomeLeft})`);
    } else {
      assert.ok(Math.abs(pos.prel.nomeLeft - pos.laudos.nomeLeft) <= 1);
      assert.ok(pos.prel.nomeLeft - pos.prel.itLeft < 24, 'sem padding extra de 18px em .nt-pg-prel');
    }
  });

  await t.test('colar imagem aparece na hora, tolera espaço em text/plain e retenta em 409', async () => {
    await reset(par('antes'), par(''), par('depois'));
    await foco(8);
    await ev("window.__apiOrig175=BCBR.api;window.__tentativas175=0;BCBR.api=(p,o)=>{if(String(p).includes('/contents/imagens/')){window.__tentativas175++;if(window.__tentativas175===1)return Promise.reject(Object.assign(new Error('409'),{status:409}));return new Promise(r=>setTimeout(()=>r(window.__apiOrig175(p,o)),500))}return window.__apiOrig175(p,o)}");
    await ev(`(async()=>{const c=document.createElement('canvas');c.width=40;c.height=30;c.getContext('2d').fillRect(0,0,40,30);const png=await new Promise(ok=>c.toBlob(ok,'image/png'));const dt=new DataTransfer();dt.items.add(new File([png],'p.png',{type:'image/png'}));dt.setData('text/plain','   \\n ');document.querySelector('.nt-pm').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))})()`);
    await ate("!!document.querySelector('img.nt-img')");
    assert.equal(await ev("!!document.querySelector('.nt-img-ph')"), true, 'mostra selo discreto enquanto envia');
    await ate("document.querySelector('img.nt-img')?.naturalWidth>0");
    await ate("!document.querySelector('.nt-img-ph')");
    assert.ok(await ev("window.__tentativas175>=2"), 'retentou após 409');
    await ev("BCBR.api=window.__apiOrig175");
  });

  await t.test('copiar seleção com múltiplas imagens mostra barra rápida de fotos para chat', async () => {
    await ev(`(()=>{window.__cbItems=null;window.ClipboardItem=function(m){this.m=m;this.types=Object.keys(m)};navigator.clipboard.write=async it=>{const o={};for(const k of Object.keys(it[0].m)){const v=await it[0].m[k];o[k]=v instanceof Blob?(k==='image/png'?'png:'+v.size:await v.text()):v}window.__cbItems=o}})()`);
    await reset(par('t1'), { type: 'image', attrs: { src: './img/f1.png' } }, par('t2'), { type: 'image', attrs: { src: './img/f2.png' } });
    await ate("document.querySelectorAll('img.nt-img').length===2 && [...document.querySelectorAll('img.nt-img')].every(i=>i.naturalWidth>0)");
    await ev(`(()=>{const pos=[];NT.ed.state.doc.forEach((n,p)=>pos.push(p));NT.ed.view.dispatch(ntBselMeta(NT.ed.state.tr,pos));NT.ed.view.focus()})()`);
    await ev("window.__cbItems=null;NT.ed.view.dom.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true}))");
    await ate("!!window.__cbItems && !!document.getElementById('nt_copia_bar')");
    assert.equal(await ev("document.querySelectorAll('#nt_copia_bar .nt-cp-foto').length"), 2);
    assert.equal(await ev("!!document.querySelector('#nt_copia_bar .nt-cp-bx')"), true);
    await ev("window.__cbItems=null;document.querySelector('#nt_copia_bar .nt-cp-foto').click()");
    await ate("!!window.__cbItems");
    assert.match(await ev("window.__cbItems['image/png']"), /^png:\d+$/);
    assert.equal(await ev("document.querySelector('#nt_copia_bar .nt-cp-foto').classList.contains('ok')"), true);
    await ev("document.querySelector('#nt_copia_bar .nt-cp-x').click()");
    assert.equal(await ev("!document.getElementById('nt_copia_bar')"), true);
  });

  assert.deepEqual(C.erros, []);
});
