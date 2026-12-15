// Motor das Notas Laudos (laudos/lib/glossario.js), só com frases INVENTADAS.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const G=import(pathToFileURL(path.join(__dirname,'../laudos/lib/glossario.js')).href);
const P=t=>[{t}];
const laudo=(acc,achados,conc,mais={})=>({acc,titulo:mais.titulo||'TC DE CRÂNIO',mod:'CT',medico:'Ana Teste',pars:[mais.titulo||'TC DE CRÂNIO','Achados:',...achados,'Conclusão:',...conc].map(P),...mais});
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
// formato real que falhou na 2.5.0 (frases reescritas): uma conclusão descrita em vários parágrafos
const PONTE=laudo('5',['Lesão hemorrágica nodular junto ao pedúnculo cerebelar médio direito e ponte, com 10 mm.','A lesão tem halo de hemossiderina em SWI, inferindo lesão cavernomatosa com sangramento recente.',
  'A lesão realça nas margens, o que pode vir a representar inflamação em torno do coágulo ou associação com anomalia de drenagem venosa (DVA).','Hipersinal no núcleo olivar direito, provável degeneração olivar hipertrófica por lesão do trato rubro olivar.',
  'A perfusão mostrou hipoperfusão no hemisfério cerebelar direito, inferindo degeneração ponto-cerebelar.','A espectroscopia revelou discreta elevação da colina, inespecífica.','Deslocamento do trato córtico-espinhal direito, em íntimo contato com a lesão.','Pedúnculos cerebelares superiores íntegros.','Redução da espessura do trato rubro olivar direito.'],
  ['1) Provável hemangioma cavernoso hemorrágico no pedúnculo cerebelar médio direito e ponte, com sangramento recente e hemossiderina.','2) Degeneração olivar hipertrófica direita, por lesão do trato rubro olivar.','3) Hipoperfusão cerebelar direita, inferindo degeneração ponto-cerebelar.']);
test('várias frases dos achados vão para a mesma conclusão; hipótese não vira alteração',async()=>{
  const g=await G,e=g.entradasDoLaudo(g.lerMapa(),PONTE);
  assert.deepEqual(e.map(x=>x.nos),[['cavernoma'],['olivar'],['diasquise']]);
  const l=e.map(x=>x.achados.split('\n').map(t=>t.split(' ').slice(0,3).join(' ')));
  assert.deepEqual(l[0],['Lesão hemorrágica nodular','A lesão tem','A lesão realça','A espectroscopia revelou','Deslocamento do trato']);
  assert.deepEqual(l[1],['Hipersinal no núcleo','Redução da espessura']);assert.deepEqual(l[2],['A perfusão mostrou']);
});
test('incidentais e residuais têm grupo próprio; tonsila calcificada é do pescoço',async()=>{
  const g=await G,nos=g.lerMapa(),pai=t=>g.classificarFrase(nos,t).map(x=>nos.get(x.id).pai);
  for(const [t,p] of [['Tonsilas palatinas proeminentes e simétricas, apresentando calcificações residuais bilaterais','cp-inc'],['Calcificações fisiológicas nos gânglios basais','cr-inc'],['Ossificação da foice cerebral, incidental: calcificação da foice','cr-inc'],
    ['Granuloma calcificado residual frontal','cr-inc'],['Megacisterna magna','cr-inc'],['Neurocisticercose calcificada','cr-inf'],['Meningioma calcificado da foice','cr-tum']])assert.deepEqual(pai(t),[p],t);
});
test('frase de rotina das máscaras não é alteração; conchas, Keros e sinusopatia ativa têm lugar',async()=>{
  const g=await G,nos=g.lerMapa(),r=laudo('6',['Espessamento mucoso dos seios maxilares com secreção de aspecto bolhoso.','Unidades ostiomeatais anteriores obliteradas por material hipodenso.','Septo nasal, meatos e coanas sem particularidades.','Fossas olfatórias simétricas, tipo II de Keros.',
    'Recessos esfenoetmoidais permeáveis, sem evidência de alterações.','Canais dos nervos ópticos classificados como tipo I de Delano.','Pneumatização da concha nasal média direita.'],['Sinusopatia maxilar com secreção de aspecto bolhoso.','Pneumatização da concha média direita.']);
  const e=g.entradasDoLaudo(nos,r);
  assert.deepEqual(e.map(x=>[x.nos,x.achados.split('\n').length]),[[['sinus-aguda'],2],[['conchas'],1]]);
  assert.deepEqual(g.laudoParaIA(r).a.map(x=>x[0]),[0,1,6]);
});
test('leitura da IA por laudo: agrupa como ela disse, a correção dele vence e texto mudado volta para a fila',async()=>{
  const g=await G,nos=g.lerMapa(),{h}=g.unidades(PONTE),laudos={[h]:[[['cavernoma'],[0],[0,1,2,5,6],3],[['olivar'],[1],[3,8],2]]};
  const e=g.entradasDoLaudo(nos,PONTE,{laudos});
  assert.deepEqual(e.map(x=>[x.nos[0],x.forca,x.q,x.achados.split('\n').length]),[['cavernoma',3,3,5],['olivar',3,2,2]]);
  assert.equal(g.entradasDoLaudo(nos,PONTE,{laudos,dele:{decisoes:{[e[0].sig]:'mav'}}})[0].nos[0],'mav');
  assert.equal(g.entradasDoLaudo(nos,PONTE,{laudos,dele:{decisoes:{[e[0].sig]:''}}}).length,1);
  const outro={...PONTE,pars:[...PONTE.pars,P('Cisto aracnoide temporal.')]};
  assert.notEqual(g.unidades(outro).h,h);
});
test('o que vai para a IA: só achados e conclusão, sem acesso, data, nome nem indicação',async()=>{
  const g=await G,r=laudo('777123456',['Nódulo extra-axial frontal visto pelo Dr. Beto Teste em 12/03/2024, acesso 777123456. Sem realce.','Paciente com lesão frontal esquerda extensa.','Ventrículos de dimensões normais.'],['Meningioma frontal, conforme Ana Teste.']);
  r.pars.splice(1,0,P('Indicação clínica:'),P('Queixa do Fulano Inventado.'));
  const x=g.laudoParaIA(r),s=JSON.stringify(x);
  for(const p of ['777123456','2024','Beto','Fulano','Queixa','Ana','Ventr'])assert.ok(!s.includes(p),p);
  assert.match(s,/Sem realce/);assert.match(s,/lesão frontal esquerda extensa/);
  assert.deepEqual(x.c.map(c=>c[0]),[0]);
  assert.equal(g.laudoParaIA(laudo('1',['Ventrículos de dimensões normais.'],['Exame normal.'])),null);
});
test('termo da IA é texto simples, nunca regex; nó novo entra no mapa',async()=>{
  const g=await G;
  assert.equal(g.termoSeguro('.*'),'');assert.equal(g.termoSeguro('(a+)+$'),'');
  const nos=g.lerMapa(undefined,{extras:[{id:'novo-x',pai:'cr-vas',nome:'Teste',termos:['vaso fictício']}],termosMais:{hidro:['sinal inventado']}});
  assert.deepEqual(ids(g,nos,'Vaso fictício proeminente'),['novo-x']);assert.deepEqual(ids(g,nos,'Presença do sinal inventado'),['hidro']);
});
// 15/12/2026: o nome do grupo não presume diagnóstico mais grave que o do laudo; "inespecífico/estável/provavelmente benigno" não chegam a nó suspeito
test('linfonodo inespecífico com área central hipodensa não é metastático; suspeita explícita continua sendo',async()=>{
  const g=await G,nos=g.lerMapa();
  for(const [t,id] of [['Pequeno linfonodo com área central hipodensa no nível IV à esquerda, de aspecto inespecífico, estável em relação ao exame prévio','ln-necro'],
    ['Linfonodo no nível IV à esquerda, medindo 12 x 7 mm, com área central hipodensa, de aspecto inespecífico','ln-necro'],['Linfonodo com necrose central, indeterminado','ln-necro'],
    ['Linfonodo suspeito de metástase no nível III à direita','ln-meta'],['Linfonodos metastáticos com necrose central e extravasamento extracapsular','ln-meta'],
    ['Linfonodos reacionais subcentimétricos','ln-reac']])assert.deepEqual(ids(g,nos,t),[id],t);
  assert.deepEqual(ids(g,nos,'Sem linfonodos metastáticos ou necróticos'),[]);
  for(const x of ['Linfonodo nível IV suspeito para metástase, a esclarecer com PAAF.','Linfonodos metastáticos, um deles com aspecto inespecífico.','Linfonodo indeterminado não se descartando metástase.'])assert.deepEqual(ids(g,nos,x),['ln-meta'],x);
  assert.deepEqual(ids(g,nos,'Linfonodo de aspecto inespecífico, a esclarecer, sem sinais de malignidade'),['ln-reac']);
  const e=g.entradasDoLaudo(nos,laudo('1',['Linfonodo no nível IV à esquerda, medindo 12 x 7 mm, com área central hipodensa, de aspecto inespecífico.'],['Pequeno linfonodo com área central hipodensa no nível IV à esquerda, de aspecto inespecífico, estável em relação ao exame prévio.'],{titulo:'TC DO PESCOÇO'}));
  assert.deepEqual(e.map(x=>x.nos),[['ln-necro']]);assert.match(e[0].achados,/12 x 7 mm/);
});
test('descritivo separado do diagnóstico: sulcos, ventrículos, substância branca, pineal e sela',async()=>{
  const g=await G,nos=g.lerMapa();
  for(const [t,id] of [['Discreta dilatação do sistema ventricular supratentorial, sem sinais de hipertensão liquórica','ventric-dil'],['Hidrocefalia supratentorial','hidro'],
    ['O espaço subaracnóide ao longo da convexidade cerebral é ligeiramente proeminente, inespecífico','sulcos-prom'],['Redução volumétrica encefálica difusa','atrofia'],
    ['Pequenas imagens focais hiperintensas em T2 na substância branca, inespecíficas, em quem tem fatores de risco para doença de pequenas artérias','focos-sb'],
    ['Focos de hipersinal na substância branca compatíveis com microangiopatia','microangio'],['Formação cística degenerativa da glândula pineal','cisto-pineal'],
    ['Lesão expansiva sólida na topografia da hipófise, alargando a sela túrcica','lesao-sel'],['Macroadenoma hipofisário','macroadenoma'],
    ['Lesão da calota craniana frontal','calota-les'],['Heterogeneidade do realce das glândulas submandibulares, inespecífica','sal-het'],
    ['Placas de ateroma calcificadas nos sifões carotídeos','aterom-ic'],['Schwannoma do nervo trigêmeo no trajeto cisternal','schwannoma']])assert.deepEqual(ids(g,nos,t),[id],t);
});
test('mapa de 15/12/2026: ids antigos continuam existindo e os nós novos estão no tema certo',async()=>{
  const g=await G,nos=g.lerMapa();
  for(const id of ['ln-meta','microangio','estenose-ic','meta-cer','jugular-tem','graves','cisto-mand','atrofia','hidro','cr-des','sinus-aguda','nod-parot'])assert.ok(nos.has(id),id);
  for(const [id,pai] of [['ln-necro','cp-lin'],['focos-sb','cr-des'],['microangio','cr-isq'],['ventric-dil','cr-liq'],['sulcos-prom','cr-deg'],['aterom-ic','cr-vas'],['glomus-tem','cp-tem'],['tum-globo','cp-orb'],['tum-odont','cp-ora']])assert.equal(nos.get(id).pai,pai,id);
  assert.equal(g.caminho(nos,'ln-meta').at(-1),'Linfonodos suspeitos ou metastáticos');
});
test('edições: vale a mais nova em cada chave',async()=>{
  const g=await G,r=g.juntarEdicoes({fixos:{a:{em:5}},nomes:{x:{nome:'A',em:1}}},{fixos:{a:{em:9,apagado:true}},imgs:{h:{l:[1],em:2}}});
  assert.equal(r.fixos.a.apagado,true);assert.equal(r.nomes.x.nome,'A');assert.deepEqual(r.imgs.h.l,[1]);
});
test('página Coluna: laudos fictícios de coluna entram e caem no nó certo',async()=>{
  const g=await G,nos=g.lerMapa();
  assert.equal(nos.get('co').pai,'');assert.ok(g.paginas?.length!==0);
  for(const [t,id] of [['Hérnia discal extrusa com migração caudal em L4-L5','disc-extr'],['Protrusão discal foraminal à direita em L5-S1','disc-foram'],['Alteração de Modic tipo 1 nas placas terminais de L4-L5','modic'],
    ['Espondilolistese de grau I de Meyerding de L4 sobre L5','listese'],['Hemangioma vertebral típico em L3','hemang-vert'],['Fratura-compressão do corpo vertebral de L1','fx-comp'],
    ['Estenose moderada do canal vertebral em L4-L5','est-canal'],['Espondilodiscoartrose lombar, sem estenose do canal vertebral','disc-desid'],['Espondilodiscite em L2-L3 com coleção epidural','espondilodisc'],
    ['Lesão lítica vertebral em T8 suspeita para metástase','meta-vert'],['Sacroiliíte com edema ósseo bilateral','espondiloartrite'],['Siringomielia cervicotorácica','siringo']])assert.ok(ids(g,nos,t).includes(id),t+' -> '+ids(g,nos,t));
  assert.deepEqual(ids(g,nos,'Espondilodiscoartrose lombar, sem estenose do canal vertebral'),['disc-desid']);
  assert.deepEqual(ids(g,nos,'Lesão lítica vertebral inespecífica em T8'),['osso-ind']);
  assert.deepEqual(ids(g,nos,'Mieloma múltiplo com lesões na calota craniana'),['calota-meta']);
  assert.equal(g.caminho(nos,'disc-extr').join('>'),'Coluna>Discos e degeneração>Extrusão, migração e sequestro discal');
});
test('laudoEntra aceita exames de coluna e recusa o que não é do mapa',async()=>{
  const g=await G;
  for(const titulo of ['RM DE COLUNA LOMBAR','RM COLUNA CERVICAL','RM DE COLUNA TORÁCICA','RM DE COLUNA TOTAL'])assert.ok(g.laudoEntra(laudo('x1',['Disco L4-L5 com protrusão.'],['Protrusão discal.'],{titulo,mod:'MR'})),titulo);
  assert.equal(g.laudoEntra(laudo('x2',['a'],['b'],{titulo:'RM DE JOELHO DIREITO',mod:'MR'})),false);
  const nos=g.lerMapa(),e=g.entradasDoLaudo(nos,laudo('x3',['Extrusão discal L4-L5 com migração caudal, contatando a raiz.','Hemangioma em L3.'],['Hérnia extrusa em L4-L5.','Hemangioma vertebral.'],{titulo:'RM DE COLUNA LOMBAR',mod:'MR'}));
  assert.ok(e.some(x=>x.nos.includes('disc-extr'))&&e.some(x=>x.nos.includes('hemang-vert')),JSON.stringify(e.map(x=>x.nos)));
});
