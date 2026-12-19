// Radio 1.86.0 — celular profissional a 390x844 (servidor --simulado, dados ficticios): topo, aviso de sync, flashcards, teclado, Notas, imagens.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar,espera}=require('./chrome-util.js');
test('Radio 1.86 a 390x844',{timeout:150000},async t=>{
  const C=await iniciar({porta:8796,largura:390,altura:844,env:{BCBR_QS:'10'}});t.after(()=>C.fim());
  const {ev,ate,click,especial,par,tg,reset}=C;
  await C.abre('fc');

  await t.test('1-3: topo fino, botoes compactos e alinhados, engrenagem visivel',async()=>{
    const g=await ev(`(()=>{const r=e=>e?.getBoundingClientRect(),h=r(document.querySelector('header')),c=r(document.getElementById('cfg_btn')),s=r(document.getElementById('sync')),th=r(document.getElementById('tg')),b=r(document.querySelector('.brand'));
      return {h:h.height,cfg:[c.left,c.right,c.width,c.height],cfgOk:c.right<=innerWidth&&c.width>0,sy:s.top+s.height/2,cy:c.top+c.height/2,ty:th.top+th.height/2,by:b.top+b.height/2,tw:th.width,th:th.height}})()`);
    assert.ok(g.cfgOk,'engrenagem visivel no celular '+JSON.stringify(g));
    assert.ok(g.h<=52,'cabecalho fino: '+g.h);
    assert.ok(g.th<=36&&g.tw<=36,'botoes compactos '+JSON.stringify(g));
    for(const y of [g.sy,g.ty,g.by])assert.ok(Math.abs(y-g.cy)<=2.5,'centralizados verticalmente '+JSON.stringify(g));
  });

  await t.test('4: sem aviso "sincronizando / N pendente" no canto; so o pontinho do topo',async()=>{
    await ev("window.__op=ofPendentes;ofPendentes=()=>1;ofPinta();0");
    assert.match(await ev("ofTexto()"),/sincronizando · 1 pendente|offline · 1 pendente/);
    assert.equal(await ev("!!document.getElementById('bcbr_off')"),false);
    assert.equal(await ev("!!document.querySelector('#sync i')&&getComputedStyle(document.querySelector('#sync i')).display!=='none'"),true);
    await ev("ofPendentes=window.__op;0");
  });

  await t.test('5-9: flashcards — Sair sem atalho, sem rotulo Bloco:, Encerrar discreto, cartao largo, navegacao sutil, Frente >=40px',async()=>{
    await ev(`(()=>{cards=[{id:'fc_t1',f:'Frente 1',v:'Verso 1',tg:'Torax',u:1},{id:'fc_t2',f:'Frente 2',v:'Verso 2',tg:'Torax',u:2},{id:'fc_t3',f:'Frente 3',v:'Verso 3',tg:'Abdome',u:3}];persist();render()})()`);
    await espera(400);await click('#app button.b[onclick*="fcStart"]');await ate("document.querySelector('.fcard')");
    assert.equal(await ev("document.querySelector('.fcbar button').innerText.trim()"),'Sair');
    assert.equal(await ev("document.querySelector('.fcbar').innerText.includes('Bloco:')"),false);
    assert.ok(await ev("parseFloat(getComputedStyle(document.querySelector('.fc-enc')).fontSize)")<=12.5,'Encerrar bloco pequeno');
    const g=await ev("(()=>{const c=document.querySelector('.fcard').getBoundingClientRect(),w=document.querySelector('.fcwrap');return {w:c.width,lat:w.querySelectorAll('.fcnav-bt').length,nav:document.querySelector('.fcnavbar')?.innerText.replace(/\\s+/g,' ').trim(),dicas:getComputedStyle(document.querySelector('.fc-dicas')||document.body).display}})()");
    assert.ok(g.w>=340,'cartao ocupa a largura '+g.w);assert.equal(g.lat,0,'sem colunas laterais');assert.match(g.nav,/1 de 3/);
    assert.equal(g.dicas,'none','dicas de teclado ocultas no toque');
    await click('.fcnavbar .fcnext');await ate("fq.i===1");await click('.fcnavbar .fcprev');await ate("fq.i===0");
    await ev("fq.shown=true;render()");await ate("document.querySelector('.fc-frente')");
    const h=await ev("document.querySelector('.fc-frente').getBoundingClientRect().height");assert.ok(h>=40,'alvo >=40px: '+h);
    const antes=await ev("JSON.stringify(fq.resp)");await click('.fc-frente');
    assert.equal(await ev("fq.shown"),false);assert.equal(await ev("JSON.stringify(fq.resp)"),antes,'nao registra nota');
  });

  await ev("go('notas')");await ate("typeof NT!=='undefined'&&!!NT.ed&&!!document.querySelector('#nt_titulo')");
  await reset(tg('Toggle A',par('dentro A')),par('Paragrafo de teste com texto','p1'),par('fim','p2'));

  await t.test('13/12: fileira superior fina, Aa a direita, sem "abrir em aba", formatacao escondida ate tocar em Aa',async()=>{
    const g=await ev(`(()=>{const r=s=>document.querySelector(s),vis=e=>!!e&&e.getBoundingClientRect().width>0&&getComputedStyle(e).display!=='none',rc=e=>e.getBoundingClientRect();
      return {h:rc(r('.nt-topo')).height,aba:vis(r('.nt-aba-bt')),aa:vis(r('.nt-aa-bt')),slot:vis(r('.nt-barra-slot')),busca:rc(r('.nt-busca-bt')).right,opc:rc(r('.nt-pg-opcoes')).right,aaL:rc(r('.nt-aa-bt')).left}})()`);
    assert.ok(g.h>=44&&g.h<=56,'barra compacta com alvos >=44px '+g.h);assert.equal(g.aba,false);assert.equal(g.aa,true);assert.equal(g.slot,false);
    assert.ok(g.aaL>150&&g.opc>=340&&g.busca>=300,'botoes a direita '+JSON.stringify(g));
    await click('.nt-aa-bt');
    assert.equal(await ev("(()=>{const e=document.querySelector('.nt-barra-slot');return getComputedStyle(e).display!=='none'&&getComputedStyle(e).position!=='fixed'})()"),true);
    await click('.nt-aa-bt');
    assert.equal(await ev("getComputedStyle(document.querySelector('.nt-barra-slot')).display"),'none');
    await ev("document.querySelector('.nt-pm').focus();0");await espera(400);
    assert.equal(await ev("document.querySelector('.nt-barra-slot').getBoundingClientRect().height"),0,'nenhuma barra flutuante acima do teclado');
  });

  await t.test('11: com campo focado e sem teclado a barra inferior de abas continua visivel (1.87.0: so o teclado aberto a esconde)',async()=>{
    await ev("document.querySelector('#nt_titulo').focus();0");await new Promise(r=>setTimeout(r,400));assert.ok(!(await ev("document.body.classList.contains('kb-aberto')")),'foco sem teclado nao marca kb-aberto');
    assert.equal(await ev("getComputedStyle(document.querySelector('header nav')).display"),'flex');
    await ev("document.activeElement.blur();0");await ate("!document.body.classList.contains('kb-aberto')&&!document.body.classList.contains('ed-foco')",3000);
    assert.notEqual(await ev("getComputedStyle(document.querySelector('header nav')).display"),'none');
  });

  await t.test('15: titulo alinhado a esquerda com o texto da pagina',async()=>{
    const g=await ev("(()=>{const a=document.getElementById('nt_titulo').getBoundingClientRect().left,b=[...document.querySelectorAll('.nt-pm p')].find(p=>p.textContent.startsWith('Paragrafo')).getBoundingClientRect().left;return {a,b}})()");
    assert.ok(Math.abs(g.a-g.b)<=6,JSON.stringify(g));
    assert.equal(await ev("getComputedStyle(document.getElementById('nt_titulo')).textAlign"),'left');
  });

  await t.test('(a)+16: titulo a ate 16 px do primeiro bloco; linha do toggle abre/fecha ao tocar na area vazia, texto continua editando',async()=>{
    await ev("window.scrollTo(0,0);document.activeElement.blur();0");await espera(300);
    const gap=await ev("document.querySelector('.nt-pm').firstElementChild.getBoundingClientRect().top-document.getElementById('nt_titulo').getBoundingClientRect().bottom");
    assert.ok(gap<=16,'espaco titulo-bloco '+gap);
    const g=await ev("(()=>{const d=document.querySelector('.nt-pm [data-type=details]'),sm=d.querySelector('summary'),r=document.createRange();r.selectNodeContents(sm);const rs=[...r.getClientRects()],u=rs[rs.length-1],s=d.querySelector('.nt-seta').getBoundingClientRect();return {y:u.top+u.height/2,xt:u.left+4,xv:Math.min(u.right+90,innerWidth-24),aberto:d.classList.contains('is-open'),seta:[s.width,s.height],sy:s.top+s.height/2}})()");
    assert.ok(g.seta[0]>=28&&g.seta[1]>=44,'alvo do triangulo '+g.seta);   // 2.10.0: seta de 28 px + 16 px de toque a esquerda (::before) = 44
    assert.ok(Math.abs(g.sy-g.y)<=4,'1.88.0 (8): seta centrada na 1a linha do texto '+JSON.stringify(g));
    const aberto=()=>ev("document.querySelector('.nt-pm [data-type=details]').classList.contains('is-open')");
    const toque=async x=>{await C.mouse('mouseMoved',x,g.y);await C.mouse('mousePressed',x,g.y);await C.mouse('mouseReleased',x,g.y);await espera(250)};
    await toque(g.xv);assert.equal(await aberto(),!g.aberto,'area vazia da linha alterna o toggle');
    const dep=await aberto();await toque(g.xt);assert.equal(await aberto(),dep,'tocar no texto nao alterna (continua editando)');
    await toque(g.xv);assert.equal(await aberto(),!dep);
  });

  await t.test('14b: Voltar/gesto do sistema fecha o painel de paginas e nao quebra o Voltar das Notas',async()=>{
    const seq=await ev("NTN.seq");
    await ev("ntLateralAlterna();0");await ate("!!document.querySelector('.nt-corpo:not(.lat-off)')");
    assert.equal(await ev("history.state&&history.state.ntLat===true"),true);
    await ev("history.back();0");await ate("!!document.querySelector('.nt-corpo.lat-off')",5000);
    assert.equal(await ev("NTN.seq"),seq);
    await ev("ntLateralAlterna();0");await ate("!!document.querySelector('.nt-corpo:not(.lat-off)')");
    await click('.nt-lat-x');await ate("!!document.querySelector('.nt-corpo.lat-off')");await espera(300);
    assert.equal(await ev("!(history.state&&history.state.ntLat)"),true,'fechar pelo X desfaz a entrada do history');
  });
  await t.test('14: seletor de paginas abre como painel grande, com X',async()=>{
    await ev("ntLateralAlterna();0");await ate("!!document.querySelector('.nt-corpo:not(.lat-off) .nt-lat')");
    const g=await ev("(()=>{const r=document.querySelector('.nt-lat').getBoundingClientRect();return {w:r.width,h:r.height}})()");
    assert.ok(g.w>=350&&g.h>=700,JSON.stringify(g));
    await click('.nt-lat-x');await ate("!!document.querySelector('.nt-corpo.lat-off')");
  });
  await t.test('1.88.0 (5): tocar numa pagina do painel abre ESSA pagina e fecha o painel (antes voltava a pagina inicial pelo history.back assincrono)',async()=>{
    const antes=await ev("NT.pagina");
    const outro=await ev("ntPaginaCria()");
    await ev(`pgMuda(l=>{l.find(p=>p.id===${JSON.stringify(outro)}).titulo='R3 ficticia'})`);
    assert.notEqual(outro,antes);    await ev("ntLateralAlterna();0");await ate("!!document.querySelector('.nt-corpo:not(.lat-off) .nt-lat')");
    await ev(`[...document.querySelectorAll('.nt-lat .nt-pg-it')].find(e=>e.dataset.pg===${JSON.stringify(outro)}).querySelector('.nt-pg-nome').click();0`);
    await ate(`NT.pagina===${JSON.stringify(outro)}&&!NT.carregando&&!!NT.ed`,8000);await espera(800);   // espera o popstate que o back antigo disparava
    assert.equal(await ev("NT.pagina"),outro,'continua na pagina tocada');
    assert.equal(await ev("!!document.querySelector('.nt-corpo.lat-off')"),true,'painel fechado');
  });
  await t.test('17: imagem selecionada + Enter mantem a imagem; colar substitui (sem perder texto)',async()=>{
    const img=id=>({type:'image',attrs:{src:'./img/ficticia.png'}});
    const prepara=async()=>{await reset(par('antes','a1'),img(),par('depois','a2'));await ev(`(()=>{let pos=-1;NT.ed.state.doc.descendants((n,p)=>{if(n.type.name==='image'&&pos<0)pos=p});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(pos);return pos})()`);await espera(200)};
    const conta=()=>ev("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n})()");
    const txt=()=>ev("NT.ed.getText()");
    await prepara();assert.equal(await conta(),1);await especial('Enter');await espera(200);
    assert.equal(await conta(),1,'1.90.0: Enter NAO apaga a imagem selecionada');assert.match(await txt(),/antes[\s\S]*depois/);
    await prepara();
    await ev("(()=>{const dt=new DataTransfer();dt.setData('text/plain','colado');NT.ed.view.dom.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return 1})()");await espera(300);
    assert.equal(await conta(),0,'colar substitui a imagem');assert.match(await txt(),/antes[\s\S]*colado[\s\S]*depois/);
  });

  await t.test('19: imagem com erro mostra aviso discreto (toque para tentar de novo), nunca o icone quebrado',async()=>{
    await reset(par('x','i1'),{type:'image',attrs:{src:'./img/nao-existe-186.png'}},par('y','i2'));
    await ate("!!document.querySelector('.nt-img-wrap.erro')",15000);
    const g=await ev("(()=>{const w=document.querySelector('.nt-img-wrap.erro'),i=w.querySelector('img'),e=w.querySelector('.nt-img-erro');return {img:getComputedStyle(i).display,aviso:getComputedStyle(e).display,txt:e.textContent}})()");
    assert.equal(g.img,'none');assert.equal(g.aviso,'block');assert.match(g.txt,/tentar de novo/);
    await ev("document.querySelector('.nt-img-erro').click();0");
    assert.equal(await ev("document.querySelector('.nt-img-wrap').classList.contains('carregando')||document.querySelector('.nt-img-wrap').classList.contains('erro')"),true);
  });
});
