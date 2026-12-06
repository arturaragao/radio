// ===== Reordenar cartões arrastando (pedido do Artur, 22/10/2026) =====
// Segurar ~400 ms num cartão (mouse ou toque) e arrastar para onde quiser; a ordem fica em cfg.ordemCartoes[aba]
// e sincroniza entre aparelhos junto com o resto do cfg (persist('_est')). Só mexe nos .card irmãos (mesmo pai).
const LY_HOLD=400;
let lyEngole=0;   // 1 = o próximo clique (logo após soltar o cartão) é engolido
const lyNorm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[0-9]+/g,'').replace(/[^a-z]+/g,' ').trim().slice(0,40);
// pais que têm 2+ cartões .card como filhos diretos (e os cartões deles)
function lyGrupos(){
  const app=document.getElementById('app'),ps=new Set(),gs=[];
  if(!app)return gs;
  app.querySelectorAll('.card').forEach(c=>{const p=c.parentElement;if(p&&!ps.has(p)){ps.add(p);const cs=[...p.children].filter(x=>x.classList.contains('card'));if(cs.length>1)gs.push({p,cs})}});
  return gs;
}
// chave estável de cada cartão (data-ordem > id > 1º título/.kick sem números > índice); repetidas ganham sufixo
function lyChaves(gs){
  const m=new Map(),vistas={};let i=0;
  gs.forEach(g=>g.cs.forEach(c=>{
    let k=c.dataset.ordem||c.id||'';
    if(!k){const t=c.querySelector('h2,h3,.kick,h4');k=lyNorm(t&&t.textContent)}
    if(!k)k='i'+i;i++;
    vistas[k]=(vistas[k]||0)+1;if(vistas[k]>1)k+='#'+vistas[k];
    m.set(c,k)}));
  return m;
}
// reaplica a ordem salva da aba atual (chamado depois de cada render, via MutationObserver)
function lyAplica(){
  if(tela==='quiz'||tela==='fim')return;
  const ord=cfg.ordemCartoes&&cfg.ordemCartoes[tela];if(!ord||!ord.length)return;
  const gs=lyGrupos(),ch=lyChaves(gs);
  gs.forEach(g=>{
    const pos=c=>ord.indexOf(ch.get(c)),conhecidos=g.cs.filter(c=>pos(c)>=0).sort((a,b)=>pos(a)-pos(b));
    const alvo=g.cs.map(c=>pos(c)>=0?conhecidos.shift():c);   // cartões novos ficam na posição natural
    if(alvo.every((c,i)=>c===g.cs[i]))return;
    const marcas=g.cs.map(c=>{const m=document.createComment('');c.before(m);return m});
    alvo.forEach((c,i)=>marcas[i].replaceWith(c));
  });
}
function lySalva(){
  const gs=lyGrupos(),ch=lyChaves(gs);cfg.ordemCartoes=cfg.ordemCartoes||{};
  cfg.ordemCartoes[tela]=gs.flatMap(g=>g.cs.map(c=>ch.get(c)));persist('_est');
}
function lyRestaura(aba){
  if(aba==='tudo')cfg.ordemCartoes={};else if(cfg.ordemCartoes)delete cfg.ordemCartoes[aba];
  persist('_est');render();toast(aba==='tudo'?'Ordem de todos os cartões restaurada':'Ordem restaurada');
}
function ordemUI(){
  const oc=cfg.ordemCartoes||{},com=TABS.filter(t=>oc[t[0]]&&oc[t[0]].length);
  return `<h3>Ordem dos cartões</h3><p class="mut">Em qualquer aba, segure um cartão por meio segundo e arraste para onde quiser. A ordem fica salva e vale nos seus aparelhos.</p>
  <div class="row" style="margin-bottom:12px">${com.map(t=>`<button class="b s" onclick="lyRestaura('${t[0]}')">Restaurar ${t[1]}</button>`).join('')}<button class="b s" ${com.length?'':'disabled'} onclick="lyRestaura('tudo')">Restaurar ordem dos cartões (tudo)</button></div>`;
}

// ---- arrastar ----
let lyD=null;   // {c,p,x0,y0,sy0,pid,ativo,timer,alvo,antes,mk,auto,cx,cy}
const lyIgnora='input,button,select,textarea,a,label,summary,.sm-row,[contenteditable],[onclick],.gal,.bar';
function lyFim(cancela){
  const d=lyD;if(!d)return;clearTimeout(d.timer);clearInterval(d.auto);lyD=null;
  document.body.classList.remove('ly-on');
  if(d.mk)d.mk.remove();
  if(!d.ativo)return;
  d.c.classList.remove('ly-drag');d.c.style.transform='';
  lyEngole=1;setTimeout(()=>{lyEngole=0},60);
  if(!cancela&&d.moveu&&d.alvo){if(d.antes)d.alvo.before(d.c);else d.alvo.after(d.c);lySalva();if(navigator.vibrate)try{navigator.vibrate(12)}catch(e){}}
}
function lyAlvo(x,y){
  const d=lyD,cs=[...d.p.children].filter(c=>c.classList.contains('card')&&c!==d.c);let best=null,bd=1e9;
  cs.forEach(c=>{const r=c.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,dd=Math.hypot(x-cx,(y-cy)*1.4);if(dd<bd){bd=dd;best=c}});
  if(!best){d.alvo=null;return}
  const r=best.getBoundingClientRect(),pr=d.p.getBoundingClientRect(),vert=r.width<pr.width*.8;
  d.alvo=best;d.antes=vert&&y>=r.top&&y<=r.bottom?x<r.left+r.width/2:y<r.top+r.height/2;
  d.mk.style.cssText=vert?`left:${(d.antes?r.left:r.right)-2}px;top:${r.top}px;width:4px;height:${r.height}px`
    :`left:${r.left}px;top:${(d.antes?r.top:r.bottom)-2}px;width:${r.width}px;height:4px`;
}
function lyPos(){
  const d=lyD;if(!d||!d.ativo)return;
  d.c.style.transform=`translate(${d.cx-d.x0}px,${d.cy-d.y0+(window.scrollY-d.sy0)}px) scale(1.02)`;
  lyAlvo(d.cx,d.cy);
}
function lyMove(e){
  const d=lyD;if(!d||e.pointerId!==d.pid)return;
  if(!d.ativo){if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)>8)lyFim(true);return}   // mexeu antes do tempo = rolagem/seleção normal
  e.preventDefault();if(Math.hypot(e.clientX-d.x0,e.clientY-d.y0)>8)d.moveu=true;d.cx=e.clientX;d.cy=e.clientY;lyPos();
}
function lyComeca(){
  const d=lyD;if(!d)return;d.ativo=true;
  d.mk=document.createElement('div');d.mk.className='ly-mk';document.body.appendChild(d.mk);
  d.c.classList.add('ly-drag');document.body.classList.add('ly-on');
  try{d.c.setPointerCapture(d.pid)}catch(e){}
  if(navigator.vibrate)try{navigator.vibrate(25)}catch(e){}
  d.cx=d.x0;d.cy=d.y0;lyPos();
  d.auto=setInterval(()=>{const h=innerHeight;if(d.cy<70)scrollBy(0,-14);else if(d.cy>h-70)scrollBy(0,14);else return;lyPos()},16);
}
function lyIni(){
  const app=document.getElementById('app');if(!app||app._ly)return;app._ly=1;
  app.addEventListener('pointerdown',e=>{
    if(lyD||tela==='quiz'||tela==='fim'||(e.pointerType==='mouse'&&e.button!==0))return;
    const c=e.target.closest&&e.target.closest('.card');if(!c||e.target.closest(lyIgnora))return;
    const p=c.parentElement;if(!p||[...p.children].filter(x=>x.classList.contains('card')).length<2)return;
    lyD={c,p,x0:e.clientX,y0:e.clientY,sy0:window.scrollY,pid:e.pointerId,ativo:false};
    lyD.timer=setTimeout(lyComeca,LY_HOLD);
  });
  document.addEventListener('pointermove',lyMove,{passive:false});
  document.addEventListener('pointerup',e=>{if(lyD&&e.pointerId===lyD.pid)lyFim(false)});
  document.addEventListener('pointercancel',e=>{if(lyD&&e.pointerId===lyD.pid&&!lyD.ativo)lyFim(true)});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&lyD)lyFim(true)});
  // enquanto arrasta: sem rolagem do toque, sem seleção de texto, sem menu de contexto
  document.addEventListener('touchmove',e=>{if(lyD&&lyD.ativo)e.preventDefault()},{passive:false});
  document.addEventListener('selectstart',e=>{if(lyD&&lyD.ativo)e.preventDefault()});
  app.addEventListener('contextmenu',e=>{if(lyD)e.preventDefault()});
  // o clique que vem logo depois de soltar o cartão não deve acionar nada dentro dele
  document.addEventListener('click',e=>{if(lyEngole){lyEngole=0;e.stopPropagation();e.preventDefault()}},true);
  new MutationObserver(()=>lyAplica()).observe(app,{childList:true});
  lyAplica();
}
// Mantém a chave interna e a ordem salva das abas; só o rótulo muda.
const lyCalendario=TABS.find(t=>t[0]==='semana');if(lyCalendario)lyCalendario[1]='Calendário';
delete KEYLAB.smurg;KG.sem=KG.sem.filter(k=>k!=='smurg');
lyIni();
// 1.49: a cor da barra de status/aba do navegador acompanha o tema escolhido no app (as duas metas theme-color recebem a mesma cor).
function lyTemaCor(){
  const cor=getComputedStyle(document.documentElement).getPropertyValue('--band').trim();
  if(cor)document.querySelectorAll('meta[name="theme-color"]').forEach(m=>m.setAttribute('content',cor));
}
lyTemaCor();
new MutationObserver(lyTemaCor).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
if(typeof matchMedia==='function')matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',lyTemaCor);
// 1.84.0: celular (<=600px) — a barra inferior mostra Notas, Tarefas, Flashcards e Questoes; o resto vai em "Mais". Os botoes sao os MESMOS do #nav
// (so ganham a classe nav-extra); o painel do "Mais" copia o onclick de cada um, sem logica nova de navegacao.
(function(){
  if(typeof matchMedia!=='function'||typeof MutationObserver!=='function')return;
  const n=document.getElementById('nav');if(!n)return;
  const mq=matchMedia('(max-width:600px)'),PREF=['notas','tarefas','fc','questoes'],MAX=4,MAISD=['estudar','banco','hoje','painel'];
  const fecha=()=>{document.getElementById('nav_mais')?.remove();n.querySelector('.nav-mais')?.classList.remove('aberto')};
  const abre=()=>{
    if(document.getElementById('nav_mais')){fecha();return}
    const s=document.createElement('div');s.id='nav_mais';s.setAttribute('role','menu');
    n.querySelectorAll('button.nav-extra').forEach(b=>{const c=document.createElement('button');c.type='button';c.dataset.k=b.dataset.k;c.textContent=b.textContent;if(b.classList.contains('on'))c.className='on';c.setAttribute('onclick',b.getAttribute('onclick'));c.addEventListener('click',fecha);s.appendChild(c)});
    document.body.appendChild(s);const mb=n.querySelector('.nav-mais');mb?.classList.add('aberto');
    if(!mq.matches&&mb){const r=mb.getBoundingClientRect();s.style.top=Math.round(r.bottom+6)+'px';s.style.left=Math.max(8,Math.min(Math.round(r.left),innerWidth-s.offsetWidth-8))+'px'}
  };
  const mo=new MutationObserver(()=>ajusta());
  function ajusta(){
    mo.disconnect();fecha();
    n.querySelectorAll('.nav-mais').forEach(x=>x.remove());
    const bs=[...n.querySelectorAll('button[data-k]')],vis=new Set(bs.filter(b=>PREF.includes(b.dataset.k)));
    bs.forEach(b=>{if(vis.size<MAX&&!vis.has(b))vis.add(b)});
    // 1.85.0: no computador, Estudar, Banco, Hoje e Painel saem da fileira e vao no menu "Mais" (dropdown); no celular vale a regra das 4 abas
    bs.forEach(b=>b.classList.toggle('nav-extra',mq.matches?bs.length>MAX&&!vis.has(b):MAISD.includes(b.dataset.k)));
    if(bs.some(b=>b.classList.contains('nav-extra'))){const m=document.createElement('button');m.type='button';m.className='nav-mais'+(bs.some(b=>b.classList.contains('nav-extra')&&b.classList.contains('on'))?' on':'');m.setAttribute('aria-haspopup','true');m.textContent='Mais';m.onclick=abre;n.appendChild(m)}
    mo.observe(n,{childList:true});
  }
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#nav_mais,.nav-mais'))fecha()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')fecha()});
  mq.addEventListener?.('change',ajusta);
  ajusta();
})();
// 1.85.0: Configuracoes em painel flutuante (engrenagem no topo): fecha com Esc, clique fora ou X. O conteudo e o MESMO vConfig() da antiga aba;
// render() repinta o painel (cfgPainelPinta), entao os botoes internos que chamam render() continuam funcionando.
function cfgPainelAberto(){return !!document.getElementById('cfg_painel')}
function cfgPainelAbre(){
  if(cfgPainelAberto())return;
  const bg=document.createElement('div');bg.id='cfg_painel';bg.className='cfg-bg';
  bg.innerHTML='<div class="cfg-pn" role="dialog" aria-modal="true" aria-label="Configurações" tabindex="-1"><button type="button" class="cfg-x" aria-label="Fechar" title="Fechar (Esc)" onclick="cfgPainelFecha()">✕</button><h2 class="cfg-t">Configurações</h2><div id="cfg_corpo"></div></div>';
  bg.addEventListener('pointerdown',e=>{if(e.target===bg)cfgPainelFecha()});
  document.body.appendChild(bg);cfgPainelPinta();
  document.getElementById('cfg_btn')?.classList.add('on');
  bg.firstChild.focus({preventScroll:true});
}
function cfgPainelPinta(){
  const c=document.getElementById('cfg_corpo');if(!c)return;
  const pn=c.parentElement,y=pn.scrollTop;c.innerHTML=vConfig();pn.scrollTop=y;
}
function cfgPainelFecha(){document.getElementById('cfg_painel')?.remove();document.getElementById('cfg_btn')?.classList.remove('on')}
function cfgPainelAlterna(){cfgPainelAberto()?cfgPainelFecha():cfgPainelAbre()}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&cfgPainelAberto()){e.preventDefault();cfgPainelFecha()}});
// 1.86.0: celular — com o teclado aberto (campo de texto focado ou visualViewport bem menor) a barra inferior de abas some (nao sobe acima do teclado)
(function(){
  if(typeof matchMedia!=='function'||typeof document==='undefined')return;
  const mq=matchMedia('(max-width:600px)'),vv=window.visualViewport;
  const txt=el=>!!(el&&el.matches&&el.matches('textarea,select,[contenteditable="true"],[contenteditable=""],input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=color])'));
  const f=()=>{const kb=!!vv&&innerHeight-vv.height-vv.offsetTop>120;document.body.classList.toggle('kb-aberto',mq.matches&&kb)   /* 1.87: so teclado aberto de verdade esconde a barra de abas e o +; foco sem teclado nao (a barra ficava presa sumida) */};
  let t=0;document.addEventListener('focusin',()=>{clearTimeout(t);f()});document.addEventListener('focusout',()=>{clearTimeout(t);t=setTimeout(f,200)});
  vv?.addEventListener('resize',f);mq.addEventListener?.('change',f);
})();
// 1.86.0: visualizador de imagem — deslizar para cima/baixo com a imagem sem zoom fecha (alem do botao Fechar e do toque no fundo)
(function(){
  const st=document.getElementById('zst');if(!st)return;let x0=0,y0=0,ok=false;
  st.addEventListener('pointerdown',e=>{ok=zp.size===0&&!e.target.closest('.znav,#zcap');x0=e.clientX;y0=e.clientY},true);
  st.addEventListener('pointerup',e=>{const dy=e.clientY-y0;if(ok&&zs<=1.05&&Math.abs(dy)>110&&Math.abs(dy)>Math.abs(e.clientX-x0)*1.5)zClose();ok=false});
})();
// 1.86.0: transicao curta (fade + deslize ~180 ms) ao trocar de aba; respeita prefers-reduced-motion e nao repete a cada re-render
(function(){
  if(typeof go!=='function'||typeof matchMedia!=='function')return;
  const orig=go;let tm=0;
  go=function(){
    const r=orig.apply(this,arguments),a=document.getElementById('app');
    if(a&&!matchMedia('(prefers-reduced-motion: reduce)').matches){a.classList.remove('tr-in');void a.offsetWidth;a.classList.add('tr-in');clearTimeout(tm);tm=setTimeout(()=>a.classList.remove('tr-in'),260)}
    return r;
  };
})();
render();