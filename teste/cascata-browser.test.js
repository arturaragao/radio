// Radio 1.89.0 no Chrome: seletor em cascata "Selecionar temas" — hover abre colunas, clique marca sem fechar, Esc fecha, toque em duas etapas. Dados fictícios.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar}=require('./chrome-util.js');

test('Radio 1.89.0: cascata nos Flashcards (mouse, teclado e toque)',{timeout:180000},async t=>{
  const C=await iniciar({porta:8890,env:{BCBR_QS:'10'}});t.after(()=>C.fim());
  const {ev,call,click,tecla,ate,espera}=C;
  const fqDados={v:1,cards:[
    {id:'fq_tor_a',q:'q1',chave:'tor|Infecções|Pneumonia',tema:'Pneumonia',comImagem:false,incid:20,f:'Frente A',v:'Verso A',fi:[],vi:[]},
    {id:'fq_tor_b',q:'q2',chave:'tor|Infecções|Tuberculose',tema:'Tuberculose',comImagem:false,incid:45,f:'Frente B',v:'Verso B',fi:[],vi:[]},
    {id:'fq_tor_c',q:'q3',chave:'tor|Nódulos|Solitário',tema:'Solitário',comImagem:false,incid:30,f:'Frente C',v:'Verso C',fi:[],vi:[]},
    {id:'fq_dig_a',q:'q4',chave:'dig|Fígado|Esteatose',tema:'Esteatose',comImagem:false,incid:80,f:'Frente D',v:'Verso D',fi:[],vi:[]}]};
  await C.abre('fc');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    if(window.__mockCas)return;window.__mockCas=true;const orig=window.fetch.bind(window),fq=${JSON.stringify(fqDados)};
    window.fetch=(u,o)=>{const s=String(u);
      if(s.endsWith('/contents/flashcards'))return Promise.resolve(new Response(JSON.stringify([{name:'questoes.json',sha:'blob_fq_cas',type:'file'}]),{status:200}));
      if(s.endsWith('/git/blobs/blob_fq_cas'))return Promise.resolve(new Response(JSON.stringify(fq),{status:200}));
      return orig(u,o)}})();`});
  await ev(`new Promise(r=>{const req=indexedDB.deleteDatabase('bcbr');req.onsuccess=req.onerror=req.onblocked=()=>r()})`);
  await C.abre('fc');
  await ate("!!window.FC_QUESTOES&&cards.some(c=>c.id==='fq_tor_a')&&document.querySelector('.cas-btn')",10000);

  const centro=async s=>ev(`(()=>{const el=document.querySelector(${JSON.stringify(s)});if(!el)throw Error('Ausente: '+${JSON.stringify(s)});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const passa=async s=>{const p=await centro(s);await call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});await espera(200)};
  const colunas=()=>ev("document.querySelectorAll('.cas-col').length");
  const marcados=()=>ev("[...fcTemas].sort()");

  await t.test('botão fechado; clique abre a coluna das áreas com contagem',async()=>{
    assert.equal(await ev("document.querySelectorAll('.cas-menu').length"),0);
    await click('.cas-btn');await ate("document.querySelector('.cas-menu')");
    assert.equal(await colunas(),1);
    assert.match(await ev("document.querySelector('.cas-col').textContent"),/Tórax\s*3/);
  });

  await t.test('mouse: passar sobre a área abre os temas; sobre o tema abre os subtemas',async()=>{
    await passa('.cas-row[data-k="tor|"]');
    await ate("document.querySelectorAll('.cas-col').length===2");
    await passa('.cas-row[data-k="tor|Infecções|"]');
    await ate("document.querySelectorAll('.cas-col').length===3");
    assert.match(await ev("document.querySelector('.cas-col[data-n=\"2\"]').textContent"),/Pneumonia[\s\S]*Tuberculose/);
    const g=await ev("(()=>{const a=document.querySelector('.cas-col[data-n=\"0\"]').getBoundingClientRect(),b=document.querySelector('.cas-col[data-n=\"1\"]').getBoundingClientRect(),c=document.querySelector('.cas-col[data-n=\"2\"]').getBoundingClientRect();return {ab:b.left>=a.right-1,bc:c.left>=b.right-1,dentro:c.right<=innerWidth}})()");
    assert.deepEqual(g,{ab:true,bc:true,dentro:true});
  });

  await t.test('clique marca em níveis diferentes sem fechar; área marcada fica parcial; contagem no rodapé',async()=>{
    await click('.cas-row[data-k="tor|Infecções|Pneumonia"]');
    await ate("fcTemas.has('tor|Infecções|Pneumonia')");
    assert.equal(await ev("!!document.querySelector('.cas-menu')"),true,'não fecha');
    await click('.cas-row[data-k="dig|"]');
    await ate("fcTemas.has('dig|')");
    assert.deepEqual(await marcados(),['dig|','tor|Infecções|Pneumonia']);
    assert.equal(await ev("document.querySelector('.cas-row[data-k=\"tor|\"] .ck').classList.contains('part')"),true);
    assert.match(await ev("document.querySelector('.cas-res').textContent"),/2 cartões · 2 temas/);
    assert.match(await ev("document.querySelector('.cas-btn').textContent"),/Selecionar temas · 2/);
  });

  await t.test('Esc fecha mantendo a seleção; clique fora também; reabre pelo botão',async()=>{
    await tecla('Escape',{code:'Escape',windowsVirtualKeyCode:27});
    await ate("!document.querySelector('.cas-menu')");
    assert.deepEqual(await marcados(),['dig|','tor|Infecções|Pneumonia']);
    await click('.cas-btn');await ate("document.querySelector('.cas-menu')");
    await click('.fc-arv-cab');await ate("!document.querySelector('.cas-menu')");
    assert.equal((await marcados()).length,2);
  });

  await t.test('teclado: setas navegam, → abre o nível, ← volta, Espaço marca, Pronto fecha',async()=>{
    await ev("fcTemas.clear();render();0");
    await click('.cas-btn');await ate("document.activeElement&&document.activeElement.classList.contains('cas-row')");
    assert.equal(await ev("document.activeElement.dataset.k"),await ev("document.querySelector('.cas-row').dataset.k"));
    await tecla('ArrowDown',{code:'ArrowDown',windowsVirtualKeyCode:40});await espera(80);
    const k1=await ev("document.activeElement.dataset.k");
    await tecla('ArrowRight',{code:'ArrowRight',windowsVirtualKeyCode:39});await espera(120);
    assert.equal(await colunas(),2);
    assert.equal(await ev("document.activeElement.dataset.n"),'1');
    await tecla(' ',{code:'Space',windowsVirtualKeyCode:32});await espera(150);
    assert.equal((await marcados()).length,1);
    await tecla('ArrowLeft',{code:'ArrowLeft',windowsVirtualKeyCode:37});await espera(120);
    assert.equal(await ev("document.activeElement.dataset.k"),k1);
    await click('.cas-rod .b');await ate("!document.querySelector('.cas-menu')");
    assert.equal((await marcados()).length,1);
  });

  await t.test('Estudar usa o mesmo seletor: sem o select Área antigo; hover abre o nível e clique marca em fl.sel.c',async()=>{
    await ev("go('estudar');0");await ate("document.querySelector('.cas-btn')");
    assert.equal(await ev("!!document.querySelector('#f_area')"),false);
    await click('.cas-btn');await ate("document.querySelector('.cas-menu')");
    const k=await ev("(()=>{const r=[...document.querySelectorAll('.cas-col[data-n=\"0\"] .cas-row')].find(x=>x.querySelector('i').textContent.trim());return r&&r.dataset.k})()");
    assert.ok(k,'alguma área com temas');
    await passa(`.cas-row[data-k="${k}"]`);await ate("document.querySelectorAll('.cas-col').length>=2");
    await click(`.cas-row[data-k="${k}"]`);await ate(`fl.sel.c.includes(${JSON.stringify(k)})`);
    assert.equal(await ev("!!document.querySelector('.cas-menu')"),true);
    assert.match(await ev("document.querySelector('.cas-res').textContent"),/questões? · 1 tema/);
    await tecla('Escape',{code:'Escape',windowsVirtualKeyCode:27});await ate("!document.querySelector('.cas-menu')");
    assert.equal(await ev("fl.sel.c.length"),1);
    await ev("fl.sel.c=[];go('fc');0");await ate("document.querySelector('.cas-btn')");
  });

  await t.test('toque (≤600px): 1º toque abre o nível seguinte, 2º marca; ‹ Voltar mostra só a coluna anterior',async()=>{
    await ev("fcTemas.clear();render();0");
    await call('Emulation.setDeviceMetricsOverride',{width:400,height:800,deviceScaleFactor:1,mobile:true});
    await call('Emulation.setTouchEmulationEnabled',{enabled:true});
    await espera(300);
    const toque=async s=>{const p=await centro(s);await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await espera(250)};
    await toque('.cas-btn');await ate("document.querySelector('.cas-menu')");
    await toque('.cas-row[data-k="tor|"]');
    assert.equal((await marcados()).length,0,'1º toque só abre');
    assert.equal(await ev("getComputedStyle(document.querySelector('.cas-col[data-n=\"0\"]')).display"),'none');
    assert.equal(await ev("getComputedStyle(document.querySelector('.cas-col[data-n=\"1\"]')).display"),'block');
    await toque('.cas-col[data-n="1"] .cas-volta');
    assert.equal(await ev("getComputedStyle(document.querySelector('.cas-col[data-n=\"0\"]')).display"),'block');
    await toque('.cas-row[data-k="tor|"]');await toque('.cas-pai[data-k="tor|"]');
    assert.deepEqual(await marcados(),['tor|'],'2º toque (linha Tudo em Tórax) marca');
    assert.equal(await ev("!!document.querySelector('.cas-menu')"),true);
  });
});
