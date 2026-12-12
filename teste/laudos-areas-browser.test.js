// Banco de Laudos (1.95): áreas Neuro / Cabeça e Pescoço, células, filtros e navegação, no Chrome headless com laudos INVENTADOS.
// PRINTS=<pasta> grava as telas (claro/escuro, PC/celular).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {iniciar,espera}=require('./chrome-util.js');
const semear=`(async()=>{
  const db=await import('./laudos/lib/db.js');
  const EX=[['TC DE CRÂNIO','CT',9],['RM DE CRÂNIO','MR',8],['ANGIO-RM DE CRÂNIO','MR',3],['RM DE HIPÓFISE','MR',2],['TC COLUNA LOMBAR','CT',3],['RM DA COLUNA CERVICAL','MR',4],['RM DA COLUNA LOMBAR','MR',5],
    ['TC DOS SEIOS DA FACE','CT',6],['TC DE FACE','CT',2],['TC DE MASTOIDES','CT',3],['TC DO PESCOÇO','CT',4],['RM DE ÓRBITAS','MR',1],['ANGIO-TC DE CARÓTIDAS E VERTEBRAIS','CT',2],['TC DE TÓRAX','CT',9],['TC DE ABDOME TOTAL','CT',8],['RM DO JOELHO','MR',6],['US DE TIREOIDE','US',1]];
  const saco=EX.flatMap(e=>Array(e[2]).fill(e)),C=['Sinusopatia maxilar com espessamento mucoso.','Microangiopatia, Fazekas 2.','Hematoma subdural agudo à direita.','Exame sem alterações significativas.','Protrusão discal com estenose do canal.'];
  const regs=[];const h=new Date();
  for(let i=0;i<1200;i++){const e=saco[(i*7)%saco.length],c=C[i%5],d=new Date(h-(i%400)*864e5);
    const data=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    const pars=[[{t:e[0],b:true}],[{t:'Indicação: controle.'}],[{t:'Achados:',b:true}],[{t:'Estruturas avaliadas descritas neste laudo inventado número '+i+'.'}],[{t:'Conclusão:',b:true}],[{t:c}]];
    regs.push({acc:String(9000000+i),pid:String(i),origem:i%3?'ecomax':'hsi',data,titulo:e[0],mod:e[1],medico:['Ana Teste','Beto Teste'][i%2],sexo:i%2?'F':'M',idade:i%90,pars,texto:pars.map(p=>p[0].t).join('\\n'),conclusao:c,normal:i%5===3,etiquetas:[],mudadoEm:1,nuvemEm:1,resumoVersao:999});}
  await db.salvar(regs);return regs.length})()`;
test('áreas, células, filtros e volta',{timeout:120000},async()=>{
  const b=await iniciar({porta:8795,largura:1280,altura:900});
  const P=process.env.PRINTS,foto=async n=>{if(!P)return;const r=await b.call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(P,n+'.png'),Buffer.from(r.data,'base64'))};
  const ate=async(e,o)=>{for(let i=0;i<100;i++){if(await b.ev(e).catch(()=>false))return;await espera(60)}assert.fail(o+' '+JSON.stringify(b.erros||[]))};
  const clica=s=>b.ev(`(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('sem '+${JSON.stringify(s)});e.click()})()`);
  const cel=(area,regiao,mod)=>`[data-nav*='"area":"${area}","regiao":"${regiao}","mod":"${mod}"']`;
  const txt=s=>b.ev(`document.querySelector(${JSON.stringify(s)})?.innerText||''`);
  try{
    await b.abre('notas');
    assert.equal(await b.ev(semear),1200);
    await b.ev(`ntLaudosAbre()`);
    await ate(`document.querySelectorAll('.bl-area').length===2`,'áreas não apareceram');
    assert.equal(await txt(cel('neuro','cranio','TC')+' .bl-cel-t'),'Crânio');assert.equal(await b.ev(`document.querySelectorAll('.bl-cel-t small').length`),0);
    await foto('pc-claro');
    for(const c of [['neuro','cranio','TC'],['neuro','cranio','RM'],['cp','seios','TC'],['cp','mastoides','TC'],['cp','pescoco','TC'],['cp','angio-cervical','TC'],['neuro','angio-cervical','TC'],['neuro','coluna-lombar','RM']])assert.ok(await b.ev(`!!document.querySelector(${JSON.stringify(cel(...c))})`),c.join());
    assert.equal(await b.ev(`document.querySelectorAll('[data-sec="m:TC"] .bl-cel').length`),9);      // todos os exames de TC continuam embaixo
    // célula -> cartões só daquele grupo; variantes filtram; volta
    const n=+await txt(cel('cp','seios','TC')+' .bl-cel-n');
    await clica(cel('cp','seios','TC'));await ate(`document.querySelectorAll('.bl-item').length===40`,'cartões');
    assert.match(await txt('#bl_nav'),new RegExp(n+' laudos'));assert.match(await txt('#bl_nav'),/Cabeça e Pescoço · TC/);
    await foto('pc-celula');
    await clica('[data-variante="TC FACE"]');await ate(`document.querySelector('#bl_nav .bl-nav-n').innerText!=='${n} laudos'&&!!document.querySelector('[data-variante][aria-pressed=true]')`,'variante');
    // abrir um filtro não redesenha a lista nem fecha o laudo aberto
    await clica('.bl-item .bl-cab');await ate(`!!document.querySelector('.bl-aberto:not(:empty)')`,'laudo aberto');
    await clica('#bl_bFiltros');await clica('[data-dd=achado]');
    assert.ok(await b.ev(`!!document.querySelector('.bl-aberto:not(:empty)')&&!!document.querySelector('.bl-dd.aberto')`));
    await foto('pc-filtros');
    await b.ev(`document.body.click()`);
    await clica('[data-faixa=inicio]');await ate(`document.querySelectorAll('.bl-area').length===2`,'voltar');
    assert.equal(await b.ev(`document.querySelectorAll('#bl_ativos [data-tirar]').length`),0);
    // filtros: modalidade, sexo/idade, período de hoje, limpar
    await clica('#bl_mods [data-mod=RM]');await ate(`!document.querySelector('[data-sec="m:TC"]')`,'só RM');
    await clica('[data-dd=paciente]');await b.ev(`(()=>{const s=document.querySelector('#bl_fSexo');s.value='F';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await ate(`document.querySelectorAll('#bl_ativos [data-tirar]').length===1`,'sexo');
    await clica('#bl_bLimparTudo');await ate(`!!document.querySelector('[data-sec="m:TC"]')`,'limpar');
    await b.ev(`(()=>{const s=document.querySelector('#bl_periodo');s.value='hoje';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);await espera(200);
    assert.match(await b.ev(`document.querySelector('#bl_contagem').innerText`),/^3 de 1200/);
    await clica('#bl_bLimparTudo');
    // busca: muitos resultados seguem por área; poucos já mostram os laudos
    const busca=async q=>{await b.ev(`(()=>{const i=document.querySelector('#bl_q');i.value=${JSON.stringify('%')}.replace('%',${JSON.stringify(q)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`);await espera(900)};
    await busca('sinusopatia');assert.equal(await b.ev(`document.querySelectorAll('.bl-area').length`),2);
    await busca('9000007');assert.equal(await b.ev(`document.querySelectorAll('.bl-item').length`),1);
    await busca('');
    const ms=await b.ev(`(async()=>{const m=await import('./laudos/lib/indice.js'),d=await import('./laudos/lib/db.js');const r=await d.todos();const t=performance.now();const x=m.padronizar(r.map(m.indexar));const a=performance.now();m.filtrar(x,{facetas:{}},'hematoma');return [Math.round(a-t),Math.round(performance.now()-a)]})()`);
    console.log('índice de 1200 laudos, busca (ms):',ms.join(', '));
    await b.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await b.ev(`document.documentElement.dataset.theme='dark'`);await espera(300);await foto('pc-escuro');
    await b.ev(`document.documentElement.dataset.theme='light'`);await b.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await b.ev(`localStorage.removeItem('app.blMaisFiltros')`);await b.abre('notas');await b.ev(`ntLaudosAbre()`);await ate(`document.querySelectorAll('.bl-area').length===2`,'áreas no celular');await foto('celular');
    assert.ok(await b.ev(`document.querySelector('#bl_bSync').getBoundingClientRect().height>0`),'Sincronizar some no celular');
    assert.ok(await b.ev(`document.documentElement.scrollWidth<=innerWidth+1`),'vaza na largura do celular');
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});
// Conectou uma vez = continua conectado: hora do Google vencida não vira "Conectar", o clique renova, e mês igual não baixa de novo
test('Drive: renova sozinho no clique, não baixa de novo o que não mudou e volta sem zerar',{timeout:90000},async()=>{
  const b=await iniciar({porta:8796,largura:1280,altura:900});
  const ate=async(e,o)=>{for(let i=0;i<100;i++){if(await b.ev(e).catch(()=>false))return;await espera(60)}assert.fail(o+' '+JSON.stringify(b.erros||[]))};
  const txt=s=>b.ev(`document.querySelector(${JSON.stringify(s)})?.innerText||''`);
  try{
    await b.call('Network.enable');await b.call('Network.setBlockedURLs',{urls:['*accounts.google.com*']});
    await b.abre('notas');
    await b.ev(semear);
    await b.ev(`(()=>{
      localStorage.setItem('drive.usou','true');localStorage.setItem('drive.email','"teste@exemplo.test"');localStorage.setItem('drive.pastas','{"raiz":"r","imagens":"i"}');
      localStorage.setItem('drive.token',JSON.stringify({valor:'velho',expira:1}));
      window.__t={pedidos:0,baixados:0,versao:1,falha:false};
      window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>{__t.pedidos++;setTimeout(()=>__t.falha?o.error_callback({type:'popup_closed'}):o.callback({access_token:'novo',expires_in:3600}),20)}})}}};
      const f0=window.fetch;const J=o=>new Response(JSON.stringify(o),{headers:{'content-type':'application/json'}});
      const gz=async o=>new Response(new Blob([JSON.stringify(o)]).stream().pipeThrough(new CompressionStream('gzip')));
      const reg={acc:'7777777',data:'2026-01-05',titulo:'RM DE CRÂNIO',mod:'MR',pars:[[{t:'Conclusão: cavernoma.'}]],mudadoEm:5};
      window.fetch=async(u,o={})=>{u=String(u);if(!u.includes('googleapis.com'))return f0(u,o);
        if(u.includes('/about'))return J({user:{emailAddress:'teste@exemplo.test'}});
        if((o.method||'GET')!=='GET')return J({id:'up'+Math.random(),md5Checksum:'x',version:'1'});
        if(u.includes('alt=media')){__t.baixados++;return gz([reg])}
        if(u.includes('/files?'))return J({files:decodeURIComponent(u).includes("'r' in parents")?[{id:'a',name:'laudos-2026-01.json.gz',md5Checksum:'igual',version:String(__t.versao++)}]:[]});
        return J({id:'a',md5Checksum:'igual',version:String(__t.versao++)})};
    })()`);
    await b.ev(`ntLaudosAbre()`);
    await ate(`document.querySelectorAll('.bl-area').length===2`,'áreas');
    assert.match(await txt('#bl_bSync'),/Salvo/);assert.equal(await b.ev(`__t.pedidos`),0);
    await b.ev(`document.querySelector('.bl-area').click()`);
    await ate(`document.querySelector('#bl_bSync').innerText.includes('Sincronizado')`,'renovar');
    await ate(`document.querySelector('#bl_contagem').innerText.includes('1201')`,'laudo do Drive');
    assert.deepEqual(await b.ev(`[__t.pedidos,__t.baixados]`),[1,1]);
    await ate(`(async()=>{const d=await import('./laudos/lib/db.js');return (await d.lerMeta('nuvem',{})).ultima>0})()`,'fim da 1ª sincronização');
    // sai e volta: desenha na hora, sem passar por 0 nem "carregando", e não baixa de novo
    await b.ev(`(()=>{window.__vistos=[];const o=new MutationObserver(()=>{const c=document.querySelector('#bl_contagem');if(c)__vistos.push(c.innerText)});o.observe(document.body,{subtree:true,childList:true,characterData:true})})()`);
    await b.ev(`NT.laudos=false;ntLaudosDesmonta();document.getElementById('nt_raiz').innerHTML='';ntLaudosAbre()`);
    await ate(`document.querySelectorAll('.bl-area').length===2&&__vistos.some(x=>x.includes('1201'))`,'voltar');await espera(1500);
    assert.ok(!(await b.ev(`__vistos`)).some(x=>/^0 de|de 0 /.test(x)));
    assert.equal(await b.ev(`__t.baixados`),1);assert.equal(await b.ev(`__t.pedidos`),1);
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});
// Autorização guardada no servidor: liga uma vez e não aparece mais janela
test('Drive pelo servidor: um clique liga de vez, renova sem janela e só desliga a pedido',{timeout:90000},async()=>{
  const b=await iniciar({porta:8798,largura:1280,altura:900});
  const ate=async(e,o)=>{for(let i=0;i<100;i++){if(await b.ev(e).catch(()=>false))return;await espera(60)}assert.fail(o+' '+JSON.stringify(b.erros||[]))};
  const txt=s=>b.ev(`document.querySelector(${JSON.stringify(s)})?.innerText||''`);
  try{
    await b.call('Network.enable');await b.call('Network.setBlockedURLs',{urls:['*accounts.google.com*']});
    await b.abre('notas');
    await b.ev(semear);
    await b.ev(`(()=>{
      localStorage.setItem('drive.usou','true');localStorage.setItem('drive.email','"teste@exemplo.test"');localStorage.setItem('drive.pastas','{"raiz":"r","imagens":"i"}');
      localStorage.setItem('drive.token',JSON.stringify({valor:'velho',expira:1}));
      window.__t={pedidos:0,baixados:0,versao:1,falha:false};
      window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>{__t.pedidos++;setTimeout(()=>__t.falha?o.error_callback({type:'popup_closed'}):o.callback({access_token:'novo',expires_in:3600}),20)}})}}};
      const f0=window.fetch;const J=o=>new Response(JSON.stringify(o),{headers:{'content-type':'application/json'}});
      const gz=async o=>new Response(new Blob([JSON.stringify(o)]).stream().pipeThrough(new CompressionStream('gzip')));
      const reg={acc:'7777777',data:'2026-01-05',titulo:'RM DE CRÂNIO',mod:'MR',pars:[[{t:'Conclusão: cavernoma.'}]],mudadoEm:5};
      window.fetch=async(u,o={})=>{u=String(u);if(!u.includes('googleapis.com'))return f0(u,o);
        if(u.includes('/about'))return J({user:{emailAddress:'teste@exemplo.test'}});
        if((o.method||'GET')!=='GET')return J({id:'up'+Math.random(),md5Checksum:'x',version:'1'});
        if(u.includes('alt=media')){__t.baixados++;return gz([reg])}
        if(u.includes('/files?'))return J({files:decodeURIComponent(u).includes("'r' in parents")?[{id:'a',name:'laudos-2026-01.json.gz',md5Checksum:'igual',version:String(__t.versao++)}]:[]});
        return J({id:'a',md5Checksum:'igual',version:String(__t.versao++)})};
    })()`);
    // servidor de mentira: sem autorização guardada no começo
    await b.ev(`(()=>{
      localStorage.setItem('bcbr_google_sessao',JSON.stringify({url:'https://servidor.test',sessionToken:'tutu_s1.a.b',email:'teste@exemplo.test',exp:9999999999,shared:false}));
      Object.assign(window.__t,{ligado:false,token:0,codigo:0,cai:false});
      google.accounts.oauth2.initCodeClient=o=>({requestCode:()=>{__t.codigo++;setTimeout(()=>o.callback({code:'c1',state:o.state}),20)}});
      const f1=window.fetch;window.fetch=async(u,o={})=>{u=String(u);if(!u.startsWith('https://servidor.test/drive/'))return f1(u,o);
        const R=(s,j)=>new Response(JSON.stringify(j),{status:s});
        if(__t.cai)return R(502,{codigo:'google',erro:'caiu'});
        if(u.endsWith('/conectar')){__t.code=JSON.parse(o.body).code;__t.ligado=true;return R(200,{ok:true,access_token:'s1',expires_in:3600})}
        if(u.endsWith('/desconectar')){__t.ligado=false;return R(200,{ok:true})}
        __t.token++;return __t.ligado?R(200,{ok:true,access_token:'s'+__t.token,expires_in:3600}):R(404,{codigo:'nao_conectado',erro:'x'})};
    })()`);
    const vencer=()=>b.ev(`localStorage.setItem('drive.token',JSON.stringify({valor:'velho',expira:1}))`);
    const reabrir=()=>b.ev(`NT.laudos=false;ntLaudosDesmonta();document.getElementById('nt_raiz').innerHTML='';ntLaudosAbre()`);
    await b.ev(`ntLaudosAbre()`);
    // servidor pronto e ainda sem autorização: pede um clique, e o clique em outro lugar não abre janela
    await ate(`document.querySelector('#bl_bSync')?.innerText.includes('de vez')`,'oferecer');
    await ate(`document.querySelectorAll('.bl-area').length===2`,'áreas');await b.ev(`document.querySelector('.bl-area').click()`);await espera(300);
    assert.deepEqual(await b.ev(`[__t.pedidos,__t.codigo]`),[0,0]);
    await b.ev(`document.querySelector('#bl_bSync').click()`);
    await ate(`document.querySelector('#bl_bSync').innerText.includes('Sincronizado')&&document.querySelector('#bl_contagem').innerText.includes('1201')`,'ligar');
    assert.deepEqual(await b.ev(`[__t.pedidos,__t.codigo,__t.code]`),[0,1,'c1']);
    await ate(`(async()=>{const d=await import('./laudos/lib/db.js');return (await d.lerMeta('nuvem',{})).ultima>0})()`,'1ª sincronização');
    // hora vencida e aparelho que nunca conectou: renovam pelo servidor, sem janela nenhuma
    const D=`import('./laudos/lib/drive.js?v=${(await b.ev(`fetch('./laudos/laudos-app.js').then(r=>r.text())`)).match(/drive\.js\?v=([\d.]+)/)[1]}')`;
    assert.equal(await b.ev(`(async()=>{const d=await ${D};const a=__t.token;const r=await Promise.all([d.renovarServidor(),d.renovarServidor()]);return r.every(Boolean)&&__t.token===a+1&&d.conectado()&&d.permanente()})()`),true);
    // queda do servidor não vira "desconectado"
    await b.ev(`__t.cai=true`);assert.equal(await b.ev(`(async()=>{const d=await ${D};const r=await d.renovarServidor();return !r&&d.permanente()&&!d.faltaFixar()})()`),true);
    await b.ev(`__t.cai=false`);await vencer();await reabrir();
    await ate(`document.querySelector('#bl_bSync')?.innerText.includes('Sincronizado')`,'voltar ligado');
    assert.deepEqual(await b.ev(`[__t.pedidos,__t.codigo,__t.baixados]`),[0,1,1]);
    // desligar vale e não volta sozinho
    await b.ev(`document.querySelector('#bl_oDesconectar').click()`);
    await ate(`!__t.ligado&&/Conectar/.test(document.querySelector('#bl_bSync').innerText)`,'desligar');
    const n=await b.ev(`__t.token`);await reabrir();await ate(`document.querySelector('#bl_bSync')`,'reabrir');await espera(1200);
    assert.equal(await b.ev(`__t.token`),n);assert.match(await txt('#bl_bSync'),/Conectar/);
    // clicar liga de novo, pelo servidor
    await b.ev(`document.querySelector('#bl_bSync').click()`);await ate(`__t.ligado&&document.querySelector('#bl_bSync').innerText.includes('Sincronizado')`,'religar');
    assert.deepEqual(await b.ev(`[__t.pedidos,__t.codigo]`),[0,2]);const n2=await b.ev(`__t.token`);
    // PC compartilhado: nem pergunta ao servidor
    await b.ev(`(()=>{localStorage.removeItem('drive.desligado');const s=JSON.parse(localStorage.bcbr_google_sessao);s.shared=true;localStorage.bcbr_google_sessao=JSON.stringify(s)})()`);
    assert.equal(await b.ev(`(async()=>{const d=await ${D};return await d.renovarServidor()})()`),false);assert.equal(await b.ev(`__t.token`),n2);
    assert.deepEqual(b.erros||[],[]);
  }finally{await b.fim()}
});
