// Radio 1.93.4 no Chrome (servidor --simulado, dados fictícios):
// (1) Sem barra vertical piscando na lateral direita do título das Notas (caret-color transparente fora do foco).
// (2) /página insere atalho de uma página na fileira em edição (em fileira vazia ou no meio de uma frase, inclusive em subpáginas).
// (3) Ctrl+P funciona a partir do editor, de Preliminares (NT.ed===null), em nt-aba-pg, e ignora repeat.
// (4) Fonte e tamanho da aba Notas iguais ao Notion (Segoe UI / ui-sans-serif, 14px no desktop).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar, espera } = require('./chrome-util.js');

test('Radio 1.93.4: Notas — caret do título, /página na fileira, Ctrl+P e fonte Notion', { timeout: 150000 }, async t => {
  const C = await iniciar({ porta: 8819, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, reset, par, digita, tecla, click } = C;

  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");

  const pgId = await ev("(()=>{const id=ntPaginaCria();pgMuda(l=>{const p=l.find(u=>u.id===id);if(p)p.titulo='Destino 1934'});ntLateralPinta();return id})()");
  await espera(100);

  await t.test('1. sem caret piscando na fileira do título fora do foco', async () => {
    await ev("document.getElementById('nt_titulo').blur()");
    const st = await ev("(()=>{const w=document.querySelector('.nt-titulo-wrap'),t=document.getElementById('nt_titulo');return {wc:getComputedStyle(w).caretColor,tc:getComputedStyle(t).caretColor}})()");
    assert.equal(st.wc, 'rgba(0, 0, 0, 0)');
    assert.equal(st.tc, 'rgba(0, 0, 0, 0)');
    await click('#nt_titulo');
    const focado = await ev("getComputedStyle(document.getElementById('nt_titulo')).caretColor");
    assert.notEqual(focado, 'rgba(0, 0, 0, 0)');
    await ev("document.getElementById('nt_titulo').blur()");
  });

  await t.test('2. /página insere atalho de página na fileira em edição (vazia e no meio do texto, inclusive em subpágina)', async () => {
    await reset(par(''));
    await ev("NT.ed.commands.focus('end')");
    await digita('/pag');
    await ate("!!document.querySelector('.nt-slash-it')");
    await tecla('Enter');
    await ate("!!document.querySelector('.nt-qs')");
    await digita('Destino 1934');
    await ate("document.querySelector('.nt-qs .nt-fr-it b')?.textContent==='Destino 1934'");
    await tecla('Enter');
    await ate("!document.querySelector('.nt-qs')");
    assert.equal(await ev(`NT.ed.getJSON().content[0].type==='paginaLink'&&NT.ed.getJSON().content[0].attrs?.pagina==='${pgId}'`), true, 'linha vazia vira bloco paginaLink');
    assert.equal(await ev(`!!document.querySelector('.nt-pm .nt-plink[data-pagina="${pgId}"]')`), true, 'bloco paginaLink aparece como cartão');

    // Abre a subpágina e testa /página no meio de uma fileira em edição
    await ev(`ntPainelAbre('${pgId}');0`);
    await ate(`NT.pagina==='${pgId}'&&!!NT.ed&&!NT.carregando`);
    await reset(par('Ver em: '));
    await ev("NT.ed.commands.focus('end')");
    await digita('/pag');
    await ate("!!document.querySelector('.nt-slash-it')");
    await tecla('Enter');
    await ate("!!document.querySelector('.nt-qs')");
    await digita('Notas');
    await ate("document.querySelector('.nt-qs .nt-fr-it b')?.textContent==='Notas'");
    await tecla('Enter');
    await ate("!document.querySelector('.nt-qs')");
    const txt = await ev("NT.ed.getJSON().content[0].content.map(x=>x.text).join('')");
    assert.equal(txt, 'Ver em: Notas');
    assert.equal(await ev("NT.ed.getJSON().content[0].content.some(x=>x.marks?.some(m=>m.type==='link'&&m.attrs?.href?.includes('pagina=notas')))"), true);
  });

  await t.test('3. Ctrl+P funciona no editor, em Preliminares (NT.ed===null), em nt-aba-pg e ignora repeat', async () => {
    await ev("ntPainelAbre('notas');0");
    await ate("NT.pagina==='notas'&&!!NT.ed&&!NT.carregando");

    // Ignora repeat: true
    await ev("window.dispatchEvent(new KeyboardEvent('keydown',{key:'p',code:'KeyP',ctrlKey:true,repeat:true,bubbles:true,cancelable:true}))");
    assert.equal(await ev("!!document.querySelector('.bg-m')"), false);

    // Funciona com nt-aba-pg no body
    await ev("document.body.classList.add('nt-aba-pg')");
    await C.ctrl('p');
    await ate("!!document.querySelector('.bg-m')");
    await ev("document.querySelector('.bg-m').closest('.nt-modal').querySelector('.nt-x')?.click() || ntModalFecha(document.querySelector('.bg-m').closest('.nt-modal'))");
    await ate("!document.querySelector('.bg-m')");
    await ev("document.body.classList.remove('nt-aba-pg')");

    // Funciona em Preliminares (NT.ed === null) e navega até a página escolhida sem travar
    await ev("ntPrelAbre()");
    await ate("NT.prel===true&&NT.ed===null");
    await C.ctrl('p');
    await ate("!!document.querySelector('.bg-in')");
    await ev("(()=>{const inp=document.querySelector('.bg-in');inp.value='Destino 1934';inp.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await ate("document.querySelector('.bg-it b')?.textContent==='Destino 1934'");
    await ev("document.querySelector('.bg-it').click()");
    await ate(`NT.pagina==='${pgId}'&&!NT.prel&&!!NT.ed`);
  });

  await t.test('4. fonte e tamanho da aba Notas iguais ao Notion (14px no desktop)', async () => {
    const css = await ev("(()=>{const nt=document.querySelector('.nt'),pm=document.querySelector('.nt-pm');return {ff:getComputedStyle(nt).fontFamily,pmff:getComputedStyle(pm).fontFamily,fs:getComputedStyle(pm).fontSize}})()");
    assert.match(css.ff, /Segoe UI|ui-sans-serif|-apple-system/i);
    assert.match(css.pmff, /Segoe UI|ui-sans-serif|-apple-system/i);
    assert.equal(css.fs, '14px');
  });

  assert.deepEqual(C.erros, []);
});
