// Radio 1.79.0: sync enxuto (cota do GitHub) e imagens fora da API REST. Rede mockada, contando chamadas por endpoint.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path0=require('node:path');
const {github,armazenamento,page,setup}=require('./sync-notas.test.js');
const caminho=id=>'notas/paginas/'+id+'.json';
const porMetodo=g=>g.calls.map(c=>c.method+' '+c.path+(c.opt.accept==='raw'?' (raw)':''));
function idb(){const m=new Map();return {m,get:async k=>m.has(k)?JSON.parse(JSON.stringify(m.get(k))):undefined,set:async(k,v)=>{if(v===null)m.delete(k);else m.set(k,JSON.parse(JSON.stringify(v)))}}}

test('1.79: salvar página já aberta = exatamente 2 chamadas (PUT página + PUT índice), sem GET de conferência',async()=>{
  const a=setup();a.g.seed('notas/indice.json',[]);await a.s.listarPaginas();
  a.s.salvarPagina(page('p','v1'));await a.s.enviar();          // cria (inclui o GET 404 de existência)
  await a.s.abrirPagina('p');a.g.calls.length=0;
  a.s.salvarPagina(page('p','v2'));assert.equal(await a.s.enviar(),true);
  assert.deepEqual(porMetodo(a.g),['PUT notas/paginas/p.json','PUT notas/indice.json']);
  a.g.calls.length=0;a.s.salvarPagina(page('p','v3'));await a.s.enviar();assert.equal(a.g.calls.length,2,'sequência seguinte também 2');
});
test('1.79: abrir página com sha igual ao do índice = 0 chamadas (cache); sha novo = 1 GET raw, sem git/blobs',async()=>{
  const g=github(),cache=idb(),p=page('p','conteúdo'),sha=g.seed(caminho('p'),p);
  g.seed('notas/indice.json',[{id:'p',titulo:'p',sha,atualizado:p.atualizado}]);
  const a=setup(g,armazenamento(),{cache});await a.s.listarPaginas();g.calls.length=0;
  assert.deepEqual((await a.s.abrirPagina('p')).doc,p.doc);assert.deepEqual(porMetodo(g),['GET notas/paginas/p.json (raw)']);
  // outro "aparelho/sessão" com o cache já preenchido: nenhuma chamada
  const b=setup(g,armazenamento(),{cache});await b.s.listarPaginas();g.calls.length=0;
  assert.deepEqual((await b.s.abrirPagina('p')).doc,p.doc);assert.equal(g.calls.length,0);
  // índice com sha mais novo: lê de novo (1 chamada raw)
  const p2=page('p','remoto novo','2026-11-12T10:00:00Z'),sha2=g.seed(caminho('p'),p2);g.seed('notas/indice.json',[{id:'p',titulo:'p',sha:sha2,atualizado:p2.atualizado}]);
  await b.s.listarPaginas();g.calls.length=0;assert.deepEqual((await b.s.abrirPagina('p')).doc,p2.doc);assert.deepEqual(porMetodo(g),['GET notas/paginas/p.json (raw)']);
  assert.equal(g.calls.some(c=>c.method==='PUT'),false,'quem só lê não regrava o índice');
});
test('1.79: página >1 MB lê por raw (1 chamada), sem base64 nem git/blobs',async()=>{
  const g=github(),p=page('grande','x'.repeat(1.2*1024*1024)),sha=g.seed(caminho('grande'),p);g.seed('notas/indice.json',[{id:'grande',sha}]);
  const a=setup(g);await a.s.listarPaginas();g.calls.length=0;await a.s.abrirPagina('grande');
  assert.deepEqual(porMetodo(g),['GET notas/paginas/grande.json (raw)']);assert.ok(!g.calls.some(c=>/git\/blobs/.test(c.url)));
});
test('1.79: índice gravado sem o mapa pesado de imagens (origem) — migração ao gravar; a página guarda a origem completa',async()=>{
  const a=setup(),imagens={};for(let i=0;i<200;i++)imagens['h'+i]='./img/a'+i+'.jpg';
  a.g.seed('notas/indice.json',[{id:'velha',titulo:'velha',sha:'x',origem:{tipo:'notion-zip',notionId:'n1',titulo:'velha',imagens}}]);
  const p=page('nova');p.origem={tipo:'notion-zip',notionId:'n2',titulo:'nova',imagens};a.s.salvarPagina(p);await a.s.enviar();
  const ind=a.g.files.get('notas/indice.json').d;
  for(const e of ind)assert.equal(e.origem?.imagens,undefined,'sem origem.imagens: '+e.id);
  assert.equal(ind.find(e=>e.id==='velha').origem.notionId,'n1','vínculo do importador (tipo/notionId/titulo) preservado');
  assert.ok(JSON.stringify(ind).length<2000);assert.deepEqual(a.g.files.get(caminho('nova')).d.origem.imagens,imagens);
  assert.equal(a.s.estado().paginas.find(e=>e.id==='nova').origem.imagens['h5'],'./img/a5.jpg','abertas mantêm a origem completa para o importador');
});
test('1.79: página grande (>300 KB) espera ociosidade; fila grande não vai inteira ao localStorage; abrir outra página envia',async()=>{
  const cache=idb(),a=setup(undefined,armazenamento(),{cache,atraso:10,atrasoGrande:100000});
  a.s.salvarPagina(page('g','x'.repeat(400*1024)));
  const k=[...a.storage.m.keys()].find(k=>k.startsWith('bcbr_paginas_pendentes_v2:'));assert.ok(!JSON.parse(a.storage.m.get(k)).marcador,'até 1,5 MB a fila fica inteira também no localStorage');
  const gg=page('gg','x'.repeat(1600*1024));a.s.salvarPagina(gg);const k2=[...a.storage.m.keys()].find(k=>k.endsWith(':gg'));assert.ok(!k2||a.storage.m.get(k2).length<500,'acima de 1,5 MB só marcador');await new Promise(r=>setTimeout(r,60));assert.equal(a.g.calls.length,0,'ainda esperando ociosidade');
  a.s.salvarPagina(page('q','pequena'));a.g.seed(caminho('outra'),page('outra'));a.g.seed('notas/indice.json',[{id:'outra',sha:a.g.files.get(caminho('outra')).sha}]);
  await a.s.listarPaginas();await a.s.abrirPagina('outra');await a.s.enviar();   // abrir outra página descarrega a grande
  assert.ok(a.g.files.has(caminho('g'))&&a.g.files.has(caminho('q'))&&a.g.files.has(caminho('gg')));assert.equal([...a.storage.m.keys()].filter(k=>k.startsWith('bcbr_paginas_pendentes_v2:')).length,0);
});
test('1.79: marcador no localStorage + IndexedDB perdido recarrega a página grande da fila (reload)',async()=>{
  const cache=idb(),st=armazenamento(),g=github(),a=setup(g,st,{cache,atraso:100000,atrasoGrande:100000});
  a.s.salvarPagina(page('g','y'.repeat(100*1024)));await new Promise(r=>setTimeout(r,20));
  const b=setup(g,st,{cache,atraso:100000});await b.s.pronto;assert.equal(b.s.estado().pendentes,1);assert.equal(await b.s.enviar(),true);assert.ok(g.files.has(caminho('g')));
});

// ---- sw.js: imagens fora da API REST ----
function carregaSW({cacheInicial={},local=false,rawStatus=200}={}){
  const store=new Map(Object.entries(cacheInicial)),log=[],handlers={};
  const cacheObj={match:async k=>{const r=store.get(typeof k==='string'?k:new URL(k.url||k).pathname.replace(/^\/repo/,'.'));return r?r.clone():undefined},put:async(k,r)=>{store.set(typeof k==='string'?k:k.url,r.clone())}};
  const ctx={URL,Response,Request,AbortSignal,console,setTimeout,Promise,encodeURIComponent,decodeURIComponent,Date,Math,Set,Array,String,Number,Object,
    location:{origin:'https://app'},self:null,
    caches:{open:async()=>cacheObj,keys:async()=>[],match:async()=>undefined,delete:async()=>true},
    fetch:async(u,o)=>{u=String(u);log.push(u);
      if(u.startsWith('http://127.0.0.1')){if(!local)throw new TypeError('recusado');if(u.endsWith('/saude'))return new Response('ok');return new Response(new Blob([new Uint8Array([1,2,3])],{type:'image/png'}),{status:200})}
      if(u.startsWith('https://raw.githubusercontent.com'))return rawStatus===200?new Response(new Blob([new Uint8Array([4,5,6])],{type:'image/png'}),{status:200}):new Response('',{status:rawStatus});
      if(u.startsWith('https://api.github.com'))return new Response(new Blob([new Uint8Array([7,8,9])],{type:'image/png'}),{status:200});
      return new Response('',{status:404})}};
  ctx.self={addEventListener:(t,f)=>{handlers[t]=f},clients:{claim(){},matchAll:async()=>[]},skipWaiting(){}};ctx.self.location=ctx.location;
  vm.createContext(ctx);vm.runInContext(fs.readFileSync(path0.join(__dirname,'..','sw.js'),'utf8'),ctx);
  // token no cache de config
  const orig=ctx.caches.open;ctx.caches.open=async n=>n==='bcbr-cfg'?{match:async()=>new Response('TOKEN-FICTICIO')}:orig(n);
  const pede=async nome=>{let p;await handlers.fetch({request:{url:'https://app/img/'+nome,method:'GET',mode:'no-cors'},respondWith:x=>{p=x},waitUntil(){}});return p};
  return {pede,log,store};
}
const externas=log=>log.filter(u=>!u.endsWith('/saude'));
test('1.79 SW: imagem já no cache = 0 chamadas de rede (1 só match canônico NFC)',async()=>{
  const nome='Imagem çã.png',w=carregaSW({cacheInicial:{['./img/'+encodeURIComponent(nome.normalize('NFC'))]:new Response(new Blob([new Uint8Array([1])],{type:'image/png'}))}});
  const r=await w.pede(encodeURIComponent(nome.normalize('NFD')));assert.equal(r.status,200);assert.equal(w.log.length,0);
});
test('1.79 SW: imagem ausente com servidor local não toca raw nem API; guarda no cache',async()=>{
  const w=carregaSW({local:true}),r=await w.pede('a.png');assert.equal(r.status,200);
  assert.deepEqual(externas(w.log),['http://127.0.0.1:8765/imagens/a.png']);assert.ok(w.store.has('./img/a.png'));
  await w.pede('a.png');assert.equal(externas(w.log).length,1,'2ª vez: cache');
});
test('1.79 SW: sem servidor local usa raw.githubusercontent (não a API); API só como último recurso',async()=>{
  const w=carregaSW({local:false}),r=await w.pede('b.png');assert.equal(r.status,200);
  assert.deepEqual(externas(w.log),['https://raw.githubusercontent.com/arturaragao/banco-cbr-app/main/imagens/b.png']);
  const w2=carregaSW({local:false,rawStatus:404}),r2=await w2.pede('c.png');assert.equal(r2.status,200);
  assert.ok(externas(w2.log).some(u=>u.startsWith('https://api.github.com')),'raw 404 → API como último recurso');
});
test('1.79: patch de metadados (renomear/ocultar pela lateral) não apaga origem.imagens da página',async()=>{
  const a=setup(),imagens={h1:'./img/a1.jpg'};a.g.seed('notas/indice.json',[]);await a.s.listarPaginas();
  const p=page('q');p.origem={tipo:'notion-zip',notionId:'n3',titulo:'q',importadoEm:'2026-12-01',imagens};a.s.salvarPagina(p);await a.s.enviar();
  const meta=a.s.estado().paginas.find(x=>x.id==='q'),patch={...meta,titulo:'novo'};delete patch.doc;
  a.s.salvarPagina(patch);await a.s.enviar();
  const pg=a.g.files.get('notas/paginas/q.json').d;
  assert.equal(pg.titulo,'novo');assert.deepEqual(pg.origem.imagens,imagens);assert.equal(pg.origem.importadoEm,'2026-12-01');
});
