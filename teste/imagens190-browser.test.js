// Radio 1.90.0 no Chrome (servidor --simulado, dados ficticios): Notas — Enter com a imagem selecionada nao a apaga; varias imagens de uma vez.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {iniciar,espera}=require('./chrome-util.js');
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('Radio 1.90.0: Notas — Enter em imagem e varias imagens',{timeout:120000},async t=>{
  const C=await iniciar({porta:8797,env:{BCBR_QS:'10'}});t.after(()=>C.fim());
  const {ev,ate,especial}=C;await C.abre('notas');await ate("!!NT.ed&&!!document.querySelector('#nt_titulo')");
  const tipos="JSON.stringify((()=>{const a=[];NT.ed.state.doc.forEach(n=>a.push(n.type.name));return a})())";
  await t.test('4a: Enter com a imagem selecionada cria paragrafo depois e nao apaga a imagem',async()=>{
    await ev(`NT.ed.commands.setContent({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'antes'}]},{type:'image',attrs:{src:'${PNG}'}},{type:'paragraph',content:[{type:'text',text:'depois'}]}]});0`);
    await ev("(()=>{let p=-1;NT.ed.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});NT.ed.commands.focus();NT.ed.commands.setNodeSelection(p)})()");
    await espera(200);await especial('Enter');await espera(200);
    assert.equal(await ev(tipos),JSON.stringify(['paragraph','image','paragraph','paragraph']));
    assert.equal(await ev("NT.ed.state.selection.$from.parent.type.name==='paragraph'&&NT.ed.state.selection.$from.parent.content.size===0"),true,'cursor no paragrafo novo');
  });
  await t.test('4b: seletor com multiple e N imagens entram em sequencia, na ordem',async()=>{
    await ev(`NT.ed.commands.setContent({type:'doc',content:[{type:'paragraph'}]});NT.ed.commands.focus();
      window.__cliques=0;HTMLInputElement.prototype.click=function(){if(this.type==='file')window.__cliques++};window.__ins=[];
      ntInsereImagem=async(f,p,c)=>{window.__ins.push(f.name);const st=c.ed.state,pp=ntPontoImagem(st,p),tr=st.tr,a=tr.doc.resolve(pp).nodeBefore;let pos=pp;const no=st.schema.nodes.image.create({src:'${PNG}'});
        if(a?.type.name==='paragraph'&&!a.content.size){pos=pp-a.nodeSize;tr.replaceWith(pos,pp,no)}else tr.insert(pp,no);
        tr.setSelection(TT.pm.state.NodeSelection.create(tr.doc,pos));c.ed.view.dispatch(tr)};ntEscolheImagem(NT);0`);
    assert.equal(await ev("window.__cliques"),1);
    assert.equal(await ev("(()=>{const i=document.getElementById('nt_arquivo');return i.multiple&&i.accept==='image/*'})()"),true);
    await ev("(()=>{const i=document.getElementById('nt_arquivo'),d=new DataTransfer();['a.png','b.png','c.png'].forEach(n=>d.items.add(new File(['x'],n,{type:'image/png'})));i.files=d.files;i.dispatchEvent(new Event('change'))})()");
    await ate("window.__ins.length===3");
    assert.deepEqual(await ev("window.__ins"),['a.png','b.png','c.png']);
    assert.equal(await ev("(()=>{let n=0;NT.ed.state.doc.descendants(x=>{if(x.type.name==='image')n++});return n})()"),3);
  });
  await t.test('4c: botao de imagem na barra de formatacao abre o mesmo seletor',async()=>{
    assert.equal(await ev("!!document.querySelector('.nt-barra [data-m=imagem]')"),true);
    await ev("window.__cliques=0;document.querySelector('.nt-barra [data-m=imagem]').click();0");
    assert.equal(await ev("window.__cliques"),1);
  });
  assert.deepEqual(C.erros,[]);
});
