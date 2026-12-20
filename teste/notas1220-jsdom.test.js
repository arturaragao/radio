// Radio 2.16.0 (jsdom, sem navegador; receita memoria/acertos/testar-tiptap-jsdom.md):
// Notas â€” (1) sem moldura de foco no editor e no titulo; (2) Enter com imagem selecionada cria paragrafo abaixo,
// tambem pelo teclado virtual do Android (beforeinput), sem duplicar. Precisa de jsdom (npm i jsdom@24 fora do repo;
// aponte JSDOM_PATH para a pasta do modulo se nao estiver no caminho padrao). Sem jsdom, o teste de CSS roda e os demais sao pulados.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const raiz=path.join(__dirname,'..');
let JSDOM=null;try{({JSDOM}=require(process.env.JSDOM_PATH||'jsdom'))}catch(e){}
const pula=JSDOM?false:'jsdom nao instalado (npm i jsdom@24)';

test('2.16.0: CSS remove o contorno de foco do editor e do titulo, sem tirar o foco dos botoes',()=>{
  const css=fs.readFileSync(path.join(raiz,'build/notas.css'),'utf8');
  const m=css.match(/\n([^\n{]*\.nt-pm:focus-visible[^\n{]*\.nt-pagina-titulo:focus-visible[^\n{]*)\{([^}]*)\}/);
  assert.ok(m,'regra de foco do editor/titulo ausente');
  assert.match(m[2],/outline:none!important/);assert.match(m[2],/box-shadow:none!important/);
  assert.match(m[1],/ProseMirror-focused/);assert.match(m[1],/\.nt-pagina-titulo:focus\b/);
  assert.doesNotMatch(m[1],/button/);
  assert.match(css,/\.nt :focus-visible,\.nt-menu-bloco :focus-visible/,'o foco de botoes fora do editor continua');
});

function monta(){
  const dom=new JSDOM('<!doctype html><body><div id="nt"></div></body>',{runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  w.requestIdleCallback=f=>setTimeout(f,0);w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
  w.ResizeObserver=class{observe(){}disconnect(){}unobserve(){}};w.IntersectionObserver=class{observe(){}disconnect(){}unobserve(){}};
  w.toast=()=>{};w.smId=()=>'x';w.esc=s=>String(s??'');w.tela='notas';w.SM={};
  w.Range.prototype.getClientRects=()=>[];w.Range.prototype.getBoundingClientRect=()=>({top:0,left:0,right:0,bottom:0,width:0,height:0});
  w.document.elementFromPoint=()=>null;
  w.eval(fs.readFileSync(path.join(raiz,'vendor/tiptap.js'),'utf8'));
  // notas.js + notas2.js numa avaliacao so (const/let de topo ficam no mesmo escopo)
  w.eval(['build/notas.js','build/notas2.js'].map(f=>fs.readFileSync(path.join(raiz,f),'utf8')).join('\n')+'\n;window.ntEditor=ntEditor;window.ntBselMeta=ntBselMeta;window.ntBselPos=ntBselPos;window.ntBselBarAtualiza=ntBselBarAtualiza;window.ntCopiaBarra=ntCopiaBarra;window.ntToastDesfazer=ntToastDesfazer;')
  return w;
}
function abre(w,blocos){
  return w.eval(`(()=>{const c={pagina:'p1',lazy:new Map()};ntEditor(c,${JSON.stringify(blocos.map((conteudo,i)=>({id:'b'+i,conteudo})))},()=>{});document.getElementById('nt').appendChild(c.el);window.__c=c;return 1})()`);
}
const IMG={type:'image',attrs:{src:'./img/a.png'}};
function selecionaImagem(w){
  return w.eval(`(()=>{const e=__c.ed;let p=-1;e.state.doc.descendants((n,pos)=>{if(n.type.name==='image'&&p<0)p=pos});e.commands.setNodeSelection(p);return p})()`);
}
const tipos=w=>w.eval('__c.ed.getJSON().content.map(n=>n.type)');

test('2.16.0: Enter (PC) com imagem selecionada cria paragrafo abaixo e poe o cursor nele',{skip:pula,timeout:60000},async()=>{
  const w=monta();
  abre(w,[{type:'paragraph',content:[{type:'text',text:'antes'}]},IMG,{type:'paragraph',content:[{type:'text',text:'depois'}]}]);
  selecionaImagem(w);
  const antes=tipos(w);
  const r=w.eval(`(()=>{const v=__c.ed.view;const ev=new KeyboardEvent('keydown',{key:'Enter',keyCode:13,bubbles:true,cancelable:true});return {h:!!v.someProp('handleKeyDown',f=>f(v,ev)),pd:ev.defaultPrevented}})()`);
  assert.equal(r.h,true);assert.equal(r.pd,true);
  const depois=tipos(w);
  assert.equal(depois.length,antes.length+1);
  const i=depois.indexOf('image');
  assert.equal(depois[i+1],'paragraph');
  const sel=w.eval('(()=>{const s=__c.ed.state.selection;return {txt:s.$from.parent.type.name,vazio:s.$from.parent.content.size===0,node:!!s.node}})()');
  assert.equal(sel.txt,'paragraph');assert.equal(sel.vazio,true);assert.equal(sel.node,false);
  w.close();
});

test('2.16.0: teclado virtual do Android (keyCode 229 + beforeinput insertParagraph) cria um unico paragrafo',{skip:pula,timeout:60000},async()=>{
  const w=monta();
  abre(w,[{type:'paragraph',content:[{type:'text',text:'antes'}]},IMG]);
  selecionaImagem(w);
  const n0=tipos(w).length;
  const r=w.eval(`(()=>{const v=__c.ed.view;
    const kd=new KeyboardEvent('keydown',{key:'Unidentified',keyCode:229,bubbles:true,cancelable:true});
    const hk=!!v.someProp('handleKeyDown',f=>f(v,kd));
    const bi=new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true});
    const hb=!!v.someProp('handleDOMEvents',h=>h.beforeinput&&h.beforeinput(v,bi));
    return {hk,hb,pd:bi.defaultPrevented}})()`);
  assert.equal(r.hk,false,'keydown 229 nao decide nada (pode ser qualquer tecla)');
  assert.equal(r.hb,true);assert.equal(r.pd,true);
  assert.equal(tipos(w).length,n0+1);
  // segundo beforeinput ja sem imagem selecionada: nao duplica
  const dup=w.eval(`(()=>{const v=__c.ed.view;const bi=new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true});return !!v.someProp('handleDOMEvents',h=>h.beforeinput&&h.beforeinput(v,bi))})()`);
  assert.equal(dup,false);assert.equal(tipos(w).length,n0+1);
  // insertLineBreak tambem; outros tipos nao
  selecionaImagem(w);
  const outro=w.eval(`(()=>{const v=__c.ed.view;const bi=new InputEvent('beforeinput',{inputType:'insertText',data:'a',bubbles:true,cancelable:true});return !!v.someProp('handleDOMEvents',h=>h.beforeinput&&h.beforeinput(v,bi))})()`);
  assert.equal(outro,false);
  const lb=w.eval(`(()=>{const v=__c.ed.view;const bi=new InputEvent('beforeinput',{inputType:'insertLineBreak',bubbles:true,cancelable:true});return !!v.someProp('handleDOMEvents',h=>h.beforeinput&&h.beforeinput(v,bi))})()`);
  assert.equal(lb,true);
  w.close();
});

// ===== 2.17.0: barras flutuantes inferiores nunca se sobrepoem =====
test('2.17.0: CSS da pilha inferior — coluna no celular, lado a lado no PC, gap 8px, barras sem posicao propria, aviso global acima',()=>{
  const css=fs.readFileSync(path.join(raiz,'build/notas.css'),'utf8');
  const g=(re)=>{const m=css.match(re);assert.ok(m,'regra ausente: '+re);return m[0]};
  const pilha=g(/\n\.nt-pilha\{[^}]*\}/);
  assert.match(pilha,/position:fixed/);assert.match(pilha,/flex-direction:column-reverse/);assert.match(pilha,/gap:8px/);
  assert.match(pilha,/bottom:var\(--nt-pilha-base\)/);
  assert.match(g(/--nt-pilha-base:[^}]*\}/),/var\(--kb,0px\)[^;]*var\(--navh,env\(safe-area-inset-bottom/);
  assert.match(g(/\.nt-pilha \.nt-bsel-bar,\.nt-pilha \.nt-copia-bar\{[^}]*\}/),/position:static;transform:none/);
  assert.match(g(/@media\(min-width:900px\) and \(pointer:fine\)\{\.nt-pilha\{[^}]*\}\}/),/flex-direction:row;flex-wrap:wrap-reverse/);
  const toast=g(/body\.nt-pilha-on \.toast[^{]*\{[^}]*\}/);
  assert.match(toast,/\.nl-toast/);assert.match(toast,/var\(--nt-pilha-h,0px\) \+ 8px/);
});

const FOTO=[{src:'./img/a.png',el:null}];
function pilhaMonta(){
  const w=monta();
  abre(w,[{type:'paragraph',content:[{type:'text',text:'um'}]},{type:'paragraph',content:[{type:'text',text:'dois'}]}]);
  return w;
}
const selBlocos=w=>w.eval(`(()=>{const c=__c;c.selMultiMode=true;c.ed.view.dispatch(ntBselMeta(c.ed.state.tr,[0,c.ed.state.doc.firstChild.nodeSize]));ntBselBarAtualiza(c);return ntBselPos(c.ed.state).length})()`);
const estado=w=>JSON.parse(w.eval(`JSON.stringify((()=>{const p=document.getElementById('nt_pilha');return {pilhas:document.querySelectorAll('#nt_pilha').length,
  filhos:p?[...p.children].map(e=>e.id):[],soltas:['nt_bsel_bar','nt_copia_bar','nt_toast_undo'].filter(i=>{const e=document.getElementById(i);return e&&e.parentNode!==p}),
  fixoInline:[...document.querySelectorAll('#nt_pilha > *')].some(e=>/position:\\s*fixed/.test(e.getAttribute('style')||'')),
  on:document.body.classList.contains('nt-pilha-on'),h:document.documentElement.style.getPropertyValue('--nt-pilha-h')}})())`));

test('2.17.0: selecao de blocos + aviso de fotos copiadas ficam no mesmo contentor e nao se sobrepoem',{skip:pula,timeout:60000},async()=>{
  const w=pilhaMonta();
  assert.ok(selBlocos(w)>=1);
  w.eval(`ntCopiaBarra(${JSON.stringify(FOTO)})`);
  const e=estado(w);
  assert.equal(e.pilhas,1);assert.deepEqual(e.filhos.sort(),['nt_bsel_bar','nt_copia_bar']);assert.deepEqual(e.soltas,[]);
  assert.equal(e.on,true);
  w.close();
});

test('2.17.0: aviso de fotos + Desfazer (fallback) e as tres juntas; contentor se esvazia quando as barras saem',{skip:pula,timeout:60000},async()=>{
  const w=pilhaMonta();
  w.eval(`ntCopiaBarra(${JSON.stringify(FOTO)});ntToastDesfazer('Blocos apagados.',()=>{})`);
  let e=estado(w);
  assert.deepEqual(e.filhos.sort(),['nt_copia_bar','nt_toast_undo']);assert.deepEqual(e.soltas,[]);assert.equal(e.fixoInline,false);
  selBlocos(w);
  e=estado(w);
  assert.deepEqual(e.filhos.sort(),['nt_bsel_bar','nt_copia_bar','nt_toast_undo']);assert.deepEqual(e.soltas,[]);assert.equal(e.pilhas,1);
  // altura medida (jsdom nao tem layout: simula) vai para --nt-pilha-h, usada pelo aviso global e pelo Laudos
  w.eval(`Object.defineProperty(document.getElementById('nt_pilha'),'offsetHeight',{configurable:true,get:()=>132});document.getElementById('nt_pilha')._aj()`);
  assert.equal(estado(w).h,'132px');
  await new Promise(r=>setTimeout(r,10));
  w.eval(`document.getElementById('nt_copia_bar').remove();document.getElementById('nt_toast_undo').remove();document.getElementById('nt_bsel_bar').remove()`);
  await new Promise(r=>setTimeout(r,10));
  e=estado(w);
  assert.equal(e.on,false);assert.equal(e.h,'0px');
  // reabrir uma barra reaproveita o mesmo contentor
  w.eval(`ntCopiaBarra(${JSON.stringify(FOTO)})`);
  assert.equal(estado(w).pilhas,1);
  w.close();
});