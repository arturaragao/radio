// 1.89.0: lógica do seletor em cascata (build/cascata.js) com árvore fictícia, sem navegador.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../fonte/artefato-app.js'),'utf8');
const src=fs.readFileSync(path.join(__dirname,'../build/cascata.js'),'utf8');
const J=v=>JSON.parse(JSON.stringify(v));
function trecho(fonte,inicio,fim){const i=fonte.indexOf(inicio),j=fonte.indexOf(fim,i);assert.ok(i>=0&&j>i,'Trecho ausente: '+inicio);return fonte.slice(i,j)}

// árvore fictícia: A > (a1 > a1x, a2), B (sem filhos)
const no=(k,nm,kids=[])=>({k,nm,kids,n:1});
const arvore=()=>[no('a|','Área A',[no('a|a1|','Tema a1',[no('a|a1|a1x','Sub a1x')]),no('a|a2|','Tema a2')]),no('b|','Área B')];
function novo(){
  const c={esc:s=>String(s??'').replaceAll('"','&quot;'),clearTimeout,window:{__casOk:1},render(){c.nRender++},nRender:0,sel:[],
    document:{getElementById:()=>({querySelectorAll:()=>[],querySelector:()=>null,insertAdjacentHTML(){}}),querySelector:()=>null}};
  const x=vm.createContext(c);
  vm.runInContext(trecho(app,'function selEstado(','function arvNos('),x);
  vm.runInContext(src+';this.api={casSt,CAS,casMapa,casCols,casAcao,casPathPara,casIgual,casResumo,casHtml,casClique,casTecla,casFecha,casAbreFecha}',x);
  const cfg={raiz:arvore(),key:n=>n.k,nm:n=>n.nm,kids:n=>n.kids,ct:n=>n.n,est:k=>x.selEstado(c.sel,k),sel:()=>c.sel,toggle:k=>{c.sel=x.selToggle(c.sel,k)},resumo:()=>x.api.casResumo(7,['cartão','cartões'],c.sel.length)};
  return {c,x,cfg,api:x.api};
}
const busca=(ns,k)=>{for(const n of ns){if(n.k===k)return n;const r=busca(n.kids,k);if(r)return r}};
const L=(cfg,k,nivel)=>({r:null,cfg,k,nivel,kids:cfg.kids(busca(cfg.raiz,k)).length>0});

test('colunas: a raiz mais uma coluna por nível aberto; linha sem filhos fecha os níveis abaixo',()=>{
  const {cfg,api}=novo();
  assert.deepEqual(J(api.casCols(cfg,[]).map(c=>c.nos.length)),[2]);
  assert.deepEqual(J(api.casCols(cfg,['a|']).map(c=>c.nos.length)),[2,2]);
  assert.deepEqual(J(api.casCols(cfg,['a|','a|a1|']).map(c=>c.nos.map(n=>n.k)).at(-1)),['a|a1|a1x']);
  assert.deepEqual(api.casCols(cfg,['a|','a|a2|']).length,2,'tema sem filhos não abre coluna');
  assert.deepEqual(J(api.casPathPara(['a|','a|a1|'],1,'a|a2|',false)),['a|']);
  assert.deepEqual(J(api.casPathPara(['a|'],1,'a|a1|',true)),['a|','a|a1|']);
  assert.equal(api.casResumo(1,['cartão','cartões'],1),'1 cartão · 1 tema');
  assert.equal(api.casResumo(142,['cartão','cartões'],3),'142 cartões · 3 temas');
  assert.equal(api.casResumo(9,['cartão','cartões'],0),'Nada marcado');
});

test('mouse: clique marca em vários níveis sem fechar o menu; marcar a área absorve e mostra parcial',()=>{
  const {c,cfg,api}=novo();
  api.CAS.t=cfg;api.casSt.id='t';api.casSt.toque=false;
  api.casClique(L(cfg,'a|a1|',1));api.casClique(L(cfg,'b|',0));
  assert.deepEqual(J(c.sel),['a|a1|','b|']);assert.equal(api.casSt.id,'t','menu continua aberto');
  assert.equal(cfg.est('a|'),'part');assert.equal(cfg.est('a|a1|a1x'),'on');
  api.casClique(L(cfg,'a|',0));
  assert.deepEqual(J(c.sel).sort(),['a|','b|']);assert.equal(cfg.est('a|a2|'),'on');
  api.casClique(L(cfg,'a|a2|',1));assert.deepEqual(J(c.sel).sort(),['a|','b|'],'filho de área marcada não muda');
  assert.equal(api.casSt.id,'t');
});

test('toque: 1º toque numa linha com filhos abre o nível, 2º marca; sem filhos marca no 1º',()=>{
  const {c,cfg,api}=novo();
  api.CAS.t=cfg;api.casSt.id='t';api.casSt.toque=true;api.casSt.path=[];
  api.casClique(L(cfg,'a|',0));
  assert.deepEqual(J(c.sel),[]);assert.deepEqual(J(api.casSt.path),['a|']);
  api.casClique(L(cfg,'a|',0));
  assert.deepEqual(J(c.sel),['a|']);assert.deepEqual(J(api.casSt.path),['a|'],'continua aberto');
  api.casClique(L(cfg,'b|',0));assert.deepEqual(J(c.sel),['a|','b|'],'sem filhos marca direto');
  assert.equal(api.casAcao(['a|'],1,'a|a1|',true,true),'abrir');
  assert.equal(api.casAcao(['a|'],1,'a|a1|',true,false),'marcar');
});

test('Esc fecha o menu e mantém a seleção',()=>{
  const {c,cfg,api}=novo();
  api.CAS.t=cfg;api.casSt.id='t';api.casSt.path=['a|'];c.sel=['b|'];
  let evitou=0;
  api.casTecla({key:'Escape',target:{closest:()=>null},preventDefault(){evitou++},stopPropagation(){}});
  assert.equal(api.casSt.id,null);assert.deepEqual(J(api.casSt.path),[]);assert.deepEqual(J(c.sel),['b|']);assert.equal(evitou,1);
  // fechado: tecla não faz nada
  api.casTecla({key:'Escape',target:{closest:()=>null},preventDefault(){evitou++},stopPropagation(){}});assert.equal(evitou,1);
});

test('HTML: botão mostra a contagem de temas; menu aberto traz colunas, ▸, aria e resumo',()=>{
  const {c,cfg,api}=novo();
  let h=api.casHtml('t',cfg);
  assert.match(h,/Selecionar temas <span/);assert.ok(!h.includes('cas-menu'));
  c.sel=['a|a1|'];api.casSt.id='t';api.casSt.path=['a|'];h=api.casHtml('t',cfg);
  assert.match(h,/Selecionar temas · 1/);assert.match(h,/class="cas-menu"/);
  assert.equal((h.match(/class="cas-col /g)||[]).length,2);
  assert.match(h,/data-k="a\|"[^>]*data-n="0"/);assert.match(h,/aria-checked="mixed"[^>]*data-k="a\|"/);
  assert.match(h,/aria-checked="true"[^>]*data-k="a\|a1\|"/);
  assert.match(h,/<i aria-hidden="true">▸<\/i>/);assert.match(h,/7 cartões · 1 tema/);assert.match(h,/Pronto/);
});
