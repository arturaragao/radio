// Radio 1.75.0 no Chrome: Notas — menu da alça ⋮⋮ ganha "Copiar" (texto inteiro da linha ou a imagem dela).
const { test } = require('node:test'), assert = require('node:assert/strict');
const { iniciar } = require('./chrome-util.js');

test('Radio 1.75.0: alça ⋮⋮ → Copiar copia o texto da linha ou a imagem', { timeout: 120000 }, async t => {
  const C = await iniciar({ porta: 8814, env: { BCBR_QS: '10' } });
  t.after(() => C.fim());
  const { ev, ate, reset, par, click } = C;
  await C.abre('notas');
  await ate("typeof NT!=='undefined'&&!!NT.ed&&!NT.carregando");
  await ev(`(()=>{window.__cp=[];navigator.clipboard.writeText=async s=>{__cp.push({txt:s})};
    navigator.clipboard.write=async its=>{for(const it of its)__cp.push({tipos:[...it.types]})};
    const c=document.createElement('canvas');c.width=40;c.height=20;c.getContext('2d').fillRect(0,0,40,20);window.__png=c.toDataURL();BCBR.imgPronta=()=>window.__png})()`);
  const copiaBloco = async i => {
    await ev(`(()=>{let p=0;for(let k=0;k<${i};k++)p+=NT.ed.state.doc.child(k).nodeSize;NT.alcaMostra(ntBlocoPos(NT.ed.state.doc,p));__cp.length=0})()`);
    await click('.nt-alca');
    assert.equal(await ev("!document.querySelector('.nt-menu-bloco').hidden"), true);
    await click('.nt-menu-bloco [data-a="copiar"]');
    await ate('__cp.length>0');
    return ev('__cp[0]');
  };
  await reset(par('primeira linha com texto'), { type: 'image', attrs: { src: './img/ficticia.png' } }, par('depois'));
  await ate("document.querySelector('img.nt-img')?.naturalWidth>0");
  assert.deepEqual(await copiaBloco(0), { txt: 'primeira linha com texto' });
  const im = await copiaBloco(1);
  assert.ok(im.tipos?.includes('image/png'), JSON.stringify(im));
  assert.equal(await ev("NT.ed.state.doc.childCount"), 3);   // copiar não apaga nada
});