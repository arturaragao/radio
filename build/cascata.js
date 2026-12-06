// 1.89.0: seletor em cascata "Selecionar temas" (Estudar e Flashcards usam o mesmo componente).
// Colunas à direita no mouse (passar o mouse abre; clique marca e não fecha); no toque, 1º toque abre o nível e 2º marca; ≤600px vira painel que desliza.
// A seleção continua sendo a da árvore (fl.sel.c / fcTemas) via selEstado/selToggle: o componente só desenha e chama cfg.toggle.
const CAS={},casSt={id:null,path:[],foco:null,toque:false};let casT=null;
// ---- lógica pura (testada em teste/cascata.test.js) ----
function casMapa(cfg){
  if(cfg._m)return cfg._m;
  const m={},v=(n,d)=>{m[cfg.key(n)]={n,d};cfg.kids(n).forEach(c=>v(c,d+1))};
  cfg.raiz.forEach(n=>v(n,0));return cfg._m=m}
// colunas visíveis: a 1ª com as grandes áreas; cada nó aberto no caminho acrescenta a coluna dos filhos dele
function casCols(cfg,path){
  const cols=[{nivel:0,nos:cfg.raiz}],m=casMapa(cfg);
  path.forEach((k,i)=>{const e=m[k];if(!e)return;const ks=cfg.kids(e.n);if(ks.length)cols.push({nivel:i+1,nos:ks,pai:k})});
  return cols}
// toque: linha com filhos que ainda não está aberta só abre; no mouse (ou 2º toque, ou linha sem filhos) marca
const casAcao=(path,nivel,key,temFilhos,toque)=>toque&&temFilhos&&path[nivel]!==key?'abrir':'marcar';
// caminho depois de abrir/passar o mouse numa linha: com filhos abre o nível seguinte; sem filhos fecha os níveis abaixo
const casPathPara=(path,nivel,key,temFilhos)=>temFilhos?[...path.slice(0,nivel),key]:path.slice(0,nivel);
const casIgual=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const casResumo=(n,uni,nTemas)=>nTemas?`${n} ${n===1?uni[0]:uni[1]} · ${nTemas} ${nTemas===1?'tema':'temas'}`:'Nada marcado';
// ---- configurações (cada aba entrega a sua) ----
function casCfgEst(){
  const {raiz,nm,kids}=arvRaizEstudar();
  return {raiz,nm,kids,key:n=>n.k,ct:n=>n.ids.size,est:k=>selEstado(fl.sel.c,k),sel:()=>fl.sel.c,toggle:k=>setSelC(k),
    resumo:()=>casResumo(filtrar().length,['questão','questões'],fl.sel.c.length)}}
function casCfgFc(areas,sem){
  const raiz=areas.map(ao=>({...ao,kids:ao.temas.map(to=>({...to,kids:to.subs.map(so=>({...so,kids:[]}))}))}));
  if(sem.n)raiz.push({k:'__sem__',label:'Sem tema',nm:'Sem tema',...sem,kids:[]});
  return {raiz,nm:n=>n.nm||n.label,kids:n=>n.kids,key:n=>n.k,ct:n=>n.n,est:k=>selEstado([...fcTemas],k),sel:()=>[...fcTemas],toggle:k=>fcTemaMarca(k),
    resumo:()=>casResumo(fcAtivos().filter(fcFiltroOk).length,['cartão','cartões'],fcTemas.size)}}
// ---- HTML ----
// pai=true: linha "Tudo em X" no topo do painel de filhos (só aparece no celular, onde a coluna do pai fica escondida)
function casLinha(cfg,n,nivel,abertoK,focoK,pai){
  const k=cfg.key(n),kids=cfg.kids(n),est=cfg.est(k),on=est==='on';
  return `<div class="cas-row ${pai?'cas-pai':''} ${on?'on':''} ${abertoK===k?'ab':''}" role="menuitemcheckbox" aria-checked="${on?'true':est==='part'?'mixed':'false'}"${kids.length&&!pai?` aria-haspopup="true" aria-expanded="${abertoK===k}"`:''} tabindex="${focoK===k&&!pai?0:-1}" data-k="${esc(k)}" data-n="${nivel}"><span class="ck ${est}"></span><span class="nm">${pai?'Tudo em ':''}${esc(cfg.nm(n,nivel))}</span><span class="ct">${cfg.ct(n)}</span>${kids.length&&!pai?'<i aria-hidden="true">▸</i>':'<i aria-hidden="true"></i>'}</div>`}
function casMenu(id){
  const cfg=CAS[id],cols=casCols(cfg,casSt.path),cur=cols.length-1,m=casMapa(cfg);
  const colH=c=>`<div class="cas-col ${c.nivel===cur?'cur':''}" role="menu" data-n="${c.nivel}">${c.nivel?`<button type="button" class="cas-volta" onclick="casVolta()">‹ Voltar <span>${esc(cfg.nm(m[c.pai].n,c.nivel-1))}</span></button>${casLinha(cfg,m[c.pai].n,c.nivel-1,casSt.path[c.nivel-1],casSt.foco,true)}`:''}${c.nos.map(n=>casLinha(cfg,n,c.nivel,casSt.path[c.nivel],casSt.foco)).join('')}</div>`;
  return `<div class="cas-fundo" onclick="casFecha()"></div><div class="cas-menu" role="dialog" aria-label="Selecionar temas"><div class="cas-cols">${cols.map(colH).join('')}</div><div class="cas-rod"><span class="cas-res" aria-live="polite">${esc(cfg.resumo())}</span><button type="button" class="b" onclick="casFecha()">Pronto</button></div></div>`}
function casHtml(id,cfg){
  CAS[id]=cfg;const ab=casSt.id===id,nT=cfg.sel().length;
  return `<div class="cas" id="cas_${id}"><button type="button" class="b s cas-btn" aria-haspopup="menu" aria-expanded="${ab}" onclick="casAbreFecha('${id}')">Selecionar temas${nT?` · ${nT}`:''} <span aria-hidden="true">▾</span></button>${ab?casMenu(id):''}</div>`}
// ---- interação (DOM) ----
const casEl=()=>casSt.id&&document.getElementById('cas_'+casSt.id);
// trocou de aba com o menu aberto: o elemento sumiu, então o estado volta a fechado
const casAtivo=()=>{if(casSt.id&&!casEl()){casSt.id=null;casSt.path=[];casSt.foco=null}return !!casSt.id};
function casScrolls(){const e=casEl();return e?[...e.querySelectorAll('.cas-col')].map(c=>[c.dataset.n,c.scrollTop]):[]}
function casRestaura(sc){const e=casEl();if(!e)return;sc.forEach(([n,t])=>{const c=e.querySelector(`.cas-col[data-n="${n}"]`);if(c)c.scrollTop=t});casAjusta()}
// menu que não cabe à direita desloca-se para a esquerda (colunas com rolagem própria seguem pelo max-height)
function casAjusta(){
  const e=casEl(),m=e&&e.querySelector('.cas-menu');if(!m)return;
  m.style.transform='';if(window.innerWidth<=600)return;
  const r=m.getBoundingClientRect(),lim=window.innerWidth-8;
  if(r.right>lim)m.style.transform=`translateX(${Math.max(lim-r.right,8-r.left)}px)`}
function casFoca(){const e=casEl();if(!e)return;const r=[...e.querySelectorAll('.cas-row:not(.cas-pai)')].find(x=>x.dataset.k===casSt.foco);if(r)r.focus({preventScroll:true})}
// repinta só o menu (passar o mouse não refaz a página inteira)
function casAtualiza(foca){
  const e=casEl();if(!e)return;const sc=casScrolls(),m=e.querySelector('.cas-menu'),f=e.querySelector('.cas-fundo');
  if(f)f.remove();if(m)m.remove();e.insertAdjacentHTML('beforeend',casMenu(casSt.id));casRestaura(sc);if(foca)casFoca()}
function casAbreFecha(id){
  if(casSt.id===id){casFecha();return}
  const cfg=CAS[id];casSt.id=id;casSt.path=[];casSt.foco=cfg.raiz.length?cfg.key(cfg.raiz[0]):null;render();casFoca();casAjusta()}
function casFecha(){
  const id=casSt.id;if(!id)return;casSt.id=null;casSt.path=[];casSt.foco=null;clearTimeout(casT);render();
  const b=document.querySelector(`#cas_${id} .cas-btn`);if(b)b.focus({preventScroll:true})}
function casVolta(){casSt.path=casSt.path.slice(0,-1);const k=casSt.path.at(-1);if(k)casSt.foco=k;casAtualiza(true)}
function casLinhaDe(el){const r=el&&el.closest&&el.closest('.cas-row');if(!r||!casAtivo())return null;const cfg=CAS[casSt.id],e=casMapa(cfg)[r.dataset.k];return e?{r,cfg,k:r.dataset.k,nivel:+r.dataset.n,kids:cfg.kids(e.n).length>0}:null}
function casClique(L){
  const a=casAcao(casSt.path,L.nivel,L.k,L.kids,casSt.toque);casSt.foco=L.k;
  if(a==='abrir'){casSt.path=casPathPara(casSt.path,L.nivel,L.k,L.kids);casAtualiza(true);return}
  const sc=casScrolls();L.cfg.toggle(L.k);casRestaura(sc);casFoca()}
function casTecla(e){
  if(!casAtivo())return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();casFecha();return}
  const L=casLinhaDe(e.target);
  if(!L){if(e.key==='ArrowDown'&&e.target.closest&&e.target.closest('.cas-btn')){e.preventDefault();e.stopPropagation();casFoca()}return}
  const col=L.r.parentElement,rows=[...col.querySelectorAll('.cas-row:not(.cas-pai)')],i=rows.indexOf(L.r),mv=r=>{if(r){casSt.foco=r.dataset.k;casFoca()}};
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();e.stopPropagation();mv(rows[i+(e.key==='ArrowDown'?1:-1)])}
  else if(e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();if(L.kids){casSt.path=casPathPara(casSt.path,L.nivel,L.k,true);casAtualiza(false);const c=casEl().querySelector(`.cas-col[data-n="${L.nivel+1}"] .cas-row:not(.cas-pai)`);if(c){casSt.foco=c.dataset.k;casFoca()}}}
  else if(e.key==='ArrowLeft'){e.preventDefault();e.stopPropagation();if(L.nivel>0){const pk=casSt.path[L.nivel-1];casSt.path=casSt.path.slice(0,L.nivel);casSt.foco=pk;casAtualiza(true)}}
  else if(e.key===' '||e.key==='Enter'){e.preventDefault();e.stopPropagation();const t=casSt.toque;casSt.toque=false;casClique(L);casSt.toque=t}}
if(typeof document!=='undefined'&&typeof document.addEventListener==='function'&&!window.__casOk){
  window.__casOk=1;casSt.toque=!!(window.matchMedia&&matchMedia('(hover: none)').matches);
  document.addEventListener('pointerdown',e=>{casSt.toque=e.pointerType==='touch'||e.pointerType==='pen';clearTimeout(casT)},true);   // abrir pendente não pode refazer o DOM entre o apertar e o soltar do clique
  document.addEventListener('mouseover',e=>{
    if(casSt.toque)return;const L=casLinhaDe(e.target);if(!L){clearTimeout(casT);return}
    const np=casPathPara(casSt.path,L.nivel,L.k,L.kids);if(casIgual(np,casSt.path))return;
    clearTimeout(casT);casT=setTimeout(()=>{if(!casSt.id)return;casSt.path=np;casAtualiza(false)},80)});
  document.addEventListener('click',e=>{
    if(!casAtivo())return;const L=casLinhaDe(e.target);
    if(L){casClique(L);return}
    if(!e.target.closest('.cas'))casFecha()},true);   // captura: decide antes de qualquer onclick refazer o DOM do alvo
  document.addEventListener('keydown',casTecla,true);
  window.addEventListener('resize',()=>casAjusta());
}
