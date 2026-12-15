// Notas Laudos (2.5.0) no Chrome headless com laudos INVENTADOS. PRINTS=<pasta> grava as telas.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {iniciar,espera}=require('./chrome-util.js');
const semear=n=>`(async()=>{
  const db=await import('./laudos/lib/db.js');
  const M=[['TC DE CRÂNIO','CT','Áreas de hipodensidade na substância branca periventricular, inespecíficas.','Microangiopatia.'],
    ['TC DE CRÂNIO','CT','Coleção extra-axial hiperdensa frontoparietal direita, medindo 8 mm de espessura, com apagamento dos sulcos adjacentes.','Hematoma subdural agudo à direita.'],
    ['RM DE CRÂNIO','MR','Formação extra-axial frontal esquerda com realce homogêneo e cauda dural, medindo 21 x 18 mm.','Meningioma da convexidade frontal esquerda.'],
    ['RM DE CRÂNIO','MR','Focos de hipersinal em T2/FLAIR na substância branca profunda, sem restrição à difusão.','Focos de gliose/microangiopatia, Fazekas 1.'],
    ['TC DOS SEIOS DA FACE','CT','Espessamento do revestimento mucoso dos seios maxilares e células etmoidais.','Sinusopatia maxilar e etmoidal.'],
    ['TC DO PESCOÇO','CT','Linfonodos cervicais aumentados à direita, o maior com centro necrótico, medindo 24 mm.','Linfonodomegalia necrótica no nível IIa direito.'],
    ['TC DE MASTOIDES','CT','Densidade fictícia aumentada de partes moles na região estudada.','Espessamento fictício inespecífico da região estudada.'],
    ['TC DE TÓRAX','CT','Nódulo pulmonar.','Nódulo pulmonar.']];
  const regs=[];
  for(let i=0;i<${n};i++){const e=M[i%8],pars=[e[0],'Achados:',e[2],'Conclusão:',e[3]].map(t=>[{t}]);
    regs.push({acc:String(9100000+i),pid:String(i),origem:'ecomax',data:'2026-01-'+String(i%28+1).padStart(2,'0'),titulo:e[0],mod:e[1],medico:['Ana Teste','Beto Teste'][(i>>3)%2],pars,texto:pars.map(p=>p[0].t).join('\\n'),conclusao:e[3],etiquetas:[],mudadoEm:1,nImagens:i<16?2:0,imgsLocais:i<16?2:0})}
  await db.salvar(regs);
  const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle='#777';x.arc(32,32,22,0,7);x.fill();
  const b=await new Promise(o=>c.toBlob(o));for(let i=0;i<16;i++)for(const k of [0,1])await db.guardarImagem(String(9100000+i),k,b);
  return regs.length})()`;
test('Notas Laudos: temas, exemplo, conclusão, imagens, laudo, jeitos, mover e desfazer',{timeout:120000},async()=>{
  const b=await iniciar({porta:8801,largura:1280,altura:900});
  const D=process.env.PRINTS,foto=async n=>{if(!D)return;const r=await b.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(D,n+'.png'),Buffer.from(r.data,'base64'))};
  const ate=async(e,o)=>{for(let i=0;i<100;i++){if(await b.ev(e).catch(()=>false))return;await espera(60)}assert.fail(o+' '+JSON.stringify(b.erros||[])+' '+await b.ev(`document.querySelector('#nt_raiz')?.innerText.slice(0,400)+' | '+(document.querySelector('#nl_lote')?.innerText||'')+' | '+Object.keys(window.GL||{})`))};
  const clica=s=>b.ev(`(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('sem '+${JSON.stringify(s)});e.click()})()`);
  const abre=k=>clica(`[data-k="${k}"]>.nl-cab>.nl-seta`);
  const txt=s=>b.ev(`document.querySelector(${JSON.stringify(s)})?.innerText||''`);
  try{
    await b.abre('notas');
    // o CSS só entra no index.html pelo build: injeta build/laudos.css para provar o layout antes do build
    await b.ev(`(()=>{const e=document.createElement('style');e.textContent=${JSON.stringify(fs.readFileSync(path.join(__dirname,'..','build','laudos.css'),'utf8'))};document.head.appendChild(e)})()`);
    await b.ev(semear(80));
    // gravação de verdade (shim) com rede de mentira: arquivo novo, depois conflito 409 junta os dois lados
    const gr=await b.ev(`(async()=>{const f0=window.fetch;let arq=null,sha=0,briga=true;const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
      window.fetch=async(u,o={})=>{if(!String(u).includes('/contents/glossario/'))return f0(u,o);
        if((o.method||'GET')==='GET')return arq?J({sha:'s'+sha,content:arq}):J({},404);
        const c=JSON.parse(o.body);if(arq&&briga){briga=false;arq=btoa(JSON.stringify({a:1,outro:2}));sha++;return J({message:'conflito'},409)}
        if((c.sha||'')!==(arq?'s'+sha:''))return J({},409);arq=c.content;sha++;return J({content:{sha:'s'+sha}})};
      try{const v=await BCBR.glossario.ler('x');await BCBR.glossario.gravar('x',{a:1});const r=await BCBR.glossario.gravar('x',{b:'ção'},(m,o)=>({...o,...m}));return {v,r,fim:await BCBR.glossario.ler('x')}}finally{window.fetch=f0}})()`);
    assert.equal(gr.v,null);assert.deepEqual(gr.fim,{a:1,outro:2,b:'ção'});assert.deepEqual(gr.r,gr.fim);
    // repositório privado de mentira, em memória
    await b.ev(`(()=>{window.GL={};BCBR.glossario={ler:async n=>GL[n]?JSON.parse(GL[n]):null,gravar:async(n,d,j)=>{const x=j&&GL[n]?j(d,JSON.parse(GL[n])):d;GL[n]=JSON.stringify(x);return x}}})()`);
    await b.ev(`ntLaudosAbre(true)`);
    await ate(`!!document.querySelector('[data-k="t:cr-tum"]')`,'temas');
    assert.equal(await b.ev(`document.title`),'Notas Laudos');
    assert.match(await b.ev(`location.search`),/pagina=notas-laudos/);
    await abre('t:cr-isq');await ate(`!!document.querySelector('[data-k="n:microangio"]')`,'alteração');
    await abre('n:microangio');await ate(`document.querySelectorAll('[data-k="n:microangio"] .nl-ex').length===2`,'dois grupos');
    assert.match(await txt('[data-k="n:microangio"]'),/\+9 parecidos/);
    // achado -> conclusão -> imagens
    // aberto por padrão: o achado já mostra a conclusão; fechar à mão é lembrado e vence o padrão
    await ate(`!!document.querySelector('.nl-ex .nl-conc')`,'conclusão dentro do achado (aberto por padrão)');
    await b.ev(`document.querySelector('[data-k="n:microangio"] .nl-ex .nl-seta').click()`);
    await ate(`document.querySelector('[data-k="n:microangio"] .nl-ex .nl-seta').getAttribute('aria-expanded')==='false'`,'fechado à mão');
    assert.ok(Object.values(await b.ev(`JSON.parse(localStorage.getItem('app.nlManual'))`)).includes(false),'fechado guardado');
    await b.ev(`document.querySelector('[data-k="n:microangio"] .nl-ex .nl-seta').click()`);
    await ate(`!!document.querySelector('.nl-ex .nl-conc')`,'reaberto à mão');
    assert.equal(await b.ev(`document.querySelectorAll('.nl-fig').length`),0);
    await b.ev(`document.querySelector('.nl-ex .nl-conc').click()`);
    await ate(`document.querySelectorAll('.nl-fig img').length===2`,'imagens só ao abrir');
    await foto('nl-pc-claro');
    await clica('.nl-fig [data-a=marcar]');await ate(`!!document.querySelector('.nl-mk[aria-pressed=true]')`,'marcar');
    await b.ev(`document.querySelector('.nl-fig img').click()`);await ate(`document.querySelector('#bl_visor').classList.contains('aberto')`,'visor');await clica('#bl_vFechar');
    await clica('.nl-ex [data-a=laudo]');await ate(`!document.querySelector('#nl_laudo').hidden`,'laudo');
    assert.match(await txt('#nl_laudo'),/Conclusão:/);await ate(`document.querySelectorAll('#nl_laudo .nl-fig img').length===2`,'imagens no fim do laudo');await foto('nl-laudo');
    // clicar fora só fecha: o toggle embaixo do clique não muda
    const antes=await b.ev(`document.querySelectorAll('#nl_lista [aria-expanded=true]').length`);await clica('[data-k="t:cr-isq"]>.nl-cab>.nl-seta');
    assert.equal(await b.ev(`document.querySelector('#nl_laudo').hidden`),true);assert.equal(await b.ev(`document.querySelectorAll('#nl_lista [aria-expanded=true]').length`),antes);
    // jeitos de descrever, por médico
    await clica('[data-a=jeitos][data-no=microangio]');await ate(`document.querySelectorAll('.nl-jeitos section').length===2`,'jeitos');await foto('nl-jeitos');await clica('[data-a=jeitos][data-no=microangio]');
    // outra página e busca
    await clica('[data-aba=cp]');await ate(`!!document.querySelector('[data-k="t:cp-sei"]')`,'cabeça e pescoço');
    await b.ev(`(()=>{const i=document.querySelector('#nl_q');i.value='necrotico';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await ate(`document.querySelectorAll('.nl-no').length===1&&!!document.querySelector('.nl-no .nl-ex')`,'busca');
    await b.ev(`(()=>{const i=document.querySelector('#nl_q');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}))})()`);await espera(350);
    // a classificar: mover, desfazer, mover de novo; lote
    await clica('[data-aba=fila]');await ate(`document.querySelectorAll('.nl-fi').length===1`,'fila');await foto('nl-fila');
    const move=async()=>{await clica('.nl-fi [data-a=mover]');await b.ev(`(()=>{const i=document.querySelector('#nl_dlg input');i.value='colesteatoma';i.dispatchEvent(new Event('input'))})()`);await clica('#nl_dlg [data-id=colesteatoma]');await ate(`!document.querySelector('.nl-fi')`,'movido')};
    await move();await clica('#nl_toast button');await ate(`document.querySelectorAll('.nl-fi').length===1`,'desfeito');await move();
    await ate(`!!window.GL.edicoes&&JSON.parse(GL.edicoes).decisoes&&Object.values(JSON.parse(GL.edicoes).decisoes).some(x=>x.id==='colesteatoma')`,'edição gravada');
    assert.ok(!/91000\d\d/.test(await b.ev(`GL.edicoes`)),'acesso no repositório');
    await clica('[data-a=lote]');await ate(`!!window.GL.lote`,'lote');assert.ok(!/91000\d\d|Teste/.test(await b.ev(`GL.lote`)));
    const n=await b.ev(`JSON.parse(GL.lote).laudos.length`);assert.equal(n,7);
    // recarregar: edição e toggles continuam; Banco de Laudos segue abrindo
    await clica('[data-aba=cp]');await ate(`!!document.querySelector('[data-k="t:cp-tem"]')`,'movido aparece no tema');
    await b.ev(`ntLaudosAbre()`);await ate(`document.querySelectorAll('.bl-area').length===2&&!document.querySelector('.nl')`,'banco');
    await b.ev(`ntLaudosAbre(true)`);await ate(`!!document.querySelector('[data-k="t:cp-tem"]')`,'volta');
    await clica('[data-aba=cr]');await ate(`!!document.querySelector('[data-k="n:microangio"] .nl-ex')`,'toggle lembrado');
    await b.ev(`document.documentElement.dataset.theme='dark'`);await espera(250);await foto('nl-pc-escuro');
    // desempenho com banco grande
    await b.ev(semear(3000));const t=Date.now();await b.ev(`ntLaudosAbre(true)`);await ate(`/\\b2[67]\\d\\d exames/.test(document.querySelector('#nl_info').innerText)`,'3000 laudos');console.log('3000 laudos (ms):',Date.now()-t);
    await b.ev(`document.documentElement.dataset.theme='light'`);await b.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await espera(300);await b.ev(`ntLaudosAbre(true)`);await ate(`!!document.querySelector('[data-k="n:microangio"] .nl-ex')`,'celular');await espera(200);await foto('nl-celular');
    assert.ok(await b.ev(`document.documentElement.scrollWidth<=innerWidth+1`),'vaza na largura do celular');
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});

// Edição como as páginas das Notas: clicar e segurar na fileira edita; menu "⋯", arrastar pela alça, escondidos e modelos
test('Notas Laudos editável: segurar para editar (mouse e toque), Tab, Ctrl+Z, mover, criar, modelo, esconder e persistência',{timeout:150000},async()=>{
  const b=await iniciar({porta:8801,largura:1280,altura:900});
  const D=process.env.PRINTS,foto=async n=>{if(!D)return;const r=await b.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(D,n+'.png'),Buffer.from(r.data,'base64'))};
  const J=JSON.stringify;
  const ate=async(e,o)=>{for(let i=0;i<100;i++){if(await b.ev(e).catch(()=>false))return;await espera(60)}assert.fail(o+' '+JSON.stringify(b.erros||[])+' '+await b.ev(`document.querySelector('#nt_raiz')?.innerText.slice(0,300)`))};
  const clica=s=>b.ev(`(()=>{const e=document.querySelector(${J(s)});if(!e)throw Error('sem '+${J(s)});e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));e.click()})()`);
  const item=t=>b.ev(`(()=>{const e=[...document.querySelectorAll('#nl_menu button')].find(x=>x.innerText.startsWith(${J(t)}));if(!e)throw Error('sem item '+${J(t)});e.click()})()`);
  const envia=(sel,v)=>b.ev(`(()=>{const i=document.querySelector(${J(sel)});i.value=${J(v)};i.dispatchEvent(new Event('input',{bubbles:true}));i.form.requestSubmit()})()`);
  const tit=id=>`.nl-cab[data-no=${id}]>.nl-tit`;
  const abertoDe=id=>b.ev(`document.querySelector('.nl-cab[data-no=${id}]>.nl-seta').getAttribute('aria-expanded')`);
  // clicar e segurar com o mouse de verdade (CDP) e com toque (pointer events de toque)
  const segura=async sel=>{const p=await b.ev(`(()=>{const e=document.querySelector(${J(sel)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+6,y:r.top+r.height/2}})()`);
    await b.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});await b.call('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1});await espera(420);await b.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button:'left',clickCount:1});await espera(450)};
  const toque=sel=>b.ev(`(async()=>{const e=document.querySelector(${J(sel)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),o={bubbles:true,cancelable:true,pointerType:'touch',isPrimary:true,button:0,clientX:r.left+6,clientY:r.top+r.height/2};
    e.dispatchEvent(new PointerEvent('pointerdown',o));await new Promise(k=>setTimeout(k,420));e.dispatchEvent(new PointerEvent('pointerup',o));e.dispatchEvent(new MouseEvent('click',o));await new Promise(k=>setTimeout(k,450))})()`);
  const tecla=(k,o={})=>b.ev(`document.querySelector('.nl-ed-in').dispatchEvent(new KeyboardEvent('keydown',{key:${J(k)},bubbles:true,cancelable:true,...${J(o)}}))`);
  const digita=v=>b.ev(`document.querySelector('.nl-ed-in').value=${J(v)}`);
  const nome=id=>b.ev(`document.querySelector('.nl-cab[data-no=${id}]>.nl-tit').innerText`);
  try{
    await b.abre('notas');
    await b.ev(`(()=>{const e=document.createElement('style');e.textContent=${J(fs.readFileSync(path.join(__dirname,'..','build','laudos.css'),'utf8'))};document.head.appendChild(e)})()`);
    await b.ev(semear(80));
    await b.ev(`(()=>{window.GL={};BCBR.glossario={ler:async n=>GL[n]?JSON.parse(GL[n]):null,gravar:async(n,d,j)=>{const x=j&&GL[n]?j(d,JSON.parse(GL[n])):d;GL[n]=JSON.stringify(x);return x}}})()`);
    await b.ev(`ntLaudosAbre(true)`);
    await ate(`!!document.querySelector('[data-k="t:cr-isq"]')`,'temas');
    assert.equal(await b.ev(`!!document.querySelector('[data-a=modo],[data-a=editar],.nl-cols')`),false,'sem modo Colunas nem botão Editar');
    await clica('[data-k="t:cr-isq"]>.nl-cab>.nl-seta');await clica('[data-k="n:microangio"]>.nl-cab>.nl-seta');
    await ate(`!!document.querySelector('[data-k="n:microangio"] .nl-ex .nl-conc')`,'exemplo');
    assert.equal(await b.ev(`document.querySelectorAll('#nl_lista [contenteditable],#nl_lista textarea,#nl_lista input,.nl-ex [draggable=true]').length`),0,'laudo não editável');
    // clique simples só abre/fecha o toggle
    const a0=await abertoDe('microangio');await b.ev(`document.querySelector('.nl-cab[data-no=microangio]>.nl-seta').click()`);assert.notEqual(await abertoDe('microangio'),a0);await b.ev(`document.querySelector('.nl-cab[data-no=microangio]>.nl-seta').click()`);
    // segurar com o mouse: edição inline; soltar não muda o toggle; Enter confirma
    const antes=await abertoDe('microangio');
    await segura(tit('microangio'));await ate(`!!document.querySelector('.nl-ed-in')`,'edição inline (mouse)');
    assert.equal(await abertoDe('microangio'),antes,'segurar não abre nem fecha');
    await digita('Microangiopatia crônica');await tecla('Enter');
    await ate(`/Microangiopatia crônica/.test(document.querySelector('.nl-cab[data-no=microangio]>.nl-tit').innerText)&&!document.querySelector('.nl-ed-in')`,'renomeado');
    await ate(`!!window.GL.edicoes&&JSON.parse(GL.edicoes).nomes.microangio?.nome==='Microangiopatia crônica'`,'nome gravado');
    // Esc cancela
    await segura(tit('microangio'));await ate(`!!document.querySelector('.nl-ed-in')`,'edição de novo');await digita('Outra coisa');await tecla('Escape');
    await ate(`!document.querySelector('.nl-ed-in')`,'Esc fecha');assert.match(await nome('microangio'),/Microangiopatia crônica/);
    // Ctrl+Z (sem texto mexido) desfaz a última edição: volta ao nome do mapa
    await segura(tit('microangio'));await ate(`!!document.querySelector('.nl-ed-in')`,'edição para desfazer');await tecla('z',{ctrlKey:true});
    await ate(`!/crônica/.test(document.querySelector('.nl-cab[data-no=microangio]>.nl-tit').innerText)`,'Ctrl+Z desfez o nome');
    // toque: segurar mostra a alça "⋯" e abre a edição
    await toque(tit('microangio'));await ate(`!!document.querySelector('.nl-ed-in')&&document.querySelector('.nl-cab[data-no=microangio]').classList.contains('nl-seg')`,'edição por toque');
    await tecla('Escape');await ate(`!document.querySelector('.nl-ed-in')`,'Esc');
    // criar subtema e mover a alteração para ele
    await clica('[data-a=menuNo][data-no=cr-isq]');await item('Novo subtema');await envia('#nl_dlg input','Meu subtema');
    await ate(`[...document.querySelectorAll('.nl-t')].some(e=>/Meu subtema/.test(e.querySelector('.nl-cab').innerText))`,'subtema criado');
    await clica('[data-a=menuNo][data-no=microangio]');await item('Mover para');await b.ev(`(()=>{const i=document.querySelector('#nl_dlg input');i.value='meu subtema';i.dispatchEvent(new Event('input'))})()`);
    await clica('#nl_dlg [data-id^="u-"]');
    await ate(`!!document.querySelector('[data-k*=":u-"] [data-k="n:microangio"]')`,'alteração dentro do subtema');
    // Shift+Tab sai um nível, Tab entra no irmão de cima, Ctrl+Z desfaz
    const fora_=`!!document.querySelector('[data-k="t:cr-isq"]>.nl-c>[data-k="n:microangio"]')`;
    await segura(tit('microangio'));await ate(`!!document.querySelector('.nl-ed-in')`,'edição para Tab');
    await tecla('Tab',{shiftKey:true});await ate(fora_+`&&!!document.querySelector('.nl-ed-in')`,'Shift+Tab saiu e segue editando');
    await tecla('Tab');await ate(`!!document.querySelector('[data-k*=":u-"] [data-k="n:microangio"]')&&!!document.querySelector('.nl-ed-in')`,'Tab entrou no de cima');
    await tecla('Tab',{shiftKey:true});await ate(fora_,'saiu de novo');
    await tecla('z',{ctrlKey:true});await ate(`!!document.querySelector('[data-k*=":u-"] [data-k="n:microangio"]')`,'Ctrl+Z voltou para dentro');
    // modelo: criado pelo menu; segurar no modelo reabre para editar
    await clica('[data-a=menuNo][data-no=microangio]');await item('Editar modelo');
    await b.ev(`(()=>{const f=document.querySelector('#nl_dlg form');f.a.value='Hipersinal em T2/FLAIR da substância branca.';f.c.value='Microangiopatia.';f.requestSubmit()})()`);
    await ate(`/Hipersinal em T2/.test(document.querySelector('[data-k="n:microangio"] .nl-modelo')?.innerText||'')`,'modelo criado');
    await segura('[data-k="n:microangio"] .nl-modelo>b');await ate(`document.querySelector('#nl_dlg').open&&document.querySelector('#nl_dlg textarea').value.startsWith('Hipersinal')`,'segurar no modelo abre a edição');
    await b.ev(`(()=>{const f=document.querySelector('#nl_dlg form');f.a.value='Hipersinal em T2/FLAIR, sem restrição à difusão.';f.requestSubmit()})()`);
    await ate(`/sem restrição/.test(document.querySelector('[data-k="n:microangio"] .nl-modelo')?.innerText||'')`,'modelo editado');
    await foto('r2-editar-pc');
    await ate(`(()=>{const e=window.GL.edicoes&&JSON.parse(GL.edicoes);return !!e&&Object.keys(e.criados||{}).length===1&&e.estrutura?.microangio?.pai?.startsWith('u-')&&/sem restrição/.test(e.modelos?.microangio?.achado)})()`,'estrutura e modelo gravados');
    assert.ok(!/91000\d\d/.test(await b.ev(`GL.edicoes`)),'acesso no repositório');
    // recarregar: tudo continua; laudo novo entra e a edição segue valendo
    await b.ev(`ntLaudosAbre()`);await ate(`!document.querySelector('.nl')`,'saiu');
    await b.ev(`(async()=>{const db=await import('./laudos/lib/db.js');const pars=['TC DE CRÂNIO','Achados:','Áreas de hipodensidade na substância branca periventricular, inespecíficas.','Conclusão:','Microangiopatia.'].map(t=>[{t}]);await db.salvar([{acc:'9199999',pid:'x',origem:'ecomax',data:'2026-02-01',titulo:'TC DE CRÂNIO',mod:'CT',medico:'Ana Teste',pars,texto:pars.map(p=>p[0].t).join('\\n'),conclusao:'Microangiopatia.',etiquetas:[],mudadoEm:5,nImagens:0,imgsLocais:0}])})()`);
    await b.ev(`ntLaudosAbre(true)`);
    await ate(`!!document.querySelector('[data-k*=":u-"] [data-k="n:microangio"] .nl-modelo')`,'movido e modelo persistem');
    await ate(`/71 exames/.test(document.querySelector('#nl_info').innerText)`,'laudo novo contado');
    // esconder e reexibir pela seção "Escondidos"
    await clica('[data-a=menuNo][data-no=microangio]');await item('Esconder');await ate(`!document.querySelector('[data-k="n:microangio"]')&&/Escondidos \\(1\\)/.test(document.querySelector('#nl_lista').innerText)`,'escondido');
    await clica('[data-k="esc"]>.nl-cab>.nl-seta');await ate(`!!document.querySelector('[data-a=reexibir][data-no=microangio]')`,'seção aberta');
    await clica('[data-a=reexibir][data-no=microangio]');await ate(`!!document.querySelector('[data-k="n:microangio"]')&&!/Escondidos/.test(document.querySelector('#nl_lista').innerText)`,'reexibido');
    // celular: alça só depois de segurar, sem vazar na largura
    await b.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await espera(300);await b.ev(`ntLaudosAbre(true)`);
    await ate(`!!document.querySelector('.nl-cab[data-no=cr-isq]')`,'celular');
    await toque('.nl-cab[data-no=cr-isq]>.nl-tit');await ate(`!!document.querySelector('.nl-ed-in')`,'toque no celular');await espera(200);await foto('r2-editar-celular');
    await tecla('Escape');
    assert.ok(await b.ev(`document.documentElement.scrollWidth<=innerWidth+1`),'vaza na largura do celular');
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});
