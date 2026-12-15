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
    // modo Colunas: tema › alteração › exemplos, lembrado
    await clica('[data-a=modo][data-modo=colunas]');await ate(`!!document.querySelector('.nl-cols')&&document.querySelector('.nl-col3 .nl-ex')===null`,'colunas');
    assert.equal(await b.ev(`localStorage.getItem('app.nlModo')`),'"colunas"');
    await clica('.nl-col1 [data-id=cr-isq]');await ate(`!!document.querySelector('.nl-col2 [data-id=microangio]')`,'col 2');
    await clica('.nl-col2 [data-id=microangio]');await ate(`!!document.querySelector('.nl-col3 .nl-ex .nl-conc')`,'col 3 com conclusão');
    assert.ok(await b.ev(`(()=>{const l=[...document.querySelectorAll('.nl-col')].map(e=>e.getBoundingClientRect());return l.length===3&&l[0].right<=l[1].left+1&&l[1].right<=l[2].left+1&&Math.abs(l[0].top-l[2].top)<2})()`),'colunas lado a lado no PC');
    await foto('nl-colunas-pc');
    await clica('[data-a=modo][data-modo=lista]');await ate(`!document.querySelector('.nl-cols')&&!!document.querySelector('[data-k="n:microangio"]')`,'volta à lista');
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
    // Colunas no celular: uma coluna por vez, com voltar
    await clica('[data-a=modo][data-modo=colunas]');await ate(`!!document.querySelector('.nl-cols')`,'colunas no celular');
    await clica('.nl-col1 [data-id=cr-isq]');await ate(`document.querySelector('.nl-cols').dataset.etapa==='2'`,'etapa 2');await foto('nl-colunas-celular');
    await clica('.nl-col2 [data-id=microangio]');await ate(`document.querySelector('.nl-cols').dataset.etapa==='3'&&!!document.querySelector('.nl-col3 .nl-ex')`,'etapa 3');
    await clica('.nl-col3 [data-a=colVolta]');await ate(`document.querySelector('.nl-cols').dataset.etapa==='2'`,'voltar');
    assert.ok(await b.ev(`document.documentElement.scrollWidth<=innerWidth+1`),'colunas vazam no celular');
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});
