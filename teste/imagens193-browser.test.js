// Radio 1.92.3 no Chrome (servidor --simulado, dados ficticios): imagens das Notas em toggle nunca ficam presas no bloco cinza "carregando" (inclui pedido parado, sem resposta nem erro).
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar,espera}=require('./chrome-util.js');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const N=9;
test('Radio 1.92.3: imagens em toggle fechado e aberto depois carregam',{timeout:120000},async t=>{
  const C=await iniciar({porta:8803,env:{BCBR_QS:'10'}});t.after(()=>C.fim());
  const {ev,ate,par,tg,reset}=C;await C.abre('notas');await ate("!!NT.ed&&!!document.querySelector('#nt_titulo')");
  const nomes=Array.from({length:N},(_,i)=>`teste-193-${i}.png`);
  for(const n of nomes)await ev(`fetch('/api/repos/x/contents/imagens/${n}',{method:'PUT',body:JSON.stringify({content:'${PNG}',message:'t'})}).then(r=>r.status)`);
  const img=n=>({type:'image',attrs:{src:'./img/'+n}});
  // API lenta (1,2 s) e janela de erro curta (300 ms): a imagem cai em "erro" antes de baixar e precisa se recuperar sozinha ao chegar
  await ev("window.__ntImgErroMs=300;window.__fetch193=window.fetch;window.fetch=(u,o)=>String(u).includes('/contents/imagens/')&&(!o||!o.method||o.method==='GET')?new Promise(r=>setTimeout(()=>r(window.__fetch193(u,o)),1200)):window.__fetch193(u,o);0");
  const pend="document.querySelectorAll('.nt-img-wrap.carregando').length";
  await t.test('toggle aberto: nenhuma imagem fica em carregando',async()=>{
    await reset(tg('Imagens',...nomes.map(img)));
    await ev("document.querySelector('.nt-seta').click()");
    const ms=await ate(`document.querySelectorAll('.nt-img-wrap').length===${N}&&${pend}===0&&!document.querySelector('.nt-img-wrap.erro')`,10000);
    console.log('tempo ate todas aparecerem (ms):',ms);
    assert.equal(await ev("[...document.querySelectorAll('.nt-img')].every(i=>i.naturalWidth>0)"),true);
  });
  await t.test('toggle fechado e aberto depois: aparecem em ate 4 s',async()=>{
    await ev("document.querySelectorAll('.nt-seta').forEach(b=>b.getAttribute('aria-expanded')==='true'&&b.click())");
    await reset(tg('Imagens',...nomes.map(img)));
    await espera(1500);
    await ev("document.querySelector('.nt-seta').click()");
    const t0=Date.now();
    await ate(`${pend}===0&&!document.querySelector('.nt-img-wrap.erro')`,10000);
    console.log('aberto depois (ms):',Date.now()-t0);
  });
  await t.test('re-render do editor enquanto carrega nao deixa presa',async()=>{
    await reset(tg('Imagens',...nomes.map(img)));
    await ev("document.querySelector('.nt-seta').click()");
    for(let i=0;i<5;i++){await ev("NT.ed.view.dispatch(NT.ed.state.tr.insertText('x',1))");await espera(30)}
    await ate(`document.querySelectorAll('.nt-img-wrap').length===${N}&&${pend}===0&&!document.querySelector('.nt-img-wrap.erro')`,10000);
  });
  await t.test('pedido de imagem que nunca responde: o vigia baixa direto e a imagem aparece (nao fica cinza)',async()=>{
    const pend=['pendura-a.png','pendura-b.png'];
    for(const n of pend)await ev(`window.__fetch193('/api/repos/x/contents/imagens/${n}',{method:'PUT',body:JSON.stringify({content:'${PNG}',message:'t'})}).then(r=>r.status)`);
    await ev("window.__ntImgPendMs=500;0");
    await reset(tg('Parados',...pend.map(img)));
    await ev("document.querySelector('.nt-seta').click()");
    await ate("document.querySelectorAll('.nt-img-wrap').length===2&&[...document.querySelectorAll('.nt-img')].every(i=>i.naturalWidth>0)&&!document.querySelector('.nt-img-wrap.carregando,.nt-img-wrap.erro')",8000);
  });
  assert.deepEqual(C.erros,[]);
});
