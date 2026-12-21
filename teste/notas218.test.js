// Radio 2.18.0: toggles SVG, alça sem sobrepor toggle, ícone de imagem após cor,
// inserção na posição exata do cursor (inclusive depth === 0 / NodeSelection) e arraste fácil de imagem.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');

let JSDOM = null;
try { ({ JSDOM } = require(process.env.JSDOM_PATH || 'jsdom')); } catch (e) {}
const pula = JSDOM ? false : 'jsdom nao instalado (npm i jsdom@24)';

test('2.18.0: toggles usam SVG (sem emoji/U+25B6 no CSS, Notas e Atlas) e content-visibility off no iOS', () => {
  const css = ler('build/notas.css');
  const notas = ler('build/notas.js');
  const atlas = ler('atlas/atlas-app.js');
  assert.doesNotMatch(css, /\\25B6/, 'notas.css nao deve usar ::after \\25B6');
  assert.match(css, /\.nt-seta-ic\{/);
  assert.match(css, /:root\[data-os="apple"\] \.nt-pm > \[data-type="details"\]:not\(\.is-open\)\{content-visibility:visible\}/);
  assert.match(notas, /NT_SETA_SVG=/);
  assert.match(notas, /tg\.innerHTML=NT_SETA_SVG/);
  assert.doesNotMatch(notas, /tg\.textContent='▶'/);
  assert.doesNotMatch(atlas, /<span class="atl-seta"[^>]*>▶<\/span>/);
  assert.equal((atlas.match(/class="nt-seta-ic"/g) || []).length, 3);
});

test('2.18.0: alça não força 44px no celular nem sobrepõe a seta do toggle', () => {
  const css = ler('build/notas.css');
  const notas = ler('build/notas.js');
  const m = css.match(/@media\(max-width:700px\),\(pointer:coarse\)\{([\s\S]*?)\n\}/);
  assert.ok(m, 'media query de toque ausente');
  const regra44 = m[1].match(/([^{]+)\{[^}]*min-height:44px;min-width:44px[^}]*\}/);
  assert.ok(regra44, 'regra de alvos 44px ausente');
  assert.doesNotMatch(regra44[1], /\.nt-alca/, 'nt-alca nao pode ter min-width:44px no celular');
  assert.match(m[1], /body \.nt-alca\{width:22px;min-width:22px;height:32px;min-height:32px\}/);
  assert.match(css, /\.nt-pm \.nt-seta::before\{content:"";position:absolute;top:0;bottom:0;left:-4px;width:4px\}/);
  assert.match(css, /\.atl-ed-host \.nt-pm\{padding-left:26px\}/);
  assert.match(notas, /Math\.max\(0,lista-rc\.left-alW-4\)/);
});

test('2.18.0: barra de formatação coloca ícone de imagem logo após cor do texto', () => {
  const notas = ler('build/notas.js');
  const m = notas.match(/const NT_BARRA=\[([\s\S]*?)\];/);
  assert.ok(m, 'NT_BARRA ausente');
  const ids = [...m[1].matchAll(/\['([^']+)',/g)].map(x => x[1]);
  const iCor = ids.indexOf('cor');
  const iImg = ids.indexOf('imagem');
  assert.ok(iCor >= 0 && iImg === iCor + 1, `esperava imagem logo apos cor (${ids.join(',')})`);
});

function monta() {
  const dom = new JSDOM('<!doctype html><body><div id="nt"></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.requestIdleCallback = f => setTimeout(f, 0);
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
  w.toast = () => {};
  w.smId = () => 'x';
  w.esc = s => String(s ?? '');
  w.tela = 'notas';
  w.SM = {};
  w.scrollBy = () => {};
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
  w.document.elementFromPoint = () => null;
  w.eval(fs.readFileSync(path.join(raiz, 'vendor/tiptap.js'), 'utf8'));
  w.eval(['build/notas.js', 'build/notas2.js'].map(f => fs.readFileSync(path.join(raiz, f), 'utf8')).join('\n')
    + '\n;window.ntEditor=ntEditor;window.ntPontoImagem=ntPontoImagem;window.ntAplicarDrop=ntAplicarDrop;window.ntTglAreaLivre=ntTglAreaLivre;');
  return w;
}

test('2.18.0: ntPontoImagem insere na fileira/bloco selecionado mesmo com depth 0 e NodeSelection', { skip: pula, timeout: 60000 }, () => {
  const w = monta();
  const res = w.eval(`(()=>{
    const c={pagina:'p1',lazy:new Map()};
    const blocos=[
      {id:'b0',conteudo:{type:'paragraph',content:[{type:'text',text:'p1'}]}},
      {id:'b1',conteudo:{type:'image',attrs:{src:'./img/a.png'}}},
      {id:'b2',conteudo:{type:'paragraph',content:[{type:'text',text:'p2'}]}},
      {id:'b3',conteudo:{type:'paragraph',content:[{type:'text',text:'p3'}]}},
    ];
    ntEditor(c,blocos,()=>{});
    document.getElementById('nt').appendChild(c.el);
    const e=c.ed;
    let imgPos=-1;
    e.state.doc.descendants((n,p)=>{if(n.type.name==='image'&&imgPos<0)imgPos=p});
    e.commands.setNodeSelection(imgPos);
    const sel=e.state.selection;
    const pFromTo=ntPontoImagem(e.state,sel.to,e.view);
    const pFromSel=ntPontoImagem(e.state,sel.from,e.view);
    const wrap=c.el.querySelector('.nt-img-wrap');
    const setaSvg=!!c.el.querySelector('.nt-seta');
    return {imgPos,selTo:sel.to,docEnd:e.state.doc.content.size,pFromTo,pFromSel,draggable:wrap?.draggable,setaSvg};
  })()`);
  assert.ok(res.pFromTo === res.selTo && res.pFromTo < res.docEnd, 'depth 0 com sel.to nao deve cair no fim do doc');
  assert.equal(res.pFromSel, res.selTo, 'depth 0 com sel.from de NodeSelection deve inserir logo apos o no');
  assert.equal(res.draggable, true, 'imagem deve ser arrastavel no desktop');
  w.close();
});

test('2.18.0: ntPontoImagem dentro de toggle mantem imagem dentro dele e ntTglAreaLivre vazio retorna false', { skip: pula, timeout: 60000 }, () => {
  const w = monta();
  const res = w.eval(`(()=>{
    const c={pagina:'p1',lazy:new Map()};
    const blocos=[
      {id:'b0',conteudo:{type:'details',attrs:{id:'t1'},content:[
        {type:'detailsSummary',content:[{type:'text',text:'Titulo'}]},
        {type:'detailsContent',content:[
          {type:'image',attrs:{src:'./img/a.png'}},
          {type:'paragraph',content:[{type:'text',text:'depois inside'}]}
        ]}
      ]}},
      {id:'b1',conteudo:{type:'paragraph',content:[{type:'text',text:'fora'}]}}
    ];
    ntEditor(c,blocos,()=>{});
    document.getElementById('nt').appendChild(c.el);
    const e=c.ed;
    let imgPos=-1;
    e.state.doc.descendants((n,p)=>{if(n.type.name==='image'&&imgPos<0)imgPos=p});
    e.commands.setNodeSelection(imgPos);
    const sel=e.state.selection;
    const p=ntPontoImagem(e.state,sel.to,e.view);
    const pai=e.state.doc.resolve(p).parent.type.name;
    const smVazio=document.createElement('summary');
    const livreVazio=ntTglAreaLivre(smVazio,200,10);
    return {pai,p,selTo:sel.to,livreVazio};
  })()`);
  assert.equal(res.pai, 'detailsContent', 'imagem deve continuar dentro do toggle');
  assert.equal(res.p, res.selTo);
  assert.equal(res.livreVazio, false, 'summary vazio deve permitir edicao ao tocar');
  w.close();
});

test('2.18.0: toggle renderiza SVG sem bloquear clique e long-press touch move imagem', { skip: pula, timeout: 60000 }, async () => {
  const w = monta();
  const res = await w.eval(`(async()=>{
    const c={pagina:'p1',lazy:new Map()};
    const blocos=[
      {id:'b0',conteudo:{type:'paragraph',content:[{type:'text',text:'topo'}]}},
      {id:'b1',conteudo:{type:'details',attrs:{id:'t1'},content:[
        {type:'detailsSummary',content:[{type:'text',text:'Titulo'}]},
        {type:'detailsContent',content:[{type:'paragraph',content:[{type:'text',text:'dentro'}]}]},
      ]}},
      {id:'b2',conteudo:{type:'image',attrs:{src:'./img/a.png'}}},
      {id:'b3',conteudo:{type:'paragraph',content:[{type:'text',text:'meio'}]}},
      {id:'b4',conteudo:{type:'paragraph',content:[{type:'text',text:'fim'}]}},
    ];
    ntEditor(c,blocos,()=>{});
    document.getElementById('nt').appendChild(c.el);
    const seta=c.el.querySelector('.nt-seta');
    const temSvg=!!seta?.querySelector('svg.nt-seta-ic');
    const det=c.el.querySelector('[data-type="details"]');
    seta.click();
    const abriu=det.classList.contains('is-open');
    const wrap=c.el.querySelector('.nt-img-wrap');
    const mkTouch=(type,x,y)=>{
      const ev=new Event(type,{bubbles:true,cancelable:true});
      ev.touches=type==='touchend'||type==='touchcancel'?[]:[{clientX:x,clientY:y}];
      ev.changedTouches=[{clientX:x,clientY:y}];
      return ev;
    };
    wrap.dispatchEvent(mkTouch('touchstart',50,50));
    await new Promise(r=>setTimeout(r,380));
    const arrastando=wrap.classList.contains('nt-img-arrastando');
    const selNode=c.ed.state.selection.node?.type?.name||null;
    const temFantasma=!!document.querySelector('.nt-img-fantasma');
    // Simula soltar antes do primeiro bloco usando ntAplicarDrop diretamente
    wrap.dispatchEvent(mkTouch('touchcancel',50,50));
    const fechouDrag=!wrap.classList.contains('nt-img-arrastando')&&!document.querySelector('.nt-img-fantasma');
    let imgPos=-1;c.ed.state.doc.descendants((n,p)=>{if(n.type.name==='image'&&imgPos<0)imgPos=p});
    const noImg=c.ed.state.doc.nodeAt(imgPos);
    ntAplicarDrop(c,[noImg],false,{tipo:'bloco',modo:'antes',pos:0,indent:0},[imgPos]);
    const tipos=c.ed.getJSON().content.map(n=>n.type);
    return {temSvg,abriu,arrastando,selNode,temFantasma,fechouDrag,primeiroTipo:tipos[0]};
  })()`);
  assert.equal(res.temSvg, true);
  assert.equal(res.abriu, true);
  assert.equal(res.arrastando, true);
  assert.equal(res.selNode, 'image');
  assert.equal(res.temFantasma, true);
  assert.equal(res.fechouDrag, true);
  assert.equal(res.primeiroTipo, 'image');
  w.close();
});
