// Radio 1.79.0 no Chrome: página gigante abre rápido (toggles fechados sob demanda) e vai-e-vem entre páginas sem perder o lugar.
// Só servidor local com dados fictícios (--simulado).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar } = require('./chrome-util.js');

const txt = s => ({ type: 'text', text: s });
const bl = (id, c) => ({ id, atualizado: '2026-12-01T00:00:00.000Z', conteudo: { ...c, attrs: { ...(c.attrs || {}), id } } });
const par = (id, s) => bl(id, { type: 'paragraph', content: s ? [txt(s)] : undefined });
const detN = (id, titulo, filhos) => ({ type: 'details', attrs: { id }, content: [{ type: 'detailsSummary', content: [txt(titulo)] }, { type: 'detailsContent', content: filhos }] });
const det = (id, titulo, filhos) => bl(id, detN(id, titulo, filhos));
// página sintética: 12 toggles de topo x 250 toggles filhos (3.000), 8 parágrafos cada (~45 mil nós), 1 imagem a cada 3 filhos (1.000 imagens)
function gigante() {
  const blocos = [];
  for (let r = 0; r < 12; r++) {
    const filhos = [];
    for (let k = 0; k < 250; k++) {
      const n = r * 250 + k, cont = [];
      for (let i = 0; i < 8; i++) cont.push({ type: 'paragraph', content: [txt(`texto ${n} linha ${i}`)] });
      if (k % 3 === 0) cont.push({ type: 'image', attrs: { src: './img/fict' + n + '.png' } });
      if (n === 1234) cont.push(detN('profundo', 'dentro fundo', [{ type: 'paragraph', attrs: { id: 'alvoFundo' }, content: [txt('ALVO FUNDO')] }]));
      filhos.push(detN('f' + n, 'filho ' + n, cont));
    }
    blocos.push(det('r' + r, 'raiz ' + r, filhos));
  }
  return blocos;
}
const conta = n => 1 + (n.content ? n.content.reduce((a, x) => a + conta(x), 0) : 0);

test('Radio 1.79.0: página gigante abre rápido, toggle fechado sem imagem, editar dentro, link para bloco profundo', { timeout: 300000 }, async t => {
  const C = await iniciar({ porta: 8829, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, espera } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");
  const blocos = gigante(), total = blocos.reduce((a, b) => a + conta(b.conteudo), 0);
  const mk = (id, titulo, bls) => ev(`(()=>{pgMuda(l=>l.push(${JSON.stringify({ id, titulo, fixada: false, pasta: '', ordem: 900, criado: '2026-12-01T00:00:00.000Z', atualizado: '2026-12-01T00:00:00.000Z', doc: { v: 1, blocos: bls } })}));return 1})()`);
  await mk('pgbig179', 'Gigante fict', blocos);
  await mk('pgsm179', 'Pequena fict', [par('s1', 'pequena')]);
  console.log('nós do documento sintético:', total);
  assert.ok(total > 40000);
  const abreMs = id => ev(`(async()=>{const t=performance.now();await ntPainelAbre(${JSON.stringify(id)});for(let i=0;i<400&&!(NT.pagina===${JSON.stringify(id)}&&NT.ed&&!NT.carregando&&document.querySelector('.nt-pm'));i++)await new Promise(r=>setTimeout(r,5));document.body.offsetHeight;return performance.now()-t})()`);

  // antes (laziness desligada) x depois
  await ev("NT_LAZY_NOS=1e12");
  const antes = await abreMs('pgbig179');
  const nAntes = await ev("document.querySelectorAll('.nt-pm *').length");
  await abreMs('pgsm179');
  await ev("NT_LAZY_NOS=4000");
  const depois = await abreMs('pgbig179');
  const nDepois = await ev("document.querySelectorAll('.nt-pm *').length");
  console.log(`abrir página gigante: antes ${Math.round(antes)} ms (${nAntes} elementos) -> depois ${Math.round(depois)} ms (${nDepois} elementos)`);
  assert.ok(depois < 500, 'abre em < 0,5 s: ' + depois);
  assert.ok(depois < antes, 'mais rápido que antes');
  assert.equal(await ev("document.querySelectorAll('.nt-pm img').length"), 0, 'toggle fechado não tem <img>');
  assert.ok(await ev("NT.lazy.size")>=12);

  // abrir toggle de topo mostra o conteúdo (filhos fechados continuam leves)
  await ev("document.querySelector('.nt-pm [data-id=r0]>.nt-seta').click()");
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=r0]').classList.contains('is-open')"), true);
  assert.equal(await ev("document.querySelectorAll('.nt-pm [data-id=r0] [data-type=details]').length"), 250);
  assert.equal(await ev("document.querySelectorAll('.nt-pm img').length"), 0, 'filhos fechados continuam sem imagem');

  // editar dentro e salvar: o resto (toggles ainda fechados) volta inteiro no JSON salvo
  await ev("document.querySelector('.nt-pm [data-id=f0]>.nt-seta').click()");
  assert.ok(await ev("document.querySelectorAll('.nt-pm [data-id=f0] img').length")===1);
  await ev("(()=>{const ed=NT.ed;let alvo=null;ed.state.doc.descendants((n,p)=>{if(alvo==null&&n.type.name==='paragraph'&&n.textContent==='texto 0 linha 0')alvo=p});ed.commands.insertContentAt(alvo+1+'texto 0 linha 0'.length,' EDITADO');return 1})()");
  await ev("ntSalvaDoc()");
  const salvo = await ev("(()=>{const b=NT.paginaDados.doc.blocos;const c=n=>1+(n.content?n.content.reduce((a,x)=>a+c(x),0):0);return {n:b.reduce((a,x)=>a+c(x.conteudo),0),ed:JSON.stringify(b[0].conteudo).includes('texto 0 linha 0 EDITADO'),ids:b.length}})()");
  assert.equal(salvo.ids, 13, '12 toggles + parágrafo final do editor');
  assert.equal(salvo.n, total + 1, 'mesmo número de nós (só o texto mudou; +1 = parágrafo final)');
  assert.equal(salvo.ed, true);
  assert.equal(await ev("JSON.stringify(NT.paginaDados.doc.blocos[11].conteudo)===" + JSON.stringify(JSON.stringify(blocos[11].conteudo)) ), true, 'bloco intocado idêntico');

  // (b) link para bloco dentro de toggle profundo (3 níveis fechados) com laziness
  await abreMs('pgsm179');
  await abreMs('pgbig179');
  await ev("ntAbertosGrava(new Set())");
  await abreMs('pgsm179');
  await abreMs('pgbig179');
  assert.equal(await ev("document.querySelectorAll('.nt-pm img').length"), 0);
  assert.equal(await ev("ntVaiBloco(NT,'alvoFundo')"), true);
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=alvoFundo]').textContent"), 'ALVO FUNDO');
  for (const id of ['r4', 'f1234', 'profundo']) assert.equal(await ev(`document.querySelector('.nt-pm [data-id=${id}]').classList.contains('is-open')`), true, id);

  // buscar e copiar passam pelo conteúdo guardado
  await ev("ntAbertosGrava(new Set())");
  await abreMs('pgbig179');
  assert.ok(await ev("NT.lazy.size")>0);
  await ev("ntBuscaAbre(NT);ntBuscaSet(NT,'texto 2999 linha 7',0);ntBuscaPinta(NT);ntBuscaEstado(NT).ms.length");
  assert.equal(await ev("ntBuscaEstado(NT).ms.length"), 1, 'busca acha texto de toggle que estava fechado');
  assert.equal(await ev("NT.lazy.size"), 0);
  assert.deepEqual(C.erros, []);
});

test('Radio 1.79.0: Voltar restaura a página anterior (rolagem e toggle aberto) na hora, sem esperar rede', { timeout: 180000 }, async t => {
  const C = await iniciar({ porta: 8830, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, espera } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");
  const mk = (id, titulo, bls) => ev(`(()=>{pgMuda(l=>l.push(${JSON.stringify({ id, titulo, fixada: false, pasta: '', ordem: 900, criado: '2026-12-01T00:00:00.000Z', atualizado: '2026-12-01T00:00:00.000Z', doc: { v: 1, blocos: bls } })}));return 1})()`);
  await mk('pga179', 'Pagina A fict', [
    ...Array.from({ length: 80 }, (_, i) => par('pa' + i, 'linha ' + i)),
    det('tA', 'toggle A', [detN('tAi', 'interno A', [{ type: 'paragraph', content: [txt('dentro de A')] }])]),
    ...Array.from({ length: 80 }, (_, i) => par('pz' + i, 'fim ' + i))]);
  await mk('pgb179', 'Pagina B fict', [par('pb1', 'texto de B'), ...Array.from({ length: 60 }, (_, i) => par('pby' + i, 'B ' + i))]);
  await mk('pgc179', 'Pagina C fict', [par('pc1', 'texto de C')]);
  await ev("ntPainelAbre('pga179')");
  await ate("NT.pagina==='pga179'&&!!NT.ed&&!NT.carregando&&!!document.querySelector('.nt-pm [data-id=tA]')");
  await ev("NTN.pilha.length=0;render();1");   // (a página inicial do app, antes de A, não interessa)
  await ate("!!document.querySelector('.nt-pm [data-id=tA]')&&!document.getElementById('nt_volta')");
  await ev("document.querySelector('.nt-pm [data-id=tA]>.nt-seta').click()");
  await ev("window.scrollTo(0,700);1");
  await espera(300);
  const y0 = await ev("window.scrollY");
  assert.ok(y0 > 300, 'rolou: ' + y0);
  // A -> B (página inteira, como o link/lateral/busca): aparece o botão Voltar
  await ev("ntPainelAbre('pgb179')");
  await ate("NT.pagina==='pgb179'&&!!NT.ed&&!NT.carregando&&document.querySelector('.nt-pm')?.textContent.includes('texto de B')");
  await ate("!!document.getElementById('nt_volta')");
  assert.equal(await ev("NTN.pilha.length"), 1);
  // rede lenta: tudo que vai à rede/disco demora 3 s
  await ev("(()=>{const l=ms=>new Promise(r=>setTimeout(r,ms));for(const k of ['abrirPagina','abrirPaginaCache','listarPaginas','listarPaginasCache']){const o=SyncNotas[k];SyncNotas[k]=async(...a)=>{await l(3000);return o.apply(SyncNotas,a)}}return 1})()");
  const t0 = Date.now();
  await ev("document.getElementById('nt_volta').click()");
  await ate("NT.pagina==='pga179'&&!!NT.ed&&!NT.carregando&&!!document.querySelector('.nt-pm [data-id=tA]')", 2500);
  const ms = Date.now() - t0;
  await espera(150);
  console.log('Voltar (página com toggle aberto, rede 3 s): ms =', ms);
  assert.ok(ms < 1500, 'Voltar não espera a rede: ' + ms);
  const y1 = await ev("window.scrollY");
  assert.ok(Math.abs(y1 - y0) <= 2, `mesma rolagem: ${y0} -> ${y1}`);
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=tA]').classList.contains('is-open')"), true, 'toggle continua aberto');
  assert.equal(await ev("location.search.includes('pagina=pga179')"), true);
  assert.equal(await ev("!!document.getElementById('nt_volta')"), false, 'de volta ao início da pilha');
  assert.equal(await ev("!!document.getElementById('nt_avanca')"), true);
  // Avançar volta a B; Voltar do navegador (history.back) também restaura A
  await ev("document.getElementById('nt_avanca').click()");
  await ate("NT.pagina==='pgb179'&&!!NT.ed&&!NT.carregando&&document.querySelector('.nt-pm')?.textContent.includes('texto de B')", 2500);
  await ev("history.back()");
  await ate("NT.pagina==='pga179'&&!!NT.ed&&!NT.carregando&&!!document.querySelector('.nt-pm [data-id=tA]')", 2500);
  await espera(150);
  assert.ok(Math.abs(await ev("window.scrollY") - y0) <= 2, 'history.back restaura a rolagem');
  assert.equal(await ev("document.querySelector('.nt-pm [data-id=tA]').classList.contains('is-open')"), true);
  // Alt+← e nova navegação apaga o "avançar"
  await ev("ntPainelAbre('pgc179')");
  await ate("NT.pagina==='pgc179'&&!!NT.ed&&!NT.carregando");
  assert.equal(await ev("NTN.fut.length"), 0);
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true,bubbles:true,cancelable:true}))");
  await ate("NT.pagina==='pga179'&&!!NT.ed&&!NT.carregando", 2500);
  assert.deepEqual(C.erros, []);
});
