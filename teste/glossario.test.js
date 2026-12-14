// Motor das Notas Laudos (laudos/lib/glossario.js), só com frases INVENTADAS.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const G=import(pathToFileURL(path.join(__dirname,'../laudos/lib/glossario.js')).href);
const P=t=>[{t}];
const laudo=(acc,achados,conc,mais={})=>({acc,titulo:'TC DE CRÂNIO',mod:'CT',medico:'Ana Teste',pars:['TC DE CRÂNIO','Achados:',...achados,'Conclusão:',...conc].map(P),...mais});
const ids=(g,nos,t)=>g.classificarFrase(nos,t).map(x=>x.id);

test('mapa: ids únicos, todo nó folha tem termos e nenhum termo pega texto vazio',async()=>{
  const g=await G,{MAPA}=await import(pathToFileURL(path.join(__dirname,'../laudos/lib/glossario-mapa.js')).href);
  const l=MAPA.split('\n').filter(x=>x.trim()).map(x=>x.trim().split(' | ')[0]);
  assert.equal(new Set(l).size,l.length);
  const nos=g.lerMapa();
  assert.equal(nos.size,l.length);
  for(const n of nos.values()){assert.ok(n.nome);assert.ok(n.filhos.length||n.re,n.id);if(n.re){n.re.lastIndex=0;assert.equal(n.re.test(''),false,n.id)}}
});
test('frases viram o nó certo; negação e normalidade não entram',async()=>{
  const g=await G,nos=g.lerMapa();
  for(const [t,id] of [['Microangiopatia, Fazekas 2.','microangio'],['Aneurisma não roto da comunicante anterior','aneurisma'],['Ausência de opacificação da carótida interna direita','oclusao-car'],
    ['Hematoma subdural agudo à direita','hsd'],['Hemorragia subaracnóidea nos sulcos frontais','hsa'],['Velamento das células mastoides','mastoido'],['Sinusopatia crônica maxilar','sinus-cronica'],['Nódulo sólido na parótida direita','nod-parot'],
    ['Cisto aracnoide na fossa média, sem realce','aracnoide'],['Sem sinais de fratura ou hemorragia, observando-se apenas sinusopatia maxilar','sinus']])assert.deepEqual(ids(g,nos,t),[id],t);
  for(const t of ['Não há isquemia aguda','Sem sinais de fratura, hematoma subdural ou hidrocefalia','Espaços subaracnóideos de amplitude normal','Ausência de aneurismas'])assert.deepEqual(ids(g,nos,t),[],t);
});
test('laudo: item duplo separa, achado certo acompanha, achado fora da conclusão entra',async()=>{
  const g=await G,nos=g.lerMapa();
  const e=g.entradasDoLaudo(nos,laudo('1',['Hipodensidade da substância branca periventricular.','Alargamento dos sulcos corticais.','Espessamento mucoso dos seios maxilares.','Não há hematoma subdural.'],['1. Microangiopatia. Redução volumétrica encefálica.','2. Sem sinais de hemorragia aguda.']));
  assert.deepEqual(e.map(x=>[x.nos[0],x.achados,x.texto]),[['microangio','Hipodensidade da substância branca periventricular.','Microangiopatia.'],['atrofia','Alargamento dos sulcos corticais.','Redução volumétrica encefálica.'],['sinus','Espessamento mucoso dos seios maxilares.','']]);
  // descrição que não cita o diagnóstico acompanha a conclusão; tabela de referência no fim não entra
  const m=g.entradasDoLaudo(nos,laudo('1',['Formação extra-axial frontal esquerda com realce homogêneo e cauda dural.'],['Meningioma da convexidade frontal esquerda.','Valores referência para análise:','Estenose > 70%: pico acima de 230 cm/s.']));
  assert.deepEqual(m.map(x=>[x.nos,x.achados.slice(0,21)]),[[['mening'],'Formação extra-axial ']]);
  assert.equal(g.laudoEntra(laudo('1',[],['x'])),true);
  assert.equal(g.laudoEntra({...laudo('1',[],['x']),titulo:'TC DE TÓRAX'}),false);
});
test('decisão dele vence a regra, vale para frase quase igual e "" tira do glossário',async()=>{
  const g=await G,nos=g.lerMapa(),r=laudo('1',['Focos de calcificação na foice.'],['Microangiopatia supratentorial moderada.']);
  const e=g.entradasDoLaudo(nos,r)[0];
  assert.equal(g.entradasDoLaudo(nos,r,{decisoes:{[e.sig]:'hidro'}})[0].nos[0],'hidro');
  assert.equal(g.entradasDoLaudo(nos,r,{decisoes:{[e.sig]:'hidro'}})[0].forca,3);
  assert.ok(!g.entradasDoLaudo(nos,r,{decisoes:{[e.sig]:''}}).some(x=>x.texto));
  assert.equal(g.entradasDoLaudo(nos,r,{parecidas:[{pal:e.pal,id:'lacunar'}]})[0].nos[0],'lacunar');
});
test('repetidos se juntam e o melhor exemplo fica à frente; fixado vence',async()=>{
  const g=await G,nos=g.lerMapa(),regs=new Map(),l=[];
  for(let i=0;i<12;i++){const r=laudo(String(i),[`Nódulo extra-axial frontal, com realce homogêneo, medindo ${i+5} mm.`],[`Meningioma frontal de ${i+5} mm.`],{nImagens:i===7?2:0});regs.set(r.acc,r);l.push(...g.entradasDoLaudo(nos,r))}
  const r=laudo('99',['Lesão calcificada aderida à foice, sem edema associado.'],['Pequeno meningioma calcificado da foice.']);regs.set('99',r);l.push(...g.entradasDoLaudo(nos,r));
  const men=l.filter(e=>e.nos.includes('mening')),a=g.agrupar(men,regs);
  assert.equal(a.principais.length,2);assert.equal(a.principais[0].melhor.acc,'7');assert.equal(a.principais[0].outros.length,11);
  men.find(e=>e.acc==='3').fixo=true;
  assert.equal(g.agrupar(men,regs).principais[0].melhor.acc,'3');
});
test('lote: só frase alterada, sem acesso, data nem nome; modelo só para o que repete',async()=>{
  const g=await G,nos=g.lerMapa(),regs=new Map(),l=[];
  const põe=r=>{regs.set(r.acc,r);l.push(...g.entradasDoLaudo(nos,r))};
  põe(laudo('777123456',['x'],['Espessamento inespecífico do tecido pericraniano visto pelo Dr. Beto Teste em 12/03/2024, acesso 777123456.']));
  põe(laudo('2',['x'],['Fulano Inventado']));
  for(let i=0;i<9;i++)põe(laudo('m'+i,[i%2?'Nódulo extra-axial frontal com realce homogêneo.':'Lesão calcificada aderida à foice, sem edema associado.'],[i%2?'Meningioma frontal.':'Pequeno meningioma calcificado da foice.']));
  const x=g.montarLote(nos,l,regs),s=JSON.stringify(x);
  assert.equal(x.classificar.length,1);
  for(const p of ['777123456','2024','Beto','Fulano','Ana Teste'])assert.ok(!s.includes(p),p);
  assert.deepEqual(x.modelos.map(m=>[m.id,m.n,m.ex.length]),[['mening',9,2]]);
  assert.equal(g.montarLote(nos,l,regs,{modelos:{mening:{n:9}}}).modelos.length,0);
});
test('termo da IA é texto simples, nunca regex; nó novo entra no mapa',async()=>{
  const g=await G;
  assert.equal(g.termoSeguro('.*'),'');assert.equal(g.termoSeguro('(a+)+$'),'');
  const nos=g.lerMapa(undefined,{extras:[{id:'novo-x',pai:'cr-vas',nome:'Teste',termos:['vaso fictício']}],termosMais:{hidro:['sinal inventado']}});
  assert.deepEqual(ids(g,nos,'Vaso fictício proeminente'),['novo-x']);assert.deepEqual(ids(g,nos,'Presença do sinal inventado'),['hidro']);
});
test('edições: vale a mais nova em cada chave',async()=>{
  const g=await G,r=g.juntarEdicoes({fixos:{a:{em:5}},nomes:{x:{nome:'A',em:1}}},{fixos:{a:{em:9,apagado:true}},imgs:{h:{l:[1],em:2}}});
  assert.equal(r.fixos.a.apagado,true);assert.equal(r.nomes.x.nome,'A');assert.deepEqual(r.imgs.h.l,[1]);
});
