// Radio 1.85.0: engrenagem + painel flutuante, abas na fileira do titulo, menu "Mais" e barra das Notas fina. Dados ficticios (servidor --simulado).
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar,espera}=require('./chrome-util.js');
test('Radio 1.85: topo e abas',{timeout:120000},async t=>{
  const C=await iniciar({porta:8795,largura:1280,altura:900});t.after(()=>C.fim());
  const {ev,ate,especial}=C;await C.abre('hoje');
  await t.test('a: sem aba Configuracoes; engrenagem abre painel flutuante e Esc fecha',async()=>{
    assert.equal(await ev("!!document.querySelector('#nav button[data-k=config]')||[...document.querySelectorAll('#nav_mais button')].some(b=>b.dataset.k==='config')"),false);
    await C.click('#cfg_btn');await ate("!!document.querySelector('#cfg_painel .cfg-pn')&&document.querySelector('#cfg_corpo').children.length>0");
    assert.equal(await ev("getComputedStyle(document.querySelector('#cfg_painel')).position"),'fixed');
    await especial('Escape');await ate("!document.getElementById('cfg_painel')");
  });
  await t.test('b: nav na mesma faixa vertical do titulo a 1280px',async()=>{
    const g=await ev("(()=>{const a=document.querySelector('.brand').getBoundingClientRect(),b=document.querySelector('#nav').getBoundingClientRect();return {a:a.top,b:b.top,d:Math.abs(a.top-b.top)}})()");
    assert.ok(g.d<10,JSON.stringify(g));
  });
  await t.test('c: Estudar/Banco/Hoje/Painel fora da fileira, dentro do Mais; clicar abre a tela',async()=>{
    assert.equal(await ev("['estudar','banco','hoje','painel'].every(k=>{const b=document.querySelector('#nav button[data-k='+k+']');return !b||getComputedStyle(b).display==='none'})"),true);
    assert.equal(await ev("['notas','tarefas','fc','questoes','semana'].every(k=>{const b=document.querySelector('#nav button[data-k='+k+']');return b&&getComputedStyle(b).display!=='none'})"),true);
    await C.click('#nav .nav-mais');await ate("!!document.getElementById('nav_mais')");
    assert.deepEqual(await ev("[...document.querySelectorAll('#nav_mais button')].map(b=>b.dataset.k).sort()"),['banco','estudar','hoje','painel']);
    await C.click('#nav_mais button[data-k=banco]');await ate("tela==='banco'&&!document.getElementById('nav_mais')");
    assert.equal(await ev("document.querySelector('#nav .nav-mais').classList.contains('on')"),true);
  });
  await t.test('d: barra das Notas com no maximo 40px',async()=>{
    await C.abre('notas');await ate("!!NT.ed&&!!document.querySelector('.nt-topo')");
    const h=await ev("document.querySelector('.nt-topo').getBoundingClientRect().height");
    assert.ok(h<=40,String(h));
    await C.call('Emulation.setDeviceMetricsOverride',{width:375,height:800,deviceScaleFactor:1,mobile:false});await espera(300);
    const m=await ev("document.querySelector('.nt-topo').getBoundingClientRect().height");
    assert.ok(m<=40,'celular '+m);
  });
});
