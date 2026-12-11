const {test}=require('node:test'),assert=require('node:assert/strict');
const {criarSyncNotas}=require('../build/sync-notas.js');
const cp=x=>JSON.parse(JSON.stringify(x)),erro=status=>Object.assign(Error('HTTP '+status),{status});
function armazenamento(){const m=new Map();return {m,get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
function github(){
  let n=0;const files=new Map(),hist=[],calls=[];const g={files,hist,calls,offline:false,hook:null};
  g.seed=(path,d)=>{const f={sha:'s'+(++n),d:cp(d)};files.set(path,f);hist.unshift({path,...cp(f)});return f.sha};
  g.api=async(url,opt={})=>{
    const u=new URL('https://fake'+url),method=opt.method||'GET',path=decodeURIComponent(u.pathname.split('/contents/')[1]||'');
    const c={method,path,url,opt};calls.push(c);if(g.offline)throw Error('offline');if(g.hook)await g.hook(c);
    if(u.pathname.endsWith('/commits'))return hist.filter(h=>h.path===u.searchParams.get('path')).map(h=>({sha:h.sha,commit:{message:'edição',author:{date:'2026-11-11'}}}));
    if(method==='PUT'){const b=JSON.parse(opt.body),f=files.get(path);if(b.sha!==(f?.sha))throw erro(409);const sha=g.seed(path,JSON.parse(Buffer.from(b.content,'base64').toString()));return {content:{sha}}}
    const f=u.searchParams.has('ref')?hist.find(h=>h.path===path&&h.sha===u.searchParams.get('ref')):files.get(path);
    if(!f)throw erro(404);if(opt.etag==='"'+f.sha+'"')return {naoMudou:true};
    if(opt.accept==='raw')return {text:async()=>JSON.stringify(f.d)};   // 1.79: leitura raw (sem sha nem base64)
    return {sha:f.sha,etag:'"'+f.sha+'"',content:Buffer.from(JSON.stringify(f.d)).toString('base64')};
  };return g;
}
const page=(id,text='texto',atualizado='2026-11-11T10:00:00Z')=>({id,titulo:id,pasta:'',ordem:10,atualizado,doc:{v:1,blocos:[{id:'bloco-'+id,atualizado,conteudo:{type:'paragraph',content:[{type:'text',text}]}}]}});
const path=id=>'notas/paginas/'+id+'.json';
function setup(g=github(),storage=armazenamento(),extra={}){return {g,storage,s:criarSyncNotas({api:g.api,repo:'fake/test',storage,atraso:100000,aparelhoId:'teste',...extra})}}
test('1.48 a: 300 páginas de 200 KB: abertura só índice e ETag/304; documento sob demanda',async()=>{
  const a=setup(),indice=[];for(let i=0;i<300;i++){const p=page('p'+i,'x'.repeat(200*1024));const sha=a.g.seed(path(p.id),p);indice.push({id:p.id,titulo:p.id,pasta:'',ordem:i,atualizado:p.atualizado,sha})}
  a.g.seed('notas/indice.json',indice);assert.equal((await a.s.listarPaginas()).length,300);
  assert.equal(a.g.calls.length,1);assert.equal(a.g.calls[0].path,'notas/indice.json');
  await a.s.listarPaginas();assert.ok(a.g.calls[1].opt.etag);assert.equal(a.g.calls.length,2);
  assert.equal((await a.s.abrirPagina('p299')).doc.blocos[0].conteudo.content[0].text.length,200*1024);
  await a.s.abrirPagina('p299');assert.equal(a.g.calls.length,3);
});
test('1.48 b: editar envia só página e índice; origem e outras entradas preservadas',async()=>{
  const a=setup();a.g.seed('notas/indice.json',[{id:'outra',sha:'antigo'}]);
  const p=page('p');p.origem={tipo:'notion-zip',imagens:{hash:'./img/a.jpg'}};a.s.salvarPagina(p);assert.equal(a.s.estado().pendentes,1);
  assert.equal(await a.s.enviar(),true);assert.equal(a.s.estado().pendentes,0);
  assert.deepEqual(a.g.calls.filter(c=>c.method==='PUT').map(c=>c.path),[path('p'),'notas/indice.json']);
  assert.equal(a.g.files.get('notas/indice.json').d.length,2);assert.deepEqual(a.g.files.get(path('p')).d.origem,p.origem);
  assert.equal(a.g.files.get(path('p')).d.aparelhoId,'teste');
});
test('1.48 c/d: 409 local vence sem fundir; versão concorrente aparece e pode ser restaurada',async()=>{
  const a=setup();a.s.salvarPagina(page('p','inicial'));await a.s.enviar();await a.s.abrirPagina('p');
  const remoto=page('p','outro aparelho'),sha=a.g.seed(path('p'),remoto);
  a.s.salvarPagina(page('p','local'));assert.equal(await a.s.enviar(),true);
  assert.equal(a.g.files.get(path('p')).d.doc.blocos[0].conteudo.content[0].text,'local');
  assert.ok((await a.s.versoes('p')).some(v=>v.sha===sha));
  assert.deepEqual((await a.s.versoes('p',{ref:sha})).doc,remoto.doc);
  assert.equal(await a.s.restaurar('p',sha),true);assert.deepEqual(a.g.files.get(path('p')).d.doc,remoto.doc);
  assert.notEqual(a.g.files.get(path('p')).sha,sha);
});
test('1.48: 409 do índice refaz somente entrada da página e conserva outra edição',async()=>{
  const a=setup();let disparou=false;a.g.hook=c=>{if(c.method==='PUT'&&c.path==='notas/indice.json'&&!disparou){disparou=true;a.g.seed(c.path,[{id:'nova-outro',sha:'outro'}])}};
  a.s.salvarPagina(page('p'));assert.equal(await a.s.enviar(),true);
  assert.deepEqual(a.g.files.get('notas/indice.json').d.map(p=>p.id),['nova-outro','p']);
});
test('1.48 e: migração interrompida preserva plano; retoma idempotente e só limpa após índice',async()=>{
  const a=setup(),plano={v:2,dias:{},tarefas:[{id:'t',texto:'tarefa'}],notasDoc:page('notas').doc,notasPaginas:{pastas:[{id:'f',titulo:'Laudos'}],paginas:[page('p'),page('q')]}};
  const sha=a.g.seed('semana/plano.json',plano);let falhou=false;a.g.hook=c=>{if(c.path===path('q')&&c.method==='PUT'&&!falhou){falhou=true;throw erro(503)}};
  await assert.rejects(a.s.integrarPlano(plano,sha));assert.deepEqual(a.g.files.get('semana/plano.json').d,plano);
  const putsP=a.g.hist.filter(h=>h.path===path('p')).length;a.g.hook=null;
  const r=await a.s.integrarPlano(plano,sha);assert.equal(r.d.paginasEmArquivos,2);assert.equal(r.d.notasDoc,undefined);assert.equal(r.d.notasPaginas.paginas,undefined);
  assert.deepEqual(r.d.tarefas,plano.tarefas);assert.deepEqual(r.d.notasPaginas.pastas,plano.notasPaginas.pastas);
  assert.equal(a.g.hist.filter(h=>h.path===path('p')).length,putsP);
  assert.deepEqual(a.g.files.get('notas/indice.json').d.map(p=>p.id).sort(),['notas','p','q']);
  const n=a.g.calls.length;await a.s.integrarPlano(r.d,r.sha);assert.equal(a.g.calls.length,n);
});
test('1.48 f: autocura cliente antigo só migra conteúdo mais novo',async()=>{
  const a=setup();a.s.salvarPagina(page('p','atual','2026-11-11T12:00:00Z'));await a.s.enviar();
  for(const [texto,data,esperado] of [['velho','2026-11-10','atual'],['cliente antigo editou','2026-11-12','cliente antigo editou']]){
    const d={v:2,tarefas:[],notasPaginas:{paginas:[page('p',texto,data)]}},sha=a.g.seed('semana/plano.json',d);
    await a.s.integrarPlano(d,sha);assert.equal(a.g.files.get(path('p')).d.doc.blocos[0].conteudo.content[0].text,esperado);
  }
});
test('1.48 g: quota local tenta PUT imediato; cache rejeitado não impede gravação nem emite toast',async()=>{
  const storage=armazenamento();storage.setItem=()=>{throw Object.assign(Error('quota'),{name:'QuotaExceededError'})};
  const a=setup(undefined,storage,{cache:{set(){throw Error('idb')},get:async()=>{throw Error('idb')}}});a.s.salvarPagina(page('p'));
  assert.equal(a.s.estado().volatil,true);await new Promise(r=>setTimeout(r,30));
  assert.equal(a.s.estado().pendentes,0);assert.ok(a.g.files.has(path('p')));
});
test('1.48 g: offline, reload, envia ao voltar e só então retira pendência',async()=>{
  const a=setup();a.g.offline=true;a.s.salvarPagina(page('p','offline'));assert.equal(await a.s.enviar(),false);
  const b=setup(a.g,a.storage);assert.equal(b.s.estado().pendentes,1);a.g.offline=false;
  assert.equal(await b.s.enviar(),true);assert.equal(b.s.estado().pendentes,0);assert.deepEqual(a.g.files.get(path('p')).d.doc,page('p','offline').doc);
  assert.equal([...a.storage.m.keys()].filter(k=>k.startsWith('bcbr_paginas_pendentes_v2:')).length,0);
});
test('1.48: edição durante PUT permanece na fila até sua própria confirmação',async()=>{
  const a=setup();let uma=true;a.g.hook=c=>{if(c.method==='PUT'&&c.path===path('p')&&uma){uma=false;a.s.salvarPagina(page('p','segunda'))}};
  a.s.salvarPagina(page('p','primeira'));await a.s.enviar();assert.equal(a.s.estado().pendentes,1);
  await a.s.enviar();assert.equal(a.s.estado().pendentes,0);assert.equal(a.g.files.get(path('p')).d.doc.blocos[0].conteudo.content[0].text,'segunda');
});
test('1.48: patch de título em página fechada hidrata só aquele arquivo e preserva documento',async()=>{
  const a=setup();a.g.seed(path('p'),page('p','conteúdo grande'));a.s.salvarPagina({id:'p',titulo:'Renomeada'});
  assert.equal(await a.s.enviar(),true);assert.equal(a.g.files.get(path('p')).d.titulo,'Renomeada');assert.deepEqual(a.g.files.get(path('p')).d.doc,page('p','conteúdo grande').doc);
});
test('1.48: SHA novo só baixa a página aberta; exclusão mantém versão recuperável',async()=>{
  const a=setup();a.s.salvarPagina(page('p'));await a.s.enviar();await a.s.abrirPagina('p');
  const p=page('p','remoto'),sha=a.g.seed(path('p'),p);a.g.seed('notas/indice.json',[{id:'p',sha}]);await a.s.listarPaginas();
  assert.deepEqual((await a.s.abrirPagina('p')).doc,p.doc);a.s.salvarPagina({id:'p',excluida:true});await a.s.enviar();
  assert.equal((await a.s.listarPaginas()).length,0);assert.ok((await a.s.versoes('p')).some(v=>v.sha===sha));await a.s.restaurar('p',sha);assert.equal((await a.s.listarPaginas()).length,1);
});
module.exports={github,armazenamento,page,setup};
test('1.48: fila local legada transporta páginas, Notas, cópias, frases e pastas sem apagar o legado; exclusão e ilegível ficam preservados',async()=>{
  const a=setup(),T='2026-11-10T09:00:00.000Z',em=Date.parse(T);
  a.g.seed('semana/plano.json',{v:2,tarefas:[{id:'t1'}],notasFrases:[{id:'f1',titulo:'Remota',texto:'r',atualizado:'2026-11-01T00:00:00Z'},{id:'f2',titulo:'Intacta',texto:'x',atualizado:'2026-11-01T00:00:00Z'}],notasPaginas:{v:2,pastas:[{id:'pa',titulo:'A'}]},paginasEmArquivos:2});
  const velha=page('velha','base');a.g.seed(path('velha'),velha);a.g.seed('notas/indice.json',[{id:'velha',sha:a.g.files.get(path('velha')).sha,atualizado:velha.atualizado}]);
  const base=[page('p1','antes'),velha],editada=page('p1','editada no aparelho','2026-11-09T00:00:00Z');
  const entradas={
    'bcbr_notasdoc_pendente:e1':{base,paginas:[editada],em},   // 'velha' ausente = exclusão antiga: NÃO é aplicada
    'bcbr_notasdoc_pendente:e2':{base:[],blocos:page('notas','notas locais').doc.blocos,conflitos:[{conteudo:'cópia antiga',em:T}],em:em+1},
    'bcbr_notasdoc_pendente:e3':{base:[{id:'f1',titulo:'Remota',texto:'r',atualizado:'2026-11-01T00:00:00Z'}],frases:[{id:'f1',titulo:'Local',texto:'l',atualizado:'2026-11-09T00:00:00Z'},{id:'f3',titulo:'Nova',texto:'n',atualizado:T}],em:em+2},
    'bcbr_notasdoc_pendente:e4':{base:[],pastas:[{id:'pb',titulo:'B',atualizado:T}],em:em+3},
  };
  for(const [k,v] of Object.entries(entradas))a.storage.setItem(k,JSON.stringify(v));
  a.storage.setItem('bcbr_notasdoc_pendente:ruim','{corrompido');
  const brutos=Object.fromEntries([...a.storage.m].filter(([k])=>k.startsWith('bcbr_notasdoc_pendente')));
  await a.s.receberLegado();
  assert.match(a.g.files.get(path('p1')).d.doc.blocos[0].conteudo.content[0].text,/editada no aparelho/);
  assert.equal(a.g.files.get(path('notas')).d.titulo,'Notas');
  const rec=[...a.g.files.keys()].find(k=>k.startsWith('notas/paginas/notas-recuperadas-'));assert.ok(rec,'cópias antigas viram página própria');
  assert.equal(a.g.files.get(rec).d.doc.blocos[0].conteudo.content[0].text,'cópia antiga');
  assert.deepEqual(a.g.files.get(path('velha')).d,velha,'exclusão antiga não é aplicada');
  const ind=a.g.files.get('notas/indice.json').d.map(p=>p.id).sort();assert.deepEqual(ind,['notas','p1','velha',rec.slice(14,-5)].sort());
  const plano=a.g.files.get('semana/plano.json').d;
  assert.deepEqual(plano.notasFrases.map(f=>f.id+':'+f.titulo),['f1:Local','f2:Intacta','f3:Nova'],'frase editada (mais nova) e nova entram; a outra fica');
  assert.deepEqual(plano.notasPaginas.pastas.map(p=>p.id),['pa','pb']);assert.deepEqual(plano.tarefas,[{id:'t1'}]);assert.equal(plano.paginasEmArquivos,2);
  for(const [k,v] of Object.entries(brutos))assert.equal(a.storage.getItem(k),v,'legado intacto: '+k);
  assert.deepEqual(a.s.estado().legado,['bcbr_notasdoc_pendente:ruim']);
  const puts=a.g.calls.filter(c=>c.method==='PUT').length;await a.s.receberLegado();
  assert.equal(a.g.calls.filter(c=>c.method==='PUT').length,puts,'idempotente: segunda leitura não regrava');
});
test('1.48: legado mais velho que o arquivo remoto não sobrescreve (última gravação vence)',async()=>{
  const a=setup();a.g.seed('semana/plano.json',{v:2});
  const remoto=page('p1','remoto novo','2026-11-11T12:00:00Z');a.g.seed(path('p1'),remoto);
  a.storage.setItem('bcbr_notasdoc_pendente:x',JSON.stringify({base:[],paginas:[page('p1','local velho','2026-11-01T00:00:00Z')],em:Date.parse('2026-11-01T00:00:00Z')}));
  await a.s.receberLegado();assert.deepEqual(a.g.files.get(path('p1')).d,remoto);
  assert.ok(a.g.files.get('notas/indice.json').d.some(p=>p.id==='p1'),'mas o índice ganha a entrada');
});
test('1.48/1.79: autocura do índice só para página sem entrada; abrir arquivo mais novo que a entrada NÃO regrava o índice (sem ping-pong)',async()=>{
  const a=setup(),orfa=page('orfa','sem índice'),nova=page('nova','v2','2026-11-11T12:00:00Z');
  a.g.seed(path('orfa'),orfa);const shaVelho=a.g.seed(path('nova'),page('nova','v1'));a.g.seed(path('nova'),nova);
  a.g.seed('notas/indice.json',[{id:'nova',titulo:'nova',sha:shaVelho,atualizado:'2026-11-11T10:00:00Z'}]);
  await a.s.listarPaginas();assert.deepEqual(a.s.estado().paginas.map(p=>p.id),['nova']);
  assert.equal((await a.s.abrirPagina('orfa')).doc.blocos[0].conteudo.content[0].text,'sem índice');
  const puts=a.g.calls.filter(c=>c.method==='PUT').length;
  await a.s.abrirPagina('nova');assert.equal(a.g.calls.filter(c=>c.method==='PUT').length,puts,'leitor não grava índice');
  const ind=a.g.files.get('notas/indice.json').d;
  assert.deepEqual(ind.map(p=>p.id).sort(),['nova','orfa']);assert.equal(ind.find(p=>p.id==='nova').sha,shaVelho);
});
test('1.48: pendência 1.42 já confirmada pela 1.43 (recibo legado_ok) não é reenviada',async()=>{
  const a=setup();a.g.seed('semana/plano.json',{v:2});
  const raw=JSON.stringify({base:[],blocos:page('notas','já enviado').doc.blocos,em:1});
  let h=14695981039346656037n;for(let i=0;i<raw.length;i++)h=BigInt.asUintN(64,(h^BigInt(raw.charCodeAt(i)))*1099511628211n);
  a.storage.setItem('bcbr_notasdoc_pendente',raw);a.storage.setItem('bcbr_notasdoc_pendente_v143_legado_ok',JSON.stringify([h.toString(16)]));
  await a.s.receberLegado();assert.equal(a.g.calls.filter(c=>c.method==='PUT').length,0);assert.equal(a.storage.getItem('bcbr_notasdoc_pendente'),raw);
});
// ===== 1.49.1: regressões da perda real (12/11) =====
const bloco=(id,text,atualizado='2026-11-11T09:00:00Z')=>({id,atualizado,conteudo:{type:'paragraph',content:[{type:'text',text}]}});
const vazia=atualizado=>({id:'notas',titulo:'Notas',pasta:'',ordem:0,atualizado,doc:{v:1,blocos:[{id:'bvazio',atualizado,conteudo:{type:'paragraph'}}]}});
const textos=d=>d.doc.blocos.map(b=>b.conteudo.content?.[0]?.text).filter(Boolean);
test('1.49.1 caso real: aparelho cria "notas" vazia (mais nova) e a migração depois NÃO perde o notasDoc; plano só limpa após conferir ids',async()=>{
  const a=setup(),legado={v:1,blocos:['um','dois','três','quatro','cinco'].map((t,i)=>bloco('b'+i,'texto '+t,'2026-11-11T20:00:00Z'))};
  const plano={v:2,tarefas:[{id:'t'}],notasDoc:legado},sha=a.g.seed('semana/plano.json',plano);
  // 07:06 — outro aparelho grava notas.json vazia com atualizado 10:05Z (mais novo que o legado)
  const b=setup(a.g,armazenamento(),{aparelhoId:'outro'});b.s.salvarPagina(vazia('2026-11-12T10:05:00Z'));assert.equal(await b.s.enviar(),true);
  assert.equal(textos(a.g.files.get(path('notas')).d).length,0);
  // 07:13 — migração
  const r=await a.s.integrarPlano(plano,sha);
  assert.deepEqual(textos(a.g.files.get(path('notas')).d),['texto um','texto dois','texto três','texto quatro','texto cinco']);
  assert.equal(r.d.notasDoc,undefined);assert.equal(a.g.files.get('semana/plano.json').d.notasDoc,undefined);assert.deepEqual(r.d.tarefas,[{id:'t'}]);
  // e o aparelho vazio que salvar de novo (base antiga) não apaga nada
  b.s.salvarPagina(vazia('2026-11-12T10:30:00Z'));assert.equal(await b.s.enviar(),true);
  assert.equal(textos(a.g.files.get(path('notas')).d).length,5);
});
test('1.49.1: se a página não confirma todos os blocos legados, o plano mantém o notasDoc',async()=>{
  const a=setup(),legado={v:1,blocos:[bloco('b0','importante')]},plano={v:2,notasDoc:legado},sha=a.g.seed('semana/plano.json',plano);
  a.g.hook=async c=>{if(c.method==='PUT'&&c.path===path('notas'))throw Object.assign(Error('HTTP 500'),{status:500})};
  await assert.rejects(a.s.integrarPlano(plano,sha));assert.ok(a.g.files.get('semana/plano.json').d.notasDoc,'legado preservado');
});
test('1.49.1: 409 com remoto mais rico une blocos por id (local editado + bloco só do remoto)',async()=>{
  const a=setup(),p={...page('p'),doc:{v:1,blocos:[bloco('A','original')]}};a.s.salvarPagina(p);await a.s.enviar();
  const b=setup(a.g,armazenamento(),{aparelhoId:'b'});await b.s.listarPaginas();const pb=await b.s.abrirPagina('p');
  b.s.salvarPagina({...pb,doc:{v:1,blocos:[...pb.doc.blocos,bloco('B','só no outro aparelho','2026-11-12T08:00:00Z')]}});await b.s.enviar();
  a.s.salvarPagina({...p,doc:{v:1,blocos:[bloco('A','original editado','2026-11-12T08:05:00Z')]}});assert.equal(await a.s.enviar(),true);
  assert.ok(a.g.calls.some(c=>c.method==='PUT'&&c.path===path('p'))&&a.g.calls.filter(c=>c.method==='GET'&&c.path===path('p')).length>=1);
  assert.deepEqual(textos(a.g.files.get(path('p')).d),['original editado','só no outro aparelho']);
});
test('1.49.1: página nova vazia nunca sobrescreve remoto com conteúdo',async()=>{
  const a=setup();a.g.seed(path('notas'),{...vazia('2026-11-01T00:00:00Z'),doc:{v:1,blocos:[bloco('x','conteúdo real')]}});
  a.s.salvarPagina(vazia('2026-11-12T12:00:00Z'));assert.equal(await a.s.enviar(),true);
  assert.deepEqual(textos(a.g.files.get(path('notas')).d),['conteúdo real']);
});
test('1.49.1: gravação que reduziria >50% do texto sem apagar nesta sessão guarda antes a versão remota em cópias recuperadas',async()=>{
  const g=github(),st=armazenamento();g.seed(path('p'),{...page('p'),doc:{v:1,blocos:[bloco('A','x'.repeat(1000))]}});
  const velho=setup(g,st);velho.s.salvarPagina({...page('p'),doc:{v:1,blocos:[bloco('A','curto','2026-11-12T09:00:00Z')]}});   // ficou na fila de outra sessão
  const novo=setup(g,st);assert.equal(await novo.s.enviar(),true);
  assert.deepEqual(textos(g.files.get(path('p')).d),['curto']);
  const rec=g.files.get(path('notas-recuperadas')).d;assert.ok(textos(rec).includes('x'.repeat(1000)),'versão remota guardada');
  assert.ok(g.files.get('notas/indice.json').d.some(x=>x.id==='notas-recuperadas'));
  // apagar de propósito nesta sessão não gera cópia
  const n=g.files.get(path('notas-recuperadas')).d.doc.blocos.length;const pa=await novo.s.abrirPagina('p');
  novo.s.salvarPagina({...pa,doc:{v:1,blocos:[bloco('A','',new Date().toISOString())]}});await novo.s.enviar();
  assert.equal(g.files.get(path('notas-recuperadas')).d.doc.blocos.length,n);
});
// 1.53: duplicação ao unir. Um lado moveu o bloco B para dentro de um toggle (Tab; o id de B continua no nó aninhado) e o outro ainda o tem no topo:
// a união por id somava as duas cópias. Agora a cópia de topo idêntica a um nó aninhado com o mesmo id sai; conteúdo diferente fica nos dois (nada se perde).
const par153=(id,t)=>({type:'paragraph',attrs:{id},content:[{type:'text',text:t}]});
const topo153=(id,t,at='2026-11-12T08:00:00Z')=>({id,atualizado:at,conteudo:par153(id,t)});
const tog153=(id,filhos,at)=>({id,atualizado:at,conteudo:{type:'details',attrs:{id},content:[{type:'detailsSummary',content:[{type:'text',text:'T'}]},{type:'detailsContent',content:filhos}]}});
const textosTodos=d=>{const o=[];const v=n=>{if(typeof n?.text==='string')o.push(n.text);Object.values(n||{}).forEach(x=>typeof x==='object'&&v(x))};v(d.doc);return o};
async function cenario153(localBlocos,remotoBlocos){
  const a=setup(),base=[topo153('A','a'),topo153('B','b'),tog153('T',[par153('x','dentro')],'2026-11-12T08:00:00Z')];
  a.s.salvarPagina({...page('p'),doc:{v:1,blocos:base}});await a.s.enviar();
  const o=setup(a.g,armazenamento(),{aparelhoId:'outro'});await o.s.listarPaginas();const po=await o.s.abrirPagina('p');
  o.s.salvarPagina({...po,atualizado:'2026-11-12T09:00:00Z',doc:{v:1,blocos:remotoBlocos(base)}});await o.s.enviar();
  a.s.salvarPagina({...page('p'),atualizado:'2026-11-12T09:05:00Z',doc:{v:1,blocos:localBlocos(base)}});assert.equal(await a.s.enviar(),true);
  return a.g.files.get(path('p')).d;
}
test('1.53 duplicação: B movido para dentro do toggle aqui + outro aparelho editou outro bloco (409) = B uma vez só',async()=>{
  const d=await cenario153(
    base=>[base[0],tog153('T',[par153('x','dentro'),par153('B','b')],'2026-11-12T09:05:00Z')],           // local: Tab levou B para dentro de T
    base=>[topo153('A','a editado','2026-11-12T09:00:00Z'),base[1],base[2]]);                             // remoto: editou A, B ainda no topo
  const t=textosTodos(d);assert.equal(t.filter(x=>x==='b').length,1,'B não duplicou: '+JSON.stringify(t));
  assert.ok(t.includes('a editado')&&t.includes('dentro'),'nenhum texto se perdeu');
  assert.deepEqual(d.doc.blocos.map(b=>b.id),['A','T']);
});
test('1.53 duplicação: o outro aparelho moveu B para dentro do toggle e este ainda o tem no topo',async()=>{
  const d=await cenario153(
    base=>[topo153('A','a editado aqui','2026-11-12T09:05:00Z'),base[1],base[2]],
    base=>[base[0],tog153('T',[par153('x','dentro'),par153('B','b')],'2026-11-12T09:00:00Z')]);
  const t=textosTodos(d);assert.equal(t.filter(x=>x==='b').length,1,JSON.stringify(t));assert.ok(t.includes('a editado aqui'));
});
test('1.53 duplicação: B movido aqui e EDITADO no outro aparelho: nada se perde (as duas versões ficam)',async()=>{
  const d=await cenario153(
    base=>[base[0],tog153('T',[par153('x','dentro'),par153('B','b')],'2026-11-12T09:05:00Z')],
    base=>[base[0],topo153('B','b editado remoto','2026-11-12T09:00:00Z'),base[2]]);
  const t=textosTodos(d);assert.ok(t.includes('b editado remoto')&&t.includes('b'),JSON.stringify(t));
});
test('1.53 duplicação: união repetida (várias gravações com base antiga) continua sem acumular cópias',async()=>{
  const a=setup(),base=[topo153('A','a'),topo153('B','b'),tog153('T',[par153('x','dentro')])];
  a.s.salvarPagina({...page('p'),doc:{v:1,blocos:base}});await a.s.enviar();
  const moved=[base[0],tog153('T',[par153('x','dentro'),par153('B','b')],'2026-11-12T09:05:00Z')];
  for(let i=0;i<3;i++){
    const o=setup(a.g,armazenamento(),{aparelhoId:'o'+i});await o.s.listarPaginas();const po=await o.s.abrirPagina('p');
    o.s.salvarPagina({...po,atualizado:'2026-11-12T09:0'+i+':00Z',doc:{v:1,blocos:po.doc.blocos.map(b=>b.id==='A'?topo153('A','a'+i,'2026-11-12T09:0'+i+':00Z'):b)}});await o.s.enviar();
    a.s.salvarPagina({...page('p'),atualizado:'2026-11-12T09:1'+i+':00Z',doc:{v:1,blocos:moved}});await a.s.enviar();
  }
  const t=textosTodos(a.g.files.get(path('p')).d);assert.equal(t.filter(x=>x==='b').length,1,JSON.stringify(t));
});

test('1.93.3: exclusão drenada por outra instância/após reload (sem shas em memória) não ressuscita blocos apagados',async()=>{
  const g=github(),st=armazenamento();
  const base={...page('p'),doc:{v:1,blocos:[bloco('A','fica'),bloco('B','apagar 1'),bloco('C','apagar 2')]}};
  const a=setup(g,st,{aparelhoId:'aba1'});a.s.salvarPagina(base);await a.s.enviar();await a.s.abrirPagina('p');
  a.s.salvarPagina({...base,atualizado:'2026-12-11T10:05:00Z',doc:{v:1,blocos:[bloco('A','fica')]}});
  // Simula outra aba/reload sem `shas` nem `apagou` em memória drenando a fila persistida
  const b=setup(g,st,{aparelhoId:'aba2'});
  assert.equal(await b.s.enviar(),true);
  assert.deepEqual(textos(g.files.get(path('p')).d),['fica']);
});

test('1.93.3: exclusão + conflito 409 mantém exclusão intencional e preserva edição concorrente de outro bloco',async()=>{
  const g=github();
  const base={...page('p'),doc:{v:1,blocos:[bloco('A','original A','2026-12-11T09:00:00Z'),bloco('B','apagar B','2026-12-11T09:00:00Z')]}};
  const a=setup(g,armazenamento(),{aparelhoId:'ap1'});a.s.salvarPagina(base);await a.s.enviar();await a.s.abrirPagina('p');
  const b=setup(g,armazenamento(),{aparelhoId:'ap2'});await b.s.listarPaginas();const pb=await b.s.abrirPagina('p');
  b.s.salvarPagina({...pb,atualizado:'2026-12-11T09:05:00Z',doc:{v:1,blocos:[bloco('A','editado A no ap2','2026-12-11T09:05:00Z'),pb.doc.blocos[1]]}});
  await b.s.enviar();
  a.s.salvarPagina({...base,atualizado:'2026-12-11T09:06:00Z',doc:{v:1,blocos:[base.doc.blocos[0]]}});
  assert.equal(await a.s.enviar(),true);
  assert.deepEqual(textos(g.files.get(path('p')).d),['editado A no ap2']);
});

test('1.93.3: exclusão + conflito 409 onde outro aparelho editou o MESMO bloco mais recentemente preserva a edição mais nova',async()=>{
  const g=github();
  const base={...page('p'),doc:{v:1,blocos:[bloco('A','fica','2026-12-11T09:00:00Z'),bloco('B','antigo B','2026-12-11T09:00:00Z')]}};
  const a=setup(g,armazenamento(),{aparelhoId:'ap1'});a.s.salvarPagina(base);await a.s.enviar();await a.s.abrirPagina('p');
  const b=setup(g,armazenamento(),{aparelhoId:'ap2'});await b.s.listarPaginas();const pb=await b.s.abrirPagina('p');
  b.s.salvarPagina({...pb,atualizado:'2026-12-11T09:10:00Z',doc:{v:1,blocos:[pb.doc.blocos[0],bloco('B','editado B depois','2026-12-11T09:10:00Z')]}});
  await b.s.enviar();
  a.s.salvarPagina({...base,atualizado:'2026-12-11T09:06:00Z',doc:{v:1,blocos:[base.doc.blocos[0]]}});
  assert.equal(await a.s.enviar(),true);
  assert.deepEqual(textos(g.files.get(path('p')).d),['fica','editado B depois']);
});

test('1.93.3: Ctrl+Z antes do envio (bloco apagado e restaurado na mesma fila) não é descartado em 409',async()=>{
  const g=github();
  const base={...page('p'),doc:{v:1,blocos:[bloco('A','fica','2026-12-11T09:00:00Z'),bloco('B','restaurado','2026-12-11T09:00:00Z')]}};
  const a=setup(g,armazenamento(),{aparelhoId:'ap1'});a.s.salvarPagina(base);await a.s.enviar();await a.s.abrirPagina('p');
  a.s.salvarPagina({...base,atualizado:'2026-12-11T09:05:00Z',doc:{v:1,blocos:[base.doc.blocos[0]]}});
  a.s.salvarPagina({...base,atualizado:'2026-12-11T09:06:00Z',doc:{v:1,blocos:[base.doc.blocos[0],base.doc.blocos[1]]}});
  const b=setup(g,armazenamento(),{aparelhoId:'ap2'});await b.s.listarPaginas();const pb=await b.s.abrirPagina('p');
  b.s.salvarPagina({...pb,atualizado:'2026-12-11T09:07:00Z',doc:{v:1,blocos:[bloco('A','fica editado','2026-12-11T09:07:00Z'),pb.doc.blocos[1]]}});
  await b.s.enviar();
  assert.equal(await a.s.enviar(),true);
  assert.deepEqual(textos(g.files.get(path('p')).d),['fica editado','restaurado']);
});
